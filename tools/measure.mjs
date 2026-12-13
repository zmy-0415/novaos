/* NovaOS 性能基线测量 —— 开机请求数 / 开机耗时 / 应用打开耗时 / DOM 与堆增长
 *
 * 用途：改动加载链路或窗口/样式后，用它证明"有没有变好"。
 * 输出 JSON，可重定向留档：node tools/measure.mjs > tools/baseline.json
 * 环境不满足（无浏览器 / Node<22 / NOVA_SKIP_BROWSER=1）时打印 SKIP 并以 0 退出。
 */
import { openPage, repoRoot, SkipError } from './cdp.mjs';

let page;
try {
  page = await openPage({ root: repoRoot });
} catch (e) {
  if (e instanceof SkipError) { console.log(`SKIP  性能基线：${e.message}`); process.exit(0); }
  throw e;
}

const t0 = Date.now();
await page.goto(page.url);
/* 登录按钮出现 = 开机动画结束、模块图与服务已就绪 */
await page.waitFor('!!document.querySelector("#lock-screen .lc-go")', 30000, '开机到登录界面');
const toLoginMs = Date.now() - t0;
const bootRequests = page.netEvents.length;
/* 只统计唯一 URL：重复请求（重试/预取命中）不该算两次 */
const bootJsUrls = [...new Set(
  page.netEvents
    .map(r => { try { return new URL(r.url).pathname; } catch { return r.url; } })
    .filter(p => /\.(js|mjs)$/.test(p)),
)];
const bootJs = bootJsUrls.length;
const bootJsRequests = page.netEvents
  .map(r => { try { return new URL(r.url).pathname; } catch { return r.url; } })
  .filter(p => /\.(js|mjs)$/.test(p)).length;
/* 按目录分组：一眼看出开机图被谁撑大（kernel/services/shell/apps/sdk/driver） */
const bootJsByDir = {};
for (const p of bootJsUrls) {
  const seg = p.split('/').filter(Boolean);
  const key = '/' + seg.slice(0, Math.min(3, seg.length)).join('/');
  bootJsByDir[key] = (bootJsByDir[key] || 0) + 1;
}
/* 首次访问时 Service Worker 接管会触发一次自动刷新（controllerchange），
 * 那会把同一批模块再请求一遍。统计导航次数，避免把"刷新一次"误读成"加载变多"。 */
const bootNavCount = page.netEvents
  .map(r => { try { return new URL(r.url).pathname; } catch { return r.url; } })
  .filter(p => p === '/' || p === '/index.html').length;

await page.evaluate('document.querySelector("#lock-screen .lc-go").click(); return 1;');
await page.waitFor('!document.getElementById("desktop").hidden', 15000, '进入桌面');
await new Promise(r => setTimeout(r, 1200));

const snap = () => page.evaluate(`return {
  dom: document.querySelectorAll('*').length,
  heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
  frames: document.querySelectorAll('iframe').length,
};`);
const desktop = await snap();
const bootPerf = await page.evaluate("const { settings } = await import('/src/system/services/settings.js'); return settings.get('bootPerf');");

/* 逐个应用：首次打开（含模块加载）与关闭后的残留 */
const apps = ['explorer', 'terminal', 'workbench', 'gitkit', 'codeops', 'logview', 'devkit', 'settings', 'browser', 'sheet'];
const perApp = [];
for (const id of apps) {
  const t = Date.now();
  const state = await page.evaluate(`const { registry } = await import('/src/system/services/apps.js'); const p = await registry.launch('${id}'); return p && p.state;`);
  await new Promise(r => setTimeout(r, 250));
  const dom = (await snap()).dom;
  perApp.push({ id, openMs: Date.now() - t, state, dom });
}
const peak = await snap();
const requests = page.netEvents.length;
const jsModules = page.netEvents.filter(r => /\.(js|mjs)(\?|$)/.test(r.url)).length;
const errors = page.consoleEvents.filter(e => !/\/host\/|favicon|manifest.webmanifest/i.test(JSON.stringify(e)));

console.log(JSON.stringify({
  toLoginMs,
  bootPerfRecord: bootPerf,
  bootRequests, bootNavCount, bootJsModules: bootJs, bootJsRequests, bootJsByDir,
  desktop,
  apps: perApp,
  afterAllApps: peak,
  totalRequests: requests, totalJsModules: jsModules,
  unexpectedConsoleErrors: errors.slice(0, 3),
}, null, 1));

await page.close();
process.exit(errors.length ? 1 : 0);
