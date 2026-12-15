/* NovaOS 服务 —— 沙箱 host 桥与 iframe 生命周期
 *
 * 用户应用代码在 sandbox="allow-scripts"（不给 allow-same-origin → 不透明源）的 iframe
 * 里执行，系统对象一律不可达；唯一的能力通道是本文件的 RPC，落到 perms 守卫后的门面。
 *
 * 职责划分：
 *   - SandboxHost：与传输方式解耦的 host 桥（可注入假通道做测试），负责 RPC 分发、
 *     设置快照回推、IPC 频道隔离、关闭否决与 dispose 清理。
 *   - hostLaunch：在窗口里挂 iframe、等 guest ready、下发 init 载荷，并接管销毁。
 *   - 协议常量与校验在 sandbox-protocol.js；guest 文档装配在 sandbox-probe.js。
 */
import { perms } from './perms.js';
import { ipc } from '../../kernel/bus.js';
import { settings } from './settings.js';
import { users } from './users.js';
import { crashlog } from './crashlog.js';
import {
  PROTOCOL, PROBE_TIMEOUT, CLOSE_VETO_TIMEOUT, SETTING_KEY_MAX, SETTING_VALUE_MAX,
  SURFACE, settingPrefix, appSettingsOf, channelOf, cloneable, sanitizeMeta,
} from './sandbox-protocol.js';
import { guestSrcdoc } from './sandbox-probe.js';
import {
  initSandboxAi, onSandboxStarted, onSandboxError, onSandboxAiRet, callSandboxAiMethod, disposeSandboxAi,
} from './sandbox-ai.js';

/* ---------------- host 桥（与传输方式解耦，便于测试注入假通道） ---------------- */
export class SandboxHost {
  /**
   * @param {object} o.app    注册表条目（_user 为真）
   * @param {object} o.proc   进程对象
   * @param {object} o.win    wm 窗口
   * @param {(msg:object)=>void} o.post  向 guest 发消息
   * @param {object} o.hooks  { onStarted, onFailed, onDisposed }
   */
  constructor({ app, proc, win, post, hooks = {} }) {
    this.app = app;
    this.proc = proc;
    this.win = win;
    this.post = post;
    this.hooks = hooks;
    this.closed = false;
    this.aiContextCache = null;
    this._pending = new Map();     // guest call id → resolve/reject
    this._vetoWaiters = new Map(); // host call id → resolve
    initSandboxAi(this);
    this._ipcOffs = new Map();     // channel → off
    this._guarded = perms.ctxFor(app);
    this._granted = app?._user ? [...perms.grantedOf(app.id)] : ['*'];

    /* 应用自己的设置项变更 → 推快照给 guest */
    this._settingsOff = ipc.on('sys/settings', ({ key }) => {
      const pre = settingPrefix(app.id);
      if (this.closed || typeof key !== 'string' || !key.startsWith(pre)) return;
      this.post({ k: 'store', v: appSettingsOf(app.id) });
    });
    /* 布局变化（拖拽/缩放/贴边）→ 通知 guest 重排 */
    this._layoutOff = win?.on?.('layout', () => { if (!this.closed) this.post({ k: 'layout' }); });
    /* 主题/强调色联动：沙箱文档自带 theme.css，只需切换 data-theme 与 --accent */
    this._themeOff = ipc.on('sys/theme', () => {
      if (this.closed) return;
      this.post({ k: 'theme', p: { mode: settings.get('theme') === 'light' ? 'light' : 'dark', accent: settings.get('accent') || '#4cc2ff' } });
    });
  }

  /** init 载荷：guest 据此构造门面并加载应用代码 */
  initPayload({ args, code, home }) {
    return {
      k: 'init',
      protocol: PROTOCOL,
      pid: this.proc?.pid ?? 0,
      surface: SURFACE,
      granted: this._granted,
      app: {
        id: this.app.id, title: this.app.title || this.app.id,
        version: this.app.version || '', pkg: !!this.app._pkg,
      },
      args: args ?? {},
      home: home || users.homeOf() || '/home',
      store: appSettingsOf(this.app.id),
      theme: { mode: settings.get('theme') === 'light' ? 'light' : 'dark', accent: settings.get('accent') || '#4cc2ff' },
      code,
    };
  }

