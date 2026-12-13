/* NovaOS 应用样式装载器 —— 应用与系统样式分离的关键一环
 * 约定：每个应用目录自带 style.css，模块加载时 injectAppStyle 注入一次（同 url 幂等）。
 * 好处：index.html 不再罗列每个应用的 css；新增应用零改系统文件；样式随应用懒加载。
 * 离线：SW 对同源 GET 是 network-first + 缓存回退，style.css 与 app.js 同等可得。
 */
const injected = new Set();

/** 注入应用样式表；url 相对模块路径由调用方用 new URL 解析 */
export function injectAppStyle(url) {
  if (typeof document === 'undefined') return;   // node 测试环境无 DOM，静默跳过
  const key = String(url);
  if (injected.has(key)) return;
  if (document.querySelector(`link[data-app-style="${key}"]`)) { injected.add(key); return; }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = key;
  link.dataset.appStyle = key;
  document.head.append(link);
  injected.add(key);
}

/** 应用模块顶部标准用法：useStyle(import.meta.url, 'style.css') */
export function useStyle(metaUrl, file = 'style.css') {
  injectAppStyle(new URL(file, metaUrl).href);
}
