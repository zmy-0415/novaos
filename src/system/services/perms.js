/* NovaOS 服务 —— 应用权限中心
 * 用户应用声明式权限：安装时解析、启动时授权、运行期经 ctx 守卫强制执行。
 * 内置应用视为系统组件，隐式持有全部权限（'*'）。
 * 授权结果持久化于 /system/appperms.json。
 */
import { vfs } from './fs.js';
import { users } from './users.js';
import { notify } from './notify.js';
import { ai } from './ai.js';
import { sound as halSound } from '../../driver/audio.web.js';
import { clipboard as halClipboard } from '../../driver/clipboard.web.js';
import { SECRETS_PATH } from './secrets.js';

const PERMS_PATH = '/system/appperms.json';

/* 权限目录：唯一事实来源在 system/capabilities.js（与沙箱白名单同源） */
import { PERMISSIONS, KNOWN_PERMS } from '../capabilities.js';
export { PERMISSIONS, KNOWN_PERMS };

/* 用户应用永远不可写入的系统区（应用代码区与系统配置区） */
const PROTECTED_WRITE_PREFIXES = ['/system', '/apps'];

/* 任何用户应用都不可读的系统区：密钥仓与自动快照（快照是整库导出，含全部文件正文）。
 * 即使授予了 vfs.read 也不放行——这两条路径不属于"读文件"的语义范围。 */
const NO_READ_PREFIXES = [SECRETS_PATH, '/system/backups'];

class PermsService {
  constructor() {
    this.grants = {};        // appId → { declared: [], granted: [], decidedAt }
    this._uiHandler = null;  // shell 层授权对话框
    this._saveTimer = null;
  }

  async init() {
    try {
      const data = JSON.parse(await vfs.read(PERMS_PATH));
      if (data && typeof data === 'object' && !Array.isArray(data)) this.grants = data;
    } catch { /* 首次开机 */ }
    return this;
  }