  async receive(msg) {
    if (this.closed || !msg || msg.t !== 'nova') return;
    switch (msg.k) {
      case 'started': onSandboxStarted(this); this.hooks.onStarted?.(); break;
      case 'error': {
        const err = new Error(String(msg.message || '沙箱内异常').slice(0, 500));
        onSandboxError(this, err);
        this.hooks.onFailed?.(err);
        break;
      }
      case 'context': this.aiContextCache = sanitizeMeta(msg.c); break;
      case 'log': console.log(`[${this.app.id}]`, String(msg.line).slice(0, 500)); break;
      case 'ai-ret': onSandboxAiRet(this, msg); break;
      case 'veto': {
        const w = this._vetoWaiters.get(msg.id);
        if (w) { this._vetoWaiters.delete(msg.id); clearTimeout(w.timer); w.resolve(msg.v === true); }
        break;
      }
      case 'ipc-sub': this._subscribe(msg.ch); break;
      case 'call': await this._dispatch(msg); break;
      default: break;
    }
  }

  _subscribe(ch) {
    const c = typeof ch === 'string' ? ch.trim() : '';
    if (!c || c.length > 120) {
      console.warn(`[sandbox] 应用 "${this.app.id}" 频道名不合法，订阅被忽略`);
      return;
    }
    const chan = channelOf(this.app.id, c);
    if (this._ipcOffs.has(chan)) return;
    const off = ipc.on(chan, (data) => { if (!this.closed) this.post({ k: 'ipc', ch: chan, data: cloneable(data) }); });
    this._ipcOffs.set(chan, off);
  }

  async _dispatch(msg) {
    const { id, m } = msg;
    let value = null, ok = false, err = null;
    try {
      value = await this._invoke(m, msg.a);
      ok = true;
      value = cloneable(value);
    } catch (e) {
      err = { message: String(e?.message || e).slice(0, 400), code: typeof e?.code === 'string' ? e.code : '' };
    }
    if (!this.closed) this.post({ t: 'nova', k: 'ret', id, ok, v: value, err });
  }

  /** 方法名 → 守卫后的实现；未列入 SURFACE 的一律拒绝 */
  async _invoke(name, args) {
    const a = Array.isArray(args) ? args : [];
    const dot = String(name || '').indexOf('.');
    const ns = dot > 0 ? name.slice(0, dot) : '';
    const fn = dot > 0 ? name.slice(dot + 1) : '';
    const full = `${ns}.${fn}`;
    if (!Array.isArray(SURFACE[ns]) || !SURFACE[ns].includes(fn)) {
      throw new Error(`沙箱不支持的调用: ${String(name).slice(0, 60)}`);
    }
    /* 需要跨 realm 序列化或有额外约束的方法先于门面处理 */
    switch (full) {
      case 'net.fetch': return this._fetch(a[0], a[1]);
      case 'win.setTitle':
        this.win?.setTitle?.(String(a[0] ?? '').slice(0, 120));
        return true;
      case 'win.requestClose':
        this.win?.requestClose?.();
        return true;
      case 'screen.capture': {
        if (!this._granted.includes('*') && !this._granted.includes('screenshot')) { const e = new Error('权限被拒绝：缺少「屏幕截图」授权。'); e.code = 'EPERM_PERMS'; e.perm = 'screenshot'; throw e; }
        return (await import('./screenshot.js')).captureForWindow(this.win);
      }
      case 'settings.set':
        return this._setSetting(a[0], a[1]);
      case 'ipc.emit': {
        const chan = channelOf(this.app.id, a[0]);
        if (chan.startsWith('sys/')) throw new Error('系统频道只读，应用不可广播');
        ipc.emit(chan, cloneable(a[1]));
        return true;
      }
      default: break;
    }
    const grp = this._guarded[ns];
    if (grp && typeof grp[fn] === 'function') return grp[fn](...a);
    throw new Error(`沙箱未实现: ${name}`);
  }

  /** Response 不可结构化克隆：host 代跑 fetch，回传可克隆的响应部件 */
  async _fetch(url, opts) {
    const res = await this._guarded.net.fetch(String(url ?? ''), {
      method: opts?.method ? String(opts.method) : undefined,
      headers: opts?.headers ?? undefined,
      body: typeof opts?.body === 'string' || opts?.body instanceof ArrayBuffer || ArrayBuffer.isView(opts?.body) ? opts.body : undefined,
    });
    const headers = [];
    try { res.headers.forEach((v, k) => headers.push([k, v])); } catch { /* 测试桩无 headers */ }
    let body = null;
    try { body = new Uint8Array(await res.arrayBuffer()); } catch { /* 无正文 */ }
    return { status: res.status, statusText: res.statusText, headers, body };
  }

