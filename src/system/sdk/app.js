/* NovaOS 系统层 —— 应用契约 defineApp
 *
 * 每个应用默认导出一个定义：
 *   export default defineApp({ id, title, width, height, setup(ctx) { ... } });
 *
 * defineApp 只做归一化与校验，不产生副作用（窗口创建在进程层）。
 * 旧应用直接导出对象也仍然兼容——注册表两种都认。
 */

const DEFAULTS = {
  title: '',
  width: 780,
  height: 540,
  resizable: true,
  singleton: false,
  permissions: [],
};

export function defineApp(def) {
  if (!def || typeof def !== 'object') throw new Error('defineApp 需要对象');
  if (!def.id || typeof def.id !== 'string') throw new Error('应用缺少 id');
  if (typeof def.setup !== 'function') throw new Error(`应用 ${def.id} 缺少 setup(ctx)`);
  const out = { ...DEFAULTS, ...def };
  /* permissions 归一化交给 perms 服务（未知权限名会被过滤并告警），这里只保证是数组 */
  if (!Array.isArray(out.permissions)) out.permissions = [];
  out._defined = true;
  return out;
}
