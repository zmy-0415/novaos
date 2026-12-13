/* NovaOS 2.0 静态开发服务器（零依赖）
 *
 * 用法: node serve.mjs [--port 8137]
 * 只做静态文件服务 + 正确的 MIME 与安全头。
 * 需要「站点代理（X-Frame-Options 穿透）/ 本机桥接（/host API）」时用 start.bat（start.ps1）。
 */
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.napkg': 'application/octet-stream',
};

const portArg = process.argv.indexOf('--port');
const PORT = Number(portArg > 0 ? process.argv[portArg + 1] : (process.env.PORT || 8137));

const server = createServer((req, res) => {
  const raw = (req.url || '/').split('?')[0];
  let url;
  try { url = decodeURIComponent(raw); } catch { res.writeHead(400).end('bad request'); return; }

  const target = path.normalize(path.join(ROOT, url === '/' ? '/index.html' : url));
  /* 目录穿越防护：解析后的绝对路径必须仍在 ROOT 之内 */
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('403 forbidden');
    return;
  }

  let st;
  try { st = statSync(target); } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 ' + url);
    return;
  }
  if (st.isDirectory()) {
    res.writeHead(302, { Location: url.replace(/\/?$/, '/') + 'index.html' }).end();
    return;
  }

  res.writeHead(200, {
    'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
    'Content-Length': st.size,
    /* 开发期不缓存：改完刷新即生效（生产由 sw.js 负责离线缓存） */
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  createReadStream(target).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`NovaOS 2.0 → http://127.0.0.1:${PORT}`);
  console.log('（需要站点代理 / 本机桥接时请用 start.bat）');
});
