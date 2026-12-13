/* NovaOS 系统层 —— 应用注册表（骨架）
 *
 * 内置应用清单在软件层（apps/catalog.js）：这里只保留注册表状态与启动入口，
 * 不再硬编码应用导入语句（旧实现因此产生了 27 条 system → software 违规边）。
 *
 * 按"加载 / 启动"拆分（2026-12）：
 * - 加载 → app-loader.js：扫描 /apps、应用包清单、模块预拼接、沙箱探针；
 * - 启动 → app-launcher.js：resolve / launch / 单例复用 / 失败通知。
 * 注册表状态（apps / _userFiles / _loading / errors）只在本类持有一份，两边共享。
 */
import { ipc } from '../../kernel/bus.js';
import { unregisterAppIcon } from '../sdk/icons.js';
import { BUILTIN } from '../../apps/catalog.js';
import {
  USER_APPS_DIR, USER_SCAN_DELAY, loadUserApps, loadPackage, packageRev,
  applyPackageIcon, bundle, bundlePackageModule, rewriteSingleFile, probeSingleFile,
  sandboxPayload,
} from './app-loader.js';
import { resolve as resolveApp, launch as launchApp } from './app-launcher.js';

/* 应用源码 → data: URL（保留原导出名，实现见 app-loader.js） */
export { toDataUrl } from './app-loader.js';

class AppRegistry {
  constructor() {
    this.apps = new Map();
    this._userFiles = new Map();   // fileId -> app 定义（用于删除文件时注销）
    this._scanTimer = null;
    this._loading = new Map();     // appId → Promise(完整模块)，并发 launch 去重（唯一一份）
    this.errors = [];              // 最近的加载失败 { at, src, message }（调试面板可见，最多 50 条）
  }

  _recordError(src, e) {
    this.errors.unshift({ at: Date.now(), src, message: String(e?.message || e) });
    if (this.errors.length > 50) this.errors.length = 50;
  }

  init() {
    this.apps.clear();
    this._userFiles.clear();
    for (const meta of BUILTIN) {
      this.apps.set(meta.id, { ...meta, _builtin: true });
    }
    /* 用户应用目录：启动扫描 + 文件变化自动重扫 */
    this.loadUserApps();
    ipc.on('sys/vfs-change', ({ path }) => {
      if (typeof path === 'string' && path.startsWith(USER_APPS_DIR + '/')) {
        clearTimeout(this._scanTimer);
        this._scanTimer = setTimeout(() => this.loadUserApps().catch(() => { }), USER_SCAN_DELAY);
      }
    });
    return this;
  }

  /**
   * 注册（或替换）一个应用定义。内置应用优先：用户应用与内置 id 冲突时跳过。
   * 支持三种形态：完整定义（含 setup()）、懒加载元数据（含 load()）、沙箱定义（_sandbox，代码在 iframe 内执行）。
   * 返回 'added' | 'replaced' | 'conflict'
   */
  register(def) {
    if (!def?.id || (typeof def.setup !== 'function' && typeof def.load !== 'function' && !def._sandbox)) {
      throw new Error('应用定义缺少 id 或 setup()/load()');
    }
    const existed = this.apps.get(def.id);
    if (existed && !existed._user) return 'conflict';
    def._user = true;
    this.apps.set(def.id, def);
    return existed ? 'replaced' : 'added';
  }

  unregister(id) {
    const cur = this.apps.get(id);
    if (cur?._user) {
      this.apps.delete(id);
      unregisterAppIcon(id);
    } else if (cur?._builtin) { /* 不可能：内置不被用户应用覆盖 */ }
  }

  /* ---- 加载：委托 app-loader.js，状态仍在本实例 ---- */
  loadUserApps() { return loadUserApps(this); }
  _loadPackage(dirNode, seen) { return loadPackage(this, dirNode, seen); }
  _packageRev(pkgDir) { return packageRev(pkgDir); }
  _applyPackageIcon(manifest, pkgDir) { return applyPackageIcon(manifest, pkgDir); }
  _bundle(args) { return bundle(args); }
  _bundlePackageModule(pkgDir, entryRel) { return bundlePackageModule(pkgDir, entryRel); }
  _rewriteSingleFile(code, fileName) { return rewriteSingleFile(code, fileName); }
  _probeSingleFile(node, code) { return probeSingleFile(node, code); }
  sandboxPayload(app) { return sandboxPayload(app); }

  get(id) { return this.apps.get(id) || null; }
  list() { return [...this.apps.values()]; }

  /** 强制重扫 /apps（忽略修订号缓存）：调试面板「重新扫描」与脚手架写完文件后调用 */
  async rescan() {
    /* 只清修订号，不清映射：映射是「文件已删除 → 注销应用」的判据 */
    for (const def of this._userFiles.values()) def._fileRev = null;
    await this.loadUserApps();
    return this.list().filter(a => a._user);
  }

  clearErrors() { this.errors = []; }

  /* ---- 启动：委托 app-launcher.js，共享本实例的 _loading ---- */
  resolve(id) { return resolveApp(this, id); }
  launch(id, args = {}, opts = {}) { return launchApp(this, id, args, opts); }
}

export const registry = new AppRegistry();