  _setSetting(key, val) {
    const pre = settingPrefix(this.app.id);
    const k = String(key ?? '');
    if (!k || k.length > SETTING_KEY_MAX || /[\r\n]/.test(k)) throw new Error('设置键不合法');
    let size = 0;
    try { size = JSON.stringify(val).length; } catch { throw new Error('设置值不可序列化'); }
    if (size > SETTING_VALUE_MAX) throw new Error('设置值过大（>1MB）');
    settings.set(pre + k, val);
    return true;
  }

  /** 调用沙箱应用声明的 AI 方法（在 iframe 内执行；桥实现见 sandbox-ai.js）。 */
  callAiMethod(method, args = {}) { return callSandboxAiMethod(this, method, args); }

  /** 关闭窗口前的否决询问（与 realm 内应用同一语义） */
  requestClose() {
    if (this.closed) return Promise.resolve(false);
    const id = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this._vetoWaiters.delete(id); resolve(false); }, CLOSE_VETO_TIMEOUT);
      this._vetoWaiters.set(id, { resolve, timer });
      this.post({ k: 'close-request', id });
    });
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    disposeSandboxAi(this);
    for (const off of this._ipcOffs.values()) { try { off(); } catch { /* noop */ } }
    this._ipcOffs.clear();
    try { this._settingsOff?.(); } catch { /* noop */ }
    try { this._themeOff?.(); } catch { /* noop */ }
    try { this._layoutOff?.(); } catch { /* noop */ }
    for (const w of this._vetoWaiters.values()) { clearTimeout(w.timer); w.resolve(false); }
    this._vetoWaiters.clear();
    this._pending.clear();
    this.post({ k: 'shutdown' });
    this.hooks.onDisposed?.();
  }

  /** process.js 用 api 与 realm 内应用保持一致的接口 */
  get api() {
    return {
      onCloseRequest: () => this.requestClose(),
      destroy: () => { /* 随 dispose 统一清理 */ },
      aiContext: () => this.aiContextCache,
      _sandbox: true,
    };
  }
}

/**
 * 在 win 内挂载沙箱 iframe 并返回 SandboxHost。
 * @param {object} o.code  应用入口代码的 data:URL（registry 产出）
 * @param {string} o.appCss 应用包 style.css 文本（可空）
 */
export async function hostLaunch({ app, proc, win, args, code, appCss = '' }) {
  const frame = document.createElement('iframe');
  frame.className = 'nova-sandbox';
  frame.setAttribute('sandbox', 'allow-scripts allow-modals');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.srcdoc = await guestSrcdoc({ appCss });
  frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;display:block;background:transparent';
  if (getComputedStyle(win.body).position === 'static') win.body.style.position = 'relative';
  win.body.append(frame);

  const target = () => frame.contentWindow;
  let host = null;
  const onMessage = (e) => {
    if (!host || e.source !== target()) return;   // 只认这一个 frame
    host.receive(e.data);
  };
  addEventListener('message', onMessage);

  const post = (m) => { try { target()?.postMessage({ t: 'nova', protocol: PROTOCOL, ...m }, '*'); } catch { /* frame 已移除 */ } };
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('沙箱启动超时')), PROBE_TIMEOUT);
    const wait = (e) => {
      if (e.source !== target() || e.data?.t !== 'nova' || e.data?.k !== 'ready') return;
      clearTimeout(timer);
      removeEventListener('message', wait);
      resolve();
    };
    addEventListener('message', wait);
  });

  host = new SandboxHost({
    app, proc, win, post,
    hooks: {
      onFailed: (e) => {
        console.warn(`[sandbox] 应用 ${app.id} 异常:`, e.message);
        crashlog.record(`沙箱应用 ${app.title || app.id} 异常: ${e.message}`, { source: 'sandbox:' + app.id, toast: false });
      },
      onDisposed: () => {
        removeEventListener('message', onMessage);
        frame.remove();
      },
    },
  });

  await ready;
  post(host.initPayload({ args, code, home: users.homeOf() }));
  host.frame = frame;
  const dispose = host.dispose.bind(host);
  host.dispose = () => {
    dispose();
    removeEventListener('message', onMessage);
  };
  return host;
}
