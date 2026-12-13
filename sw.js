/* NovaOS Service Worker —— PWA 离线外壳
 * 策略：
 *  - install：预缓存应用外壳（shell 链路，不含各应用代码——应用代码按需缓存）；
 *  - fetch：同源 GET 一律 cache-first，未命中回源并写入缓存（应用模块首用即缓存）；
 *  - activate：清掉旧版本缓存；clients.claim 让新 SW 立即接管所有标签页；
 *  - 版本升级：改 VERSION → 浏览器导航时发现 sw.js 字节差异 → 新 SW 安装后进入 waiting；
 *    页面注册脚本每 30 分钟自动 reg.update()，发现新版本即 SKIP_WAITING + 自动刷新；
 *    「设置 → 系统 → 离线缓存」中的"检查更新"可手动触发同样流程。
 */
const VERSION = 'v2.0.0';
const CACHE = `novaos-${VERSION}`;

/* 外壳资源：预缓存保证断网可开机（应用模块由运行时按需缓存） */
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './src/main.js',
  './src/styles/theme.css',
  './src/styles/window.css',
  './src/styles/shell.css',
];

self.addEventListener('install', (e) => {
  e.waitUntil(Promise.allSettled(
    SHELL.map(u => caches.open(CACHE).then(c => c.add(new Request(u, { cache: 'reload' })))),
  ));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(n => n.startsWith('novaos-') && n !== CACHE).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;   // 零后端：只缓存本站资源

  /* 站点代理穿透：/proxy/* 是内网系统的实时通道，绝不缓存、不做离线兜底 */
  if (url.pathname.startsWith('/proxy/')) return;

  /* 页面导航：cache-first，兜底 index.html（离线刷新也能进桌面） */
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match('./index.html');
      try {
        const fresh = await fetch(req);
        if (cached && fresh.ok) cache.put('./index.html', fresh.clone());
        return fresh;
      } catch {
        return cached || new Response('NovaOS 离线且无缓存', { status: 503 });
      }
    })());
    return;
  }

  /* 其余同源 GET：network-first（本地静态服务回源极快，保证代码始终最新；
   * 断网回退缓存，离线开机仍可用）。此前 cache-first 曾导致发版后旧模块
   * 长期滞留缓存、界面表现为旧图标/旧功能（除非手动清缓存）。 */
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(req);
      if (fresh.ok) cache.put(req, fresh.clone());
      return fresh;
    } catch {
      const cached = await cache.match(req, { ignoreSearch: true });
      return cached || new Response('', { status: 503 });
    }
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
  if (e.data === 'GET_VERSION') e.source?.postMessage({ type: 'VERSION', version: VERSION });
});
