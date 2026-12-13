/* NovaOS 系统层 —— 应用启动器
 *
 * 只负责"启动"：懒加载解析（resolve）、启动（launch）、单例窗口复用与失败通知。
 * 注册表状态（apps / _loading）由 AppRegistry 持有，通过参数传入：
 * 加载去重用的 _loading 只有注册表里那一份，加载与启动共享。
 */
import { processMgr } from '../../kernel/process.js';
import { notify } from './notify.js';
import { perms } from './perms.js';
import { sandboxPayload } from './app-loader.js';

/** 确保应用模块已加载：懒加载注册项在此刻才真正 import 代码；沙箱应用不进入本 realm */
export async function resolve(reg, id) {
  const entry = reg.apps.get(id);
  if (!entry) return null;
  if (entry._sandbox) return entry;
  if (typeof entry.setup === 'function') return entry;   // 已是完整模块
  if (!entry.load) return null;
  if (!reg._loading.has(id)) {
    reg._loading.set(id, entry.load().then(mod => {
      const def = mod.default;
      if (!def?.id || typeof def.setup !== 'function') throw new Error(`应用 ${id} 模块缺少 default 导出或 setup()`);
      /* 应用包（_user）加载后保持用户身份与包信息；内置置 _builtin */
      def._builtin = !entry._user;
      def._user = !!entry._user;
      if (entry._pkg) def._pkg = entry._pkg;
      if (entry._srcFile) def._srcFile = entry._srcFile;
      def.version = def.version || entry.version;
      /* 清单声明的窗口参数：模块未自带时以清单为准（否则 resolve 替换入口后清单值丢失） */
      for (const k of ['width', 'height', 'resizable', 'singleton']) {
        if (def[k] === undefined && entry[k] !== undefined) def[k] = entry[k];
      }
      /* 仅当注册表仍是发起加载的那个入口时才替换：加载期间包可能被重扫更新，
         否则旧模块会覆盖新入口（本次启动照常返回已加载的模块） */
      if (reg.apps.get(id) === entry) reg.apps.set(id, def);
      return def;
    }).catch(e => { reg._recordError(entry._srcFile || id, e); throw e; })
      .finally(() => reg._loading.delete(id)));
  }
  return reg._loading.get(id);
}

export async function launch(reg, id, args = {}, opts = {}) {
  let app = reg.apps.get(id);
  if (!app) {
    notify.push({ title: '无法启动', body: `未找到应用：${id}`, icon: 'alert', source: '系统' });
    return null;
  }
  /* 用户应用：启动前完成权限确认（允许 / 最小权限继续） */
  if (app._user) {
    try { await perms.authorize(app); } catch (e) { console.warn('[registry] 权限确认失败，按最小权限继续:', e); }
  }
  /* 懒加载：此刻才加载应用代码（首次启动的模块请求在本地静态服务下极快） */
  app = await resolve(reg, id);
  if (!app) {
    notify.push({ title: '无法启动', body: `应用 ${id} 加载失败`, icon: 'alert', source: '系统' });
    return null;
  }
  if (app.singleton) {
    for (const p of processMgr.procs.values()) {
      if (p.appId !== id) continue;
      const w = p.windows[p.windows.length - 1];
      if (w) { try { w.restore(); } catch { /* 忽略 */ } w.focus(); }
      return p;
    }
  }
  try {
    if (app._sandbox) {
      /* 沙箱应用：打包入口代码交给 iframe host，本 realm 只保留元数据与守卫门面 */
      const payload = await sandboxPayload(app);
      return await processMgr.spawn(app, args, { ...opts, sandbox: payload });
    }
    return await processMgr.spawn(app, args, opts);
  } catch (e) {
    console.error('[registry] launch failed:', id, e);
    notify.push({ title: '无法启动', body: `${app.title || id}: ${e?.message || e}`, icon: 'alert', source: '应用注册表' });
    return null;
  }
}
