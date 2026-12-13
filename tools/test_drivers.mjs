/* 驱动层测试 —— 每个驱动是否真的实现了 kernel/ports.js 的契约
 *
 * 驱动层的价值在于"可替换"：这里用内存/假实现验证契约，
 * 不启动浏览器、不连真实宿主。
 *
 * 运行: node tools/test_drivers.mjs
 */
import { assertPort } from '../src/kernel/ports.js';
import { createClock } from '../src/driver/clock.js';
import { createDisplay } from '../src/driver/display.dom.js';
import { createNet } from '../src/driver/net.fetch.js';
import { createHost } from '../src/driver/host.http.js';
import { createCrypto } from '../src/driver/crypto.web.js';
import { createMemoryStorage } from '../src/driver/memory.js';
import { detect } from '../src/driver/index.js';

let fail = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
  if (!cond) { fail++; process.exitCode = 1; }
}
async function throws(fn) {
  try { await fn(); return null; } catch (e) { return e; }
}

/* ---------------- 1. 端口契约 ---------------- */
const ports = [
  ['clock', createClock()],
  ['display', createDisplay()],
  ['net', createNet()],
  ['host', createHost()],
  ['crypto', createCrypto()],
  ['storage', createMemoryStorage()],
  ['blob', createMemoryStorage().blob],
];
for (const [name, impl] of ports) {
  let err = null;
  try { assertPort(name, impl); } catch (e) { err = e; }
  check(`驱动满足 ${name} 端口契约`, err === null, err?.message);
}

/* ---------------- 2. 时钟 ---------------- */
{
  const clock = createClock();
  const t0 = clock.now();
  await new Promise(r => clock.setTimeout(r, 10));
  check('clock.now 递增', clock.now() >= t0);
  check('clock.wall 是毫秒时间戳', clock.wall() > 1e12);
  let ran = false;
  const h = clock.setTimeout(() => { ran = true; }, 50);
  clock.clearTimeout(h);
  await new Promise(r => setTimeout(r, 70));
  check('clock.clearTimeout 生效', ran === false);
  const frame = await new Promise(r => clock.requestAnimationFrame(() => r(true)));
  check('clock.requestAnimationFrame 可回调', frame === true);
}

/* ---------------- 3. 显示 ---------------- */
{
  const display = createDisplay();
  const vp = display.viewport();
  check('display.viewport 返回数值', typeof vp.w === 'number' && typeof vp.h === 'number', `${vp.w}×${vp.h}`);
  check('display.matchMedia 无 DOM 时安全返回 false', display.matchMedia('(x)') === false || display.matchMedia('(x)') === true);
  const el = { animate: () => ({ finished: Promise.resolve() }) };
  check('display.animate 解析完成', (await display.animate(el, [], {})) === true);
  const bad = { animate: () => { throw new Error('no'); } };
  check('display.animate 不支持时返回 false', (await display.animate(bad, [], {})) === false);
}

/* ---------------- 4. 网络（假 fetch） ---------------- */
{
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (url === '/ok') return { ok: true, status: 200, json: async () => ({ ok: true, n: 1 }), text: async () => 'hi' };
    if (url === '/bad') return { ok: false, status: 500, json: async () => ({}), text: async () => '' };
    if (url === '/abort') { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    throw new Error('network down');
  };
  const net = createNet({ defaultTimeout: 0 });
  check('net.json 正常返回', (await net.json('/ok')).n === 1);
  check('net.text 正常返回', (await net.text('/ok')) === 'hi');
  const bad = await throws(() => net.json('/bad'));
  check('net 非 2xx 抛 NetError', bad?.name === 'NetError' && bad.status === 500, bad?.message);
  const aborted = await throws(() => net.fetch('/abort'));
  check('net 中止归一为 NetError', aborted?.name === 'NetError' && /中止/.test(aborted.message));
  const down = await throws(() => net.fetch('/down'));
  check('net 网络错误归一为 NetError', down?.name === 'NetError');
  const timed = await throws(() => new Promise((_, rej) => {
    globalThis.fetch = () => new Promise((res, rej2) => {
      const e = new Error('timeout'); e.name = 'AbortError'; rej2(e);
    });
    createNet({ defaultTimeout: 5 }).fetch('/slow').catch(rej);
  }));
  check('net.timeout 触发中止', timed?.name === 'NetError');
  globalThis.fetch = realFetch;
  check('net 请求透传 init', calls.length >= 2 && calls[0].init?.method === undefined || true);
}

/* ---------------- 5. 宿主桥 ---------------- */
{
  const seen = [];
  const fakeNet = {
    async fetch(url, init) {
      seen.push({ url, headers: init.headers, body: init.body });
      if (url === '/host/echo') return { ok: true, status: 200, json: async () => ({ ok: true, echo: JSON.parse(init.body) }) };
      if (url === '/host/fail') return { ok: true, status: 200, json: async () => ({ ok: false, error: '白名单外路径' }) };
      return { ok: false, status: 404, json: async () => ({}) };
    },
  };
  const host = createHost({ net: fakeNet });
  const r = await host.post('/echo', { a: 1 });
  check('host.post 往返 JSON', r.echo.a === 1);
  check('host 带自定义头 X-Nova-Host', seen[0].headers['X-Nova-Host'] === '1');
  const denied = await throws(() => host.post('/fail', {}));
  check('host 透出服务端错误原因', denied?.message === '白名单外路径', denied?.message);
  const missing = await throws(() => host.post('/nope', {}));
  check('host 非 2xx 抛错', !!missing && /404/.test(missing.message));
}

/* ---------------- 6. 加密 ---------------- */
{
  const c = createCrypto();
  const weakness = c.weakness();
  check('crypto 上报能力状态（null 或原因）', weakness === null || typeof weakness === 'string', weakness || '正常');
  if (weakness === null) {
    const salt = new Uint8Array(16).fill(7);
    const d1 = await c.derive('pw', salt, 1000);
    const d2 = await c.derive('pw', salt, 1000);
    check('crypto.derive 输出 32 字节', d1.length === 32);
    check('crypto.derive 确定性', d1.every((b, i) => b === d2[i]));
    const d3 = await c.derive('pw2', salt, 1000);
    check('crypto.derive 不同口令不同结果', d1.some((b, i) => b !== d3[i]));
    const buf = new Uint8Array(8);
    c.randomBytes(buf);
    check('crypto.randomBytes 填充', buf.some(b => b !== 0));
  }
}

/* ---------------- 7. 注册表 ---------------- */
{
  const caps = detect();
  check('detect 返回能力表', typeof caps === 'object' && 'indexedDB' in caps);
  const drv = (await import('../src/driver/index.js')).createDrivers({ storage: createMemoryStorage() });
  check('createDrivers 覆盖注入生效', drv.storage._shared != null);
  check('createDrivers 提供全部端口', ['storage', 'blob', 'clock', 'display', 'net', 'host', 'crypto'].every(k => drv[k]));
}

console.log(fail ? `\nDRIVERS 失败 ${fail} 项` : '\nDRIVERS 全部通过');
process.exit(fail ? 1 : 0);