  _scheduleSave() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      vfs.write(PERMS_PATH, JSON.stringify(this.grants, null, 2))
        .catch(e => console.warn('[perms] 持久化失败', e));
    }, 300);
  }

  /** 注册 shell 层授权对话框：async ({ app, requested }) → 'allow' | 'deny' | 'minimal' */
  setUIHandler(fn) { this._uiHandler = typeof fn === 'function' ? fn : null; }

  /** 解析声明的 permissions：仅保留已知权限名并去重；缺省 = 最小权限（空数组） */
  normalize(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const p of list) {
      if (typeof p !== 'string') continue;
      if (!KNOWN_PERMS.includes(p)) { console.warn(`[perms] 忽略未知权限 "${p}"`); continue; }
      if (!seen.has(p)) { seen.add(p); out.push(p); }
    }
    return out;
  }

  declaredOf(app) { return Array.isArray(app?.permissions) ? this.normalize(app.permissions) : []; }

  /** 安装/更新时同步声明列表；返回声明是否发生变化 */
  syncDeclared(appId, declared) {
    const rec = this.grants[appId] || { declared: [], granted: [], decidedAt: 0 };
    const changed = JSON.stringify(rec.declared) !== JSON.stringify(declared);
    rec.declared = declared;
    this.grants[appId] = rec;
    if (changed) this._scheduleSave();
    return changed;
  }

  grantedOf(appId) { return new Set(this.grants[appId]?.granted || []); }

  /** 清空某应用的授权记录（重新授权入口） */
  reset(appId) {
    const rec = this.grants[appId];
    if (rec) { rec.granted = []; rec.decidedAt = 0; this._scheduleSave(); }
  }

  /** 待授权 = 声明 − 已授权 */
  pendingOf(appId, declared) {
    const granted = this.grantedOf(appId);
    return (declared ?? this.grants[appId]?.declared ?? []).filter(p => !granted.has(p));
  }

  /**
   * 启动前授权：有未授权权限时弹对话框（无 UI 环境按最小权限继续，不阻塞）。
   * 返回最终授权 Set。
   */
  async authorize(app) {
    const appId = app.id;
    const declared = this.declaredOf(app);
    this.syncDeclared(appId, declared);
    const pending = declared.filter(p => !this.grantedOf(appId).has(p));
    if (pending.length && this._uiHandler && typeof document !== 'undefined' && document.getElementById('modal-layer')) {
      try {
        const answer = await this._uiHandler({ app, requested: pending });
        if (answer === 'allow') {
          const rec = this.grants[appId] || { declared, granted: [], decidedAt: 0 };
          rec.granted = [...new Set([...(rec.granted || []), ...pending])];
          rec.declared = declared;
          rec.decidedAt = Date.now();
          this.grants[appId] = rec;
          this._scheduleSave();
        }
        /* 'deny' / 'minimal' → 保持现有授权（可能为空）继续启动 */
      } catch (e) { console.warn('[perms] 授权对话框异常，按最小权限继续:', e); }
    }
    return this.grantedOf(appId);
  }

  /* ---------------- ctx 守卫 ---------------- */

  _inHome(p) {
    const home = users.homeOf() || '/home';
    return p === home || p.startsWith(home + '/');
  }
  _deny(app, perm, what) {
    const msg = `[perms] 应用 "${app?.id || '?'}" 权限被拒绝：${perm}${what ? `（${what}）` : ''}`;
    console.warn(msg);
    const e = new Error(msg);
    e.code = 'EPERM_PERMS';
    e.perm = perm;
    throw e;
  }
  _readDenied(path) {
    return NO_READ_PREFIXES.some(p => path === p || path.startsWith(p + '/'));
  }
  _checkRead(app, granted, path) {
    if (this._inHome(path)) return;
    /* 密钥仓与快照：不属于"读文件"的能力范围，任何用户应用一律拒绝 */
    if (this._readDenied(path) && !granted.has('*')) {
      this._deny(app, 'vfs.read', `${path}（系统密钥与快照不可读）`);
    }
    /* 挂载点下是真实磁盘：单独用 host 权限把关，vfs.read 不够 */
    if (vfs.isHostPath(path) && !granted.has('host') && !granted.has('*')) this._deny(app, 'host', path);
    if (!granted.has('vfs.read') && !granted.has('*')) this._deny(app, 'vfs.read', path);
  }
  _checkWrite(app, granted, path) {
    if (this._inHome(path)) return;
    if (PROTECTED_WRITE_PREFIXES.some(p => path === p || path.startsWith(p + '/'))) {
      this._deny(app, 'vfs.write', `${path}（系统保护区，用户应用不可写）`);
    }
    if (vfs.isHostPath(path) && !granted.has('host') && !granted.has('*')) this._deny(app, 'host', path);
    if (!granted.has('vfs.write') && !granted.has('*')) this._deny(app, 'vfs.write', path);
  }

  /** 受守卫的 VFS 门面：主目录内自由；主目录外读需 vfs.read、写需 vfs.write 且不落系统区 */
  guardVfs(app, granted) {
    const R = (p) => this._checkRead(app, granted, p);
    const W = (p) => this._checkWrite(app, granted, p);
    return {
      list: (path, opts) => { R(path); return vfs.list(path, opts); },
      read: (path) => { R(path); return vfs.read(path); },
      stat: (path) => { R(path); return vfs.stat(path); },
      node: (path) => { R(path); return vfs.node(path); },
      exists: (path) => { R(path); return vfs.exists(path); },
      /* search 命中项带完整节点正文，且守卫只看 base——必须逐条按路径复核，
         否则授予 vfs.read 的应用搜一个空词就能拖出全库（含密钥仓与快照） */
      search: (q, base, limit) => {
        R(base || '/');
        const hits = vfs.search(q, base, limit);
        if (granted.has('*')) return hits;
        return hits.filter(h => !this._readDenied(h.path) && (this._inHome(h.path) || granted.has('vfs.read')));
      },
      usageStats: (path) => { R(path || '/'); return vfs.usageStats(path); },
      trashList: () => { if (!granted.has('vfs.read') && !granted.has('*')) this._deny(app, 'vfs.read', '/trash'); return vfs.trashList(); },
      write: (path, content, opts) => { W(path); return vfs.write(path, content, opts); },
      append: (path, text) => { W(path); return vfs.append(path, text); },
      mkdir: (path, opts) => { W(path); return vfs.mkdir(path, opts); },
      ensureDir: (path) => { W(path); return vfs.ensureDir(path); },
      rename: (path, newName) => { W(path); return vfs.rename(path, newName); },
      mv: (src, dst) => { R(src); W(dst); return vfs.mv(src, dst); },
      cp: (src, dst) => { R(src); W(dst); return vfs.cp(src, dst); },
      rm: (path, opts) => { W(path); return vfs.rm(path, opts); },
      restore: (id) => { if (!granted.has('vfs.write') && !granted.has('*')) this._deny(app, 'vfs.write', '回收站还原'); return vfs.restore(id); },
      emptyTrash: () => { if (!granted.has('vfs.write') && !granted.has('*')) this._deny(app, 'vfs.write', '清空回收站'); return vfs.emptyTrash(); },
    };
  }

  /** 受守卫的系统能力门面（notify / sound / clipboard / net / ai）
   *  ai：经 AI Hub 走统一计费入口；用户应用还需通过会话级二次确认（AI Hub 内） */
  guardedExtras(app, granted) {
    const need = (perm) => {
      if (!granted.has(perm) && !granted.has('*')) this._deny(app, perm);
    };
    return {
      notify: {
        push: (opts = {}) => { need('notify'); return notify.push({ ...opts, source: opts.source || app?.title || app?.id || '应用' }); },
      },
      sound: {
        tone: (o) => { need('sound'); return halSound.tone(o); },
        notify: () => { need('sound'); return halSound.notify(); },
        error: () => { need('sound'); return halSound.error(); },
        click: () => { need('sound'); return halSound.click(); },
      },
      clipboard: {
        writeText: (t) => { need('clipboard'); return halClipboard.writeText(t); },
        readText: async () => { need('clipboard'); return halClipboard.readText(); },
      },
      net: {
        fetch: (url, opts) => { need('net'); return fetch(url, opts); },
      },
      ai: {
        chat: (messages, opts = {}) => {
          need('ai');
          return ai.chat(messages, { ...opts, appId: app?.id, appTitle: app?.title });
        },
        ready: () => ai.ready(),
        active: () => ai.active(),
      },
    };
  }

  /** 组装应用 ctx 的权限面：内置应用全授权；用户应用按已授权集合守卫 */
  ctxFor(app) {
    const granted = app?._user ? this.grantedOf(app.id) : new Set(['*']);
    return {
      has: (perm) => granted.has('*') || granted.has(perm),
      vfs: this.guardVfs(app, granted),
      ...this.guardedExtras(app, granted),
    };
  }
}

export const perms = new PermsService();
