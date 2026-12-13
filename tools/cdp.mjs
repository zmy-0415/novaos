/* NovaOS 测试工具 —— 零依赖的 headless 浏览器通道
 *
 * 只用 Node 内置 http + 全局 WebSocket 直连 Chrome/Edge 的 DevTools 协议（CDP），
 * 不引入 playwright/puppeteer。供 tools/test_browser.mjs、test_leaks.mjs、measure.mjs 共用。
 *
 * 环境不满足时统一抛 SkipError，调用方打印 SKIP 并以 0 退出：
 *   - Node < 22 没有全局 WebSocket
 *   - 找不到 Chrome/Edge（可用 NOVA_BROWSER 指定可执行文件路径）
 *   - NOVA_SKIP_BROWSER=1
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';

export class SkipError extends Error { }

/** 进程创建被环境拒绝（沙箱/权限策略）——归为"环境不满足"，不当作测试失败 */
function isSpawnDenied(e) {
  return !!e && (e.code === 'EPERM' || e.code === 'EACCES' || e.code === 'ENOENT');
}

export function skipIfUnfit() {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new SkipError(`Node 无全局 WebSocket（需 Node 22+，当前 ${process.version}）`);
  }
  if (process.env.NOVA_SKIP_BROWSER === '1') throw new SkipError('NOVA_SKIP_BROWSER=1');
}

export function findBrowser() {
  if (process.env.NOVA_BROWSER && fs.existsSync(process.env.NOVA_BROWSER)) return process.env.NOVA_BROWSER;
  const cands = [];
  if (process.platform === 'win32') {
    const pf = process.env['PROGRAMFILES'] || 'C:\\Program Files';
    const pfx = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const local = process.env['LOCALAPPDATA'] || '';
    cands.push(
      path.join(pfx, 'Microsoft/Edge/Application/msedge.exe'),
      path.join(pf, 'Microsoft/Edge/Application/msedge.exe'),
      path.join(pf, 'Google/Chrome/Application/chrome.exe'),
      path.join(local, 'Google/Chrome/Application/chrome.exe'),
    );
  } else if (process.platform === 'darwin') {
    cands.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
  } else {
    cands.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge');
  }
  const hit = cands.find(p => p && fs.existsSync(p));
  if (!hit) throw new SkipError('未找到 Chrome/Edge（可用 NOVA_BROWSER 指定可执行文件路径）');
  return hit;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

/** 仓库静态服务器（no-store，避免 SW/缓存干扰测试）；返回 { port, url, close } */
export function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const rel = decodeURIComponent((req.url || '/').split('?')[0]);
      const file = path.resolve(rootDir, '.' + (rel === '/' ? '/index.html' : rel.replace(/^\/+/, '/')));
      if (!file.startsWith(path.resolve(rootDir))) { res.writeHead(403); return res.end('forbidden'); }
      fs.readFile(file, (err, buf) => {
        if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(buf);
      });
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve({
      port: srv.address().port,
      url: `http://127.0.0.1:${srv.address().port}/`,
      close: () => srv.close(),
    }));
  });
}

/**
 * 启动 headless 浏览器并附加到页面 target。
 * @returns {Promise<{send, evaluate, waitFor, goto, navigateEvents, screenshot, close}>}
 */
