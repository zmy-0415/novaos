/* NovaOS 内核 —— 进程管理器：spawn / kill / 会话快照
 *
 * 分层约束：内核不认识窗口管理器、权限服务、声音与崩溃上报，
 * 这些能力由系统层在启动时通过 configureProcessHost() 注入（端口模式）：
 *
 *   windows  { create(opts), has(id), closeNow(win) }   窗口端口（系统层 wm 实现）
 *   auth     { ctxFor(app) }                            能力面（系统层 perms 实现）
 *   session  { load(), save(list) }                     会话持久化（系统层 settings 实现）
 *   crash    { report(msg, detail) }                    异常上报（系统层 crashlog）
 *   crashUI  (win, app, err, act) => void               启动失败的窗口内 UI（系统层渲染）
 *   sound    { error() }                                提示音（驱动层）
 *   icon     (appId, size) => string                    应用图标 SVG（系统层 icons）
 *   sandbox  { supported(), hostLaunch(...) }           沙箱宿主（系统层 sandbox）
 *
 * 这样内核可以脱离浏览器单独测试；也彻底切断了旧实现
 * process.js → services/* 的 7 条反向依赖。
 */
import { ipc } from './bus.js';
import { debounce } from './util.js';

/** 由系统层在启动时填充 */
const host = {
  windows: null,
  auth: null,
  session: null,
  crash: null,
  crashUI: null,
  sound: null,
  icon: null,
  sandbox: null,
};

/**
 * 注入/覆盖宿主端口（幂等）。系统层在 boot 时调用一次；测试可注入替身。
 * @param {object} ports
 */
export function configureProcessHost(ports = {}) {
  for (const [k, v] of Object.entries(ports)) {
    if (v != null) host[k] = v;
  }
  return host;
}

/** 读取当前宿主（调试用；生产代码不要依赖它做逻辑） */
export function processHost() { return { ...host }; }

function need(name) {
  const v = host[name];
  if (!v) throw new Error(`[process] 缺少宿主端口 "${name}"（应先调用 configureProcessHost）`);
  return v;
}

/** 进程的能力面：内置应用全授权，用户应用按授权结果守卫（由系统层 perms 提供） */
function makeCtx(proc, win) {
  const guarded = host.auth ? host.auth.ctxFor(proc.app) : {};
  return {
    pid: proc.pid,
    args: proc.args,
    win,
    api: null,
    ...guarded,
    /* 受管 IPC：进程退出时自动退订 */
    ipc: {
      on: (ch, fn) => { const off = ipc.on(ch, fn); proc._ipcOffs.push(off); return off; },
      once: (ch, fn) => { const off = ipc.once(ch, fn); proc._ipcOffs.push(off); return off; },
      emit: (ch, data) => ipc.emit(ch, data),
    },
  };
}

class ProcessManager {
  constructor() {
    this.procs = new Map();
    this._next = 100;
    this._sessionPool = null;   // 本次开机待消费的会话条目（惰性读取，首次 spawn 时装载）
    this._saveSession = debounce(() => this._persistSession(), 500);
  }

  /* ---------- 会话快照 ---------- */

  _persistSession() {
    try {
      const list = [];
      const winPort = host.windows;
      for (const p of this.procs.values()) {
        if (p.state !== 'running') continue;   // 崩溃进程不写入会话，避免下次开机恢复出崩溃窗口
        for (const w of p.windows) {
          if (!winPort || !winPort.has(w.id) || w.state === 'minimized') continue;
          list.push({
            appId: p.appId, args: p.args || {},
            rect: { ...w._rect },
            state: w.state === 'maximized' ? 'maximized' : 'normal',
            workspace: Number.isInteger(w.workspace) ? w.workspace : 0,
          });
        }
      }
      host.session?.save(list);
    } catch (e) { console.warn('[proc] saveSession', e); }
  }

  /** 退出/隐藏标签页前立即拍一次会话快照（跳过 500ms 防抖窗口） */
  flushSession() {
    try { this._saveSession.now(); } catch (e) { console.warn('[proc] flushSession', e); }
  }

  /** 惰性装载本次开机可消费的会话条目（含工作区编号） */
  _loadSessionPool() {
    if (this._sessionPool) return this._sessionPool;
    const list = host.session ? host.session.load() : [];
    this._sessionPool = (Array.isArray(list) ? list : []).map(s => ({
      appId: s.appId,
      rect: s.rect && typeof s.rect === 'object' ? s.rect : null,
      workspace: Number.isInteger(s.workspace) ? s.workspace : 0,
      used: false,
    }));
    return this._sessionPool;
  }