export async function openPage({ root, args = [] } = {}) {
  skipIfUnfit();
  const exe = findBrowser();
  const site = root ? await startStaticServer(root) : null;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-cdp-'));
  let child;
  let spawnError = null;
  /* 用日志文件接 stderr 而不是管道：
   * 受限环境（如桌面沙箱）禁止子进程走 piped stdio，会以 EPERM 拒绝启动；
   * 文件句柄没有这个限制，DevTools 地址从文件里轮询即可。 */
  const logPath = path.join(profile, 'browser.log');
  let logFd = null;
  try { logFd = fs.openSync(logPath, 'w'); } catch { logFd = null; }
  const stdio = logFd != null ? ['ignore', 'ignore', logFd] : 'ignore';
  const readLog = () => { try { return fs.readFileSync(logPath, 'utf8'); } catch { return ''; } };
  try {
    child = spawn(exe, [
      '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
      '--no-first-run', '--no-default-browser-check', '--disable-gpu',
      '--disable-extensions', '--disable-background-networking', ...args, 'about:blank',
    ], { stdio });
  } catch (e) {
    if (site) site.close();
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { }
    throw new SkipError(`无法创建浏览器进程（${e?.code || e?.message}）`);
  }
  /* 沙箱/策略禁止子进程时，错误是异步抛出的：捕获后按 SKIP 处理，不要让套件挂 20 秒 */
  child.on('error', (e) => { spawnError = e; });

  const closeLog = () => { if (logFd != null) { try { fs.closeSync(logFd); } catch { } logFd = null; } };
  const fail = async (msg) => { try { child.kill(); } catch { } closeLog(); if (site) site.close(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { } throw new SkipError(msg); };

  let wsUrl = null;
  for (let i = 0; i < 100 && !wsUrl; i++) {
    if (spawnError) {
      if (isSpawnDenied(spawnError)) return fail(`当前环境不允许启动浏览器进程（${spawnError.code}），跳过`);
      return fail(`浏览器进程错误：${spawnError.message}`);
    }
    const log = readLog();
    const m = log.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) wsUrl = m[1];
    else if (child.exitCode !== null) return fail(`浏览器提前退出（exit ${child.exitCode}）：${log.slice(-300)}`);
    else await new Promise(r => setTimeout(r, 200));
  }
  if (!wsUrl) return fail('浏览器未暴露 DevTools 端口');

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP WebSocket 连接失败')); });

  let msgId = 0;
  let session = null;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      m.error ? rej(new Error(m.error.message)) : res(m.result);
    } else if (m.method) for (const fn of listeners) { try { fn(m); } catch { } }
  };
  const send = (method, params = {}, sid) => new Promise((res, rej) => {
    const id = ++msgId;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params, ...(sid !== undefined ? { sessionId: sid } : (session ? { sessionId: session } : {})) }));
  });

  /* 必须按 type==='page' 选 target：Edge 会带扩展的 background_page，取 [0] 会附错对象 */
  const targets = await send('Target.getTargets', {}, '');
  const page = targets.targetInfos.find(t => t.type === 'page') || targets.targetInfos[0];
  session = (await send('Target.attachToTarget', { targetId: page.targetId, flatten: true }, '')).sessionId;
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');

  const evaluate = async (fnBody) => {
    const r = await send('Runtime.evaluate', {
      expression: `(async () => { ${fnBody} })()`, returnByValue: true, awaitPromise: true,
    });
    if (r.exceptionDetails) {
      throw new Error('页面脚本异常: ' + String(r.exceptionDetails.exception?.description || r.exceptionDetails.text || '').split('\n')[0]);
    }
    return r.result?.value;
  };
  /** 轮询求值直到返回真值；fnBody 是函数体字符串，需 return 一个值 */
  const waitFor = async (fnBody, timeout = 20000, label = 'condition') => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      let v = null;
      try { v = await evaluate(`return (${fnBody})`); } catch { v = null; }
      if (v) return v;
      await new Promise(r => setTimeout(r, 200));
    }
    throw new Error(`等待超时: ${label}`);
  };

  const netEvents = [];
  const consoleEvents = [];
  listeners.push((m) => {
    if (m.method === 'Network.responseReceived') netEvents.push({ url: m.params.response.url, status: m.params.response.status, size: m.params.response.encodedDataLength || 0, ts: Date.now() });
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') consoleEvents.push({ kind: 'log', text: m.params.entry.text, url: m.params.entry.url });
    if (m.method === 'Runtime.exceptionThrown') consoleEvents.push({ kind: 'exception', text: m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text });
  });

  return {
    url: site ? site.url : null,
    send,
    evaluate,
    waitFor,
    netEvents,
    consoleEvents,
    on: (fn) => listeners.push(fn),
    goto: async (u) => { await send('Page.navigate', { url: u }); },
    screenshot: async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'),
    close: async () => {
      try { child.kill(); } catch { }
      try { ws.close(); } catch { }
      if (site) site.close();
      try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { }
    },
  };
}

export const repoRoot = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..');