  /**
   * spawn 未显式给 workspace 时从会话池匹配：先 appId+rect 精确配对，
   * 再退化为同 appId 的首条未用条目（视口变化导致 rect 被钳制时仍能还原）。
   */
  _takeSessionWorkspace(appId, rect) {
    const pool = this._loadSessionPool();
    const near = (a, b) => Math.abs((a || 0) - (b || 0)) <= 2;
    let hit = null;
    if (rect) {
      hit = pool.find(e => !e.used && e.appId === appId && e.rect
        && near(e.rect.x, rect.x) && near(e.rect.y, rect.y)
        && near(e.rect.w, rect.w) && near(e.rect.h, rect.h));
    }
    if (!hit) hit = pool.find(e => !e.used && e.appId === appId);
    if (!hit) return undefined;
    hit.used = true;
    return hit.workspace;
  }

  /* ---------- 生命周期 ---------- */

  async spawn(mod, args = {}, opts = {}) {
    const pid = this._next++;
    const proc = { pid, appId: mod.id, app: mod, args, windows: [], startedAt: Date.now(), _ipcOffs: [], state: 'starting' };
    this.procs.set(pid, proc);

    const windows = need('windows');
    const workspace = Number.isInteger(opts.workspace) ? opts.workspace : this._takeSessionWorkspace(mod.id, opts.rect);
    const win = windows.create({
      pid, appId: mod.id,
      title: mod.title || mod.id,
      iconHtml: host.icon ? host.icon(mod.id, 16) : '',
      width: opts.rect?.w || mod.width || 780,
      height: opts.rect?.h || mod.height || 540,
      x: opts.rect?.x, y: opts.rect?.y,
      state: opts.state,
      workspace,
      resizable: mod.resizable,
      args,
    });
    proc.windows.push(win);

    win.on('close-request', async () => {
      try {
        /* 读 proc.ctx：沙箱分支替换为 host 门面，realm 分支在 setup 后才有 api */
        const api = proc.ctx?.api;
        const veto = api?.onCloseRequest ? await api.onCloseRequest() : false;
        if (veto === true) return;
      } catch (e) { console.error('[proc] onCloseRequest', e); }
      this.kill(pid);
    });

    /* 沙箱应用：在 opaque-origin iframe 内执行，本 realm 只有 host 桥 */
    if (opts.sandbox && host.sandbox && host.sandbox.supported()) {
      try {
        const sbox = await host.sandbox.hostLaunch({
          app: mod, proc, win, args,
          code: opts.sandbox.code, appCss: opts.sandbox.appCss,
        });
        proc.sandbox = sbox;
        proc.ctx = { pid, appId: mod.id, args, win, api: sbox.api, sandboxed: true };
        proc.state = 'running';
        this._saveSession();
        return proc;
      } catch (err) {
        return this._crash(proc, win, mod, err);
      }
    }

    const ctx = makeCtx(proc, win);
    proc.ctx = ctx;
    try {
      ctx.api = (await mod.setup(ctx)) || {};
      proc.state = 'running';
      this._saveSession();
      return proc;
    } catch (err) {
      return this._crash(proc, win, mod, err);
    }
  }

  /** 启动失败：进程标记 crashed（不写会话），窗口内给出重试入口 */
  _crash(proc, win, mod, err) {
    const pid = proc.pid;
    console.error(`[proc] 应用 ${mod.id} 启动失败`, err);
    host.crash?.report(`应用 ${mod.title || mod.id} 启动失败: ${String(err?.message || err)}`,
      { source: 'app:' + mod.id, stack: err?.stack, toast: false });
    proc.state = 'crashed';
    host.sound?.error?.();
    if (host.crashUI) {
      host.crashUI(win, mod, err, {
        close: () => this.kill(pid),
        retry: () => { this.kill(pid); this.spawn(mod, proc.args); },
      });
    }
    return proc;
  }

  kill(pid) {
    const proc = this.procs.get(pid);
    if (!proc) return;
    proc.state = 'stopped';
    for (const off of proc._ipcOffs.splice(0)) { try { off(); } catch { /* noop */ } }
    try { proc.ctx?.api?.destroy?.(); } catch (e) { console.error('[proc] destroy', e); }
    if (proc.ctx?.api) proc.ctx.api = null;
    try { proc.sandbox?.dispose(); } catch (e) { console.error('[proc] sandbox dispose', e); }
    proc.sandbox = null;
    const winPort = host.windows;
    for (const w of [...proc.windows]) {
      w._subs = {};
      winPort?.closeNow?.(w);
    }
    this.procs.delete(pid);
    this._saveSession();
  }

  killByApp(appId) {
    for (const p of [...this.procs.values()]) if (p.appId === appId) this.kill(p.pid);
  }
  get(appId) { return [...this.procs.values()].find(p => p.appId === appId); }
  list() { return [...this.procs.values()]; }
}

export const processMgr = new ProcessManager();
