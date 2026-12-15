/* 用户应用沙箱 专项测试：host 门面守卫 / 设置命名空间 / IPC 隔离 / SURFACE 契约 / 系统模块导入拒绝 */
import { EventEmitter } from 'node:events';

/* ---- 浏览器环境桩（同 test_userapps.mjs） ---- */
function fakeEl(tag = 'div') {
  const el = {
    tagName: String(tag).toUpperCase(), nodeType: 1, children: [], parentNode: null,
    className: '', innerHTML: '', textContent: '', value: '', hidden: false, disabled: false,
    dataset: {}, tabIndex: 0, draggable: false,
    style: new Proxy({ setProperty() { }, removeProperty() { }, getPropertyValue() { return ''; } }, { get(t, k) { if (k in t) return t[k]; return ''; }, set(t, k, v) { t[k] = v; return true; } }),
    classList: { add() { }, remove() { }, toggle() { }, contains() { return false; } },
    addEventListener() { }, removeEventListener() { },
    append(...cs) { for (const c of cs.flat(Infinity)) if (c) { c.parentNode = el; el.children.push(c); } },
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    remove() { }, removeChild() { }, querySelector() { return null; }, querySelectorAll() { return []; },
    setAttribute() { }, getAttribute() { return null; }, closest() { return null; }, contains() { return false; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    focus() { }, click() { }, select() { }, scrollIntoView() { },
    getContext() { return new Proxy({}, { get: () => () => { } }); },
    get firstChild() { return el.children[0] || null; },
  };
  return el;
}
globalThis.document = {
  getElementById: () => fakeEl('div'), querySelector: () => null, querySelectorAll: () => [],
  createElement: (t) => fakeEl(t), createTextNode: (t) => ({ nodeType: 3, textContent: t }),
  addEventListener() { }, removeEventListener() { },
  documentElement: fakeEl('html'), body: fakeEl('body'), head: fakeEl('head'),
  title: '', activeElement: null, visibilityState: 'visible',
};
globalThis.window = globalThis;
globalThis.addEventListener = () => { };
globalThis.removeEventListener = () => { };
globalThis.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);
globalThis.cancelAnimationFrame = () => { };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test' }, configurable: true, writable: true });
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
globalThis.location = { href: 'http://127.0.0.1:8137/', reload() { }, origin: 'http://127.0.0.1:8137' };
globalThis.history = { pushState() { }, replaceState() { } };
globalThis.innerWidth = 1280; globalThis.innerHeight = 800;

const idbData = { nodes: new Map(), kv: {} };
function fakeRequest(getValue) {
  const rq = { result: undefined, error: null, onsuccess: null, onerror: null };
  queueMicrotask(() => { try { rq.result = getValue(); rq.onsuccess && rq.onsuccess(); } catch (e) { rq.error = e; rq.onerror && rq.onerror(); } });
  return rq;
}
globalThis.indexedDB = {
  open() {
    const rq = { result: null, onsuccess: null, onerror: null };
    const conn = {
      objectStoreNames: { contains: () => true },
      createObjectStore() { return { createIndex() { } }; },
      transaction() {
        const stores = {
          nodes: {
            get: (k) => fakeRequest(() => idbData.nodes.get(k)),
            getAll: () => fakeRequest(() => [...idbData.nodes.values()]),
            put: (v) => { idbData.nodes.set(v.id, v); return fakeRequest(() => v.id); },
            delete: (k) => { idbData.nodes.delete(k); return fakeRequest(() => undefined); },
            clear: () => { idbData.nodes.clear(); return fakeRequest(() => undefined); },
            createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
          },
          kv: {
            get: (k) => fakeRequest(() => (idbData.kv[k] ?? {}).v),
            getAllKeys: () => fakeRequest(() => Object.keys(idbData.kv)),
            clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); },
            put: (v, k) => { idbData.kv[k] = { v }; return fakeRequest(() => k); },
            delete: (k) => { delete idbData.kv[k]; return fakeRequest(() => undefined); },
            clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); },
            createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
          },
        };
        const t = { oncomplete: null, onerror: null, objectStore: (n) => stores[n] };
        queueMicrotask(() => t.oncomplete && t.oncomplete());
        return t;
      },
    };
    queueMicrotask(() => { rq.result = conn; rq.result.version = 1; rq.onsuccess && rq.onsuccess(); });
    return rq;
  },
};
globalThis.navigator.storage = { estimate: async () => ({ usage: 0, quota: 0 }), persist: async () => true, persisted: async () => true };
Object.defineProperty(globalThis, 'crypto', { value: { subtle: { digest: async () => new ArrayBuffer(32) } }, configurable: true, writable: true });
function param() { const o = { value: 0 }; o.setValueAtTime = () => o; o.linearRampToValueAtTime = () => o; o.exponentialRampToValueAtTime = () => o; return o; }
globalThis.AudioContext = class {
  constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
  resume() { return Promise.resolve(); }
  createGain() { return { gain: param(), connect() { }, disconnect() { } }; }
  createOscillator() { return { type: '', frequency: param(), connect() { }, start() { }, stop() { } }; }
  createBufferSource() { return { connect() { }, start() { }, stop() { } }; }
  createMediaElementSource() { return { connect() { } }; }
  createBuffer() { return { getChannelData: () => new Float32Array(8) }; }
};
globalThis.Audio = class { constructor() { this.volume = 1; } play() { return Promise.resolve(); } pause() { } };

/* ---------------- 沙箱 host 桥 ---------------- */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();

const { SandboxHost, SURFACE, supported, guestSource } = await import('../src/system/services/sandbox.js');

let fail = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (extra && !cond) console.log(`     ↳ ${extra}`);
  if (!cond) process.exitCode = 1, fail++;
}

/* Node 桩里没有真 iframe：沙箱不可用，registry 走旧的 realm 路径 */
check('环境：Node 桩下 supported() 为 false（保留 realm 回退）', supported() === false);

/** 假 guest：只负责把消息交给 host 并收集 host 下发的消息 */
function link({ app, proc, win }) {
  const toGuest = [];
  const host = new SandboxHost({
    app, proc, win,
    post: (m) => toGuest.push({ t: 'nova', ...m }),
  });
  const send = async (m) => { await host.receive({ t: 'nova', ...m }); return toGuest[toGuest.length - 1]; };
  return { host, toGuest, send };
}

const fakeWin = { body: fakeEl('body'), setTitle(t) { this._title = t; }, requestClose() { this._closed = true; }, on: () => () => { } };
const ipc = (await import('../src/kernel/bus.js')).ipc;
const { settings } = await import('../src/system/services/settings.js');
const { perms } = await import('../src/system/services/perms.js');
const { users } = await import('../src/system/services/users.js');
const { registry } = await import('../src/system/services/apps.js');

const APP = { id: 'sbx-app', title: '沙箱试验台', _user: true, permissions: [] };
function grant(appId, list) {
  perms.grants[appId] = { declared: list, granted: list, decidedAt: Date.now() };
}

/* 主目录内文件：无需任何权限 */
const home = users.homeOf() || '/home';
await vfs.write(`${home}/sbx-note.txt`, '沙箱读得到');
await vfs.write('/system/sbx-target.txt', '系统区内容');

/* 1. 未授权应用：主目录内自由，主目录外一律 EPERM_PERMS */
{
  const { host, toGuest, send } = link({ app: APP, proc: { pid: 901 }, win: fakeWin });
  const okRead = await send({ k: 'call', id: 1, m: 'vfs.read', a: [`${home}/sbx-note.txt`] });
  check('门面：主目录内读取放行', okRead.ok === true && okRead.v === '沙箱读得到', JSON.stringify(okRead));

  const denyRead = await send({ k: 'call', id: 2, m: 'vfs.read', a: ['/system/sbx-target.txt'] });
  check('门面：主目录外读取被拒（EPERM_PERMS）', denyRead.ok === false && denyRead.err.code === 'EPERM_PERMS', JSON.stringify(denyRead));

  const denyWrite = await send({ k: 'call', id: 3, m: 'vfs.write', a: [`${home}/ok.txt`, 'x'] });
  check('门面：主目录内写入放行', denyWrite.ok === true, JSON.stringify(denyWrite));

  const denySys = await send({ k: 'call', id: 4, m: 'vfs.write', a: ['/system/evil.json', 'x'] });
  check('门面：系统区写入被拒', denySys.ok === false && denySys.err.code === 'EPERM_PERMS');

  const denyNotify = await send({ k: 'call', id: 5, m: 'notify.push', a: [{ title: 'x' }] });
  check('门面：未声明 notify 时推送被拒', denyNotify.ok === false && denyNotify.err.perm !== 'ok');

  host.dispose();
}

/* 2. 授权后放行；越界调用与未知方法一律拒绝 */
{
  grant('sbx-app', ['vfs.read', 'notify']);
  const { send, toGuest } = link({ app: APP, proc: { pid: 902 }, win: fakeWin });
  const r = await send({ k: 'call', id: 10, m: 'vfs.read', a: ['/system/sbx-target.txt'] });
  check('授权：vfs.read 授予后可读系统区', r.ok === true && r.v === '系统区内容', JSON.stringify(r).slice(0, 120));
  const n = await send({ k: 'call', id: 11, m: 'notify.push', a: [{ title: '沙箱通知', body: 'b' }] });
  check('授权：notify 授予后可推送', n.ok === true, JSON.stringify(n));
  const evil = await send({ k: 'call', id: 12, m: 'vfs.init', a: [] });
  check('白名单：未列入 SURFACE 的方法被拒', evil.ok === false && /不支持的调用/.test(evil.err.message), JSON.stringify(evil));
  const evil2 = await send({ k: 'call', id: 13, m: 'settings.get', a: ['x'] });
  check('白名单：settings.get 只走本地快照，不经 RPC', evil2.ok === false && /不支持的调用/.test(evil2.err.message));
  const badNs = await send({ k: 'call', id: 14, m: 'constructor', a: [] });
  check('白名单：原型链键名无法命中', badNs.ok === false);
  const w = await send({ k: 'call', id: 15, m: 'win.setTitle', a: ['沙箱改标题'] });
  check('门面：win.setTitle 落到真实窗口', w.ok === true && fakeWin._title === '沙箱改标题');
  void toGuest;
}

/* 3. 设置命名空间 + 快照回推 */
{
  const { host, send, toGuest } = link({ app: APP, proc: { pid: 903 }, win: fakeWin });
  const s = await send({ k: 'call', id: 20, m: 'settings.set', a: ['items', [1, 2, 3]] });
  check('设置：写入落到 app.<id>. 前缀', s.ok === true && settings.get('app.sbx-app.items')[0] === 1);
  const snapshot = toGuest.find(m => m.k === 'store');
  check('设置：变更后向 guest 推快照', !!snapshot && Array.isArray(snapshot.v.items), JSON.stringify(snapshot));
  const big = await send({ k: 'call', id: 21, m: 'settings.set', a: ['blob', 'x'.repeat(1024 * 1024 + 10)] });
  check('设置：超大值被拒（配额护栏）', big.ok === false && /过大/.test(big.err.message));
  const badKey = await send({ k: 'call', id: 22, m: 'settings.set', a: ['a\nb', 1] });
  check('设置：非法键被拒', badKey.ok === false);
  host.dispose();
}

/* 4. IPC 频道命名空间：只能收 sys/* 与自己的 app.<id>/* */
{
  const { host, send, toGuest } = link({ app: APP, proc: { pid: 904 }, win: fakeWin });
  await send({ k: 'ipc-sub', ch: 'sys/vfs-change' });
  ipc.emit('sys/vfs-change', { type: 'write', path: '/home/x' });
  check('IPC：sys/* 频道可订阅并收到', toGuest.some(m => m.k === 'ipc' && m.ch === 'sys/vfs-change'));

  await send({ k: 'ipc-sub', ch: 'ping' });
  const e = await send({ k: 'call', id: 30, m: 'ipc.emit', a: ['ping', { v: 1 }] });
  await new Promise(r => setTimeout(r, 0));
  check('IPC：emit 自动落进应用自己的命名空间',
    e.ok === true && toGuest.some(m => m.k === 'ipc' && m.ch === 'app.sbx-app/ping'), JSON.stringify(toGuest.slice(-2)));

  const forged = await send({ k: 'call', id: 31, m: 'ipc.emit', a: ['sys/vfs-change', { type: 'evil' }] });
  check('IPC：伪造系统频道被拒', forged.ok === false && /只读/.test(forged.err.message), JSON.stringify(forged));

  await send({ k: 'ipc-sub', ch: 'app.other/secret' });
  const before = toGuest.length;
  ipc.emit('app.other/secret', 'leak');
  await new Promise(r => setTimeout(r, 0));
  check('IPC：跨应用频道订阅落到自身命名空间（收不到）', toGuest.length === before);
  host.dispose();
}

/* 5. SURFACE 与 perms 门面对齐（防止新增能力忘了授权检查） */
{
  const g = perms.guardVfs(APP, perms.grantedOf('sbx-app'));
  const missingVfs = SURFACE.vfs.filter(m => typeof g[m] !== 'function');
  check('契约：SURFACE.vfs 全部落在守卫门面上', missingVfs.length === 0, missingVfs.join(','));
  const extras = perms.guardedExtras(APP, new Set(['*']));
  const drift = ['notify', 'sound', 'clipboard', 'ai'].flatMap(ns => SURFACE[ns].filter(m => typeof extras[ns]?.[m] !== 'function'));
  check('契约：SURFACE 的通知/声音/剪贴板/AI 与门面一致', drift.length === 0, drift.join(','));
  const guestPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'system', 'services', 'sandbox-guest.js');
  const guest = readFileSync(guestPath, 'utf8');
  const guestCode = guest.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  check('契约：guest 无顶层 import（可整段内联进 srcdoc）', !/^\s*import\s+[^(]/m.test(guestCode));
  check('契约：guest 不碰 realm 级敏感 API', !/localStorage|indexedDB|document\.cookie/.test(guestCode));
  check('契约：guest 与 host 同一协议版本', /const PROTOCOL = 1;/.test(guestCode) && typeof guestSource === 'function');
}

/* 6. dispose 后彻底静默 */
{
  const { host, send, toGuest } = link({ app: APP, proc: { pid: 905 }, win: fakeWin });
  host.dispose();
  const n = toGuest.length;
  await send({ k: 'call', id: 40, m: 'vfs.read', a: [`${home}/sbx-note.txt`] });
  check('生命周期：dispose 后不再响应 guest 调用', toGuest.length === n || toGuest.slice(n).every(m => m.k !== 'ret'));
  check('生命周期：dispose 下发 shutdown', toGuest.some(m => m.k === 'shutdown'));
}

/* 7. registry：应用包内导入系统模块在打包期即被拒绝 */
{
  const dir = '/apps/evil-pkg';
  await vfs.ensureDir(dir);
  await vfs.write(`${dir}/app.json`, JSON.stringify({ id: 'evil-pkg', title: '越权包', version: '1.0.0', entry: 'main.js' }));
  await vfs.write(`${dir}/main.js`, "import { vfs } from '/src/kernel/vfs.js';\nexport default { id:'evil-pkg', setup(){} };");
  let msg = '';
  try { await registry._bundlePackageModule(dir, 'main.js'); } catch (e) { msg = String(e?.message || e); }
  check('打包：包内绝对路径导入系统模块被拒', /不允许导入系统模块/.test(msg), msg);

  let outMsg = '';
  try { await registry._bundle({ entryPath: `${dir}/main.js`, rootDir: '/apps' }); } catch (e) { outMsg = String(e?.message || e); }
  check('打包：单文件形态同样拒绝系统模块导入', /不允许导入系统模块/.test(outMsg), outMsg);

  await vfs.write(`${dir}/main.js`, "import { x } from '../../src/kernel/vfs.js';\nexport default { id:'evil-pkg', setup(){} };");
  let slipMsg = '';
  try { await registry._bundle({ entryPath: `${dir}/main.js`, rootDir: dir }); } catch (e) { slipMsg = String(e?.message || e); }
  check('打包：.. 逃逸出应用目录被拒', /越出应用目录/.test(slipMsg), slipMsg);

  await vfs.rm(dir, { toTrash: false });
}

/* 8. 注释里的 import 字样不算依赖（否则文档注释会造成假循环导入 / 误拒系统模块） */
{
  const dir = '/apps/doc-comment';
  await vfs.ensureDir(dir);
  await vfs.write(`${dir}/app.json`, JSON.stringify({ id: 'doc-comment', title: '注释', version: '1.0.0', entry: 'main.js' }));
  await vfs.write(`${dir}/main.js`, [
    "/* 示例：import { x } from './self.js'; 以及 import { vfs } from '/src/kernel/vfs.js' */",
    "import { tag } from './lib.js';",
    "export default { id: 'doc-comment', setup() { return tag; } };",
  ].join('\n'));
  await vfs.write(`${dir}/lib.js`, "// 本文件被 main.js 引入：import './lib.js'\nexport const tag = 'ok';");
  let code = '', err = '';
  try { code = await registry._bundle({ entryPath: `${dir}/main.js`, rootDir: dir }); } catch (e) { err = String(e?.message || e); }
  check('打包：注释中的 import 不触发误拒/假循环', code.includes('data:text/javascript') && !err, err);
  check('打包：真实相对导入仍被改写', /from ['"]data:text\/javascript/.test(code));
  await vfs.rm(dir, { toTrash: false });
}

/* 9. 应用级 AI 方法：元数据留在宿主，handler 经 ai-call → ai-ret 在 guest 内执行 */
{
  const aiApp = {
    id: 'sbx-ai', title: 'AI 方法沙箱', _user: true, permissions: [],
    ai: {
      summary: '测试应用',
      methods: {
        echo: { description: '回显', params: { text: '要回显的文本' }, returns: '回显文本' },
      },
    },
  };
  const { host, toGuest } = link({ app: aiApp, proc: { pid: 906 }, win: fakeWin });

  const pending = host.callAiMethod('echo', { text: 'hi' });
  await new Promise(r => setTimeout(r, 0));
  check('AI 方法：等 guest 的 started 后再发 ai-call', !toGuest.some(m => m.k === 'ai-call'));

  await host.receive({ t: 'nova', k: 'started' });
  await new Promise(r => setTimeout(r, 0));
  const call = toGuest.find(m => m.k === 'ai-call');
  check('AI 方法：ai-call 带上方法与 args', !!call && call.method === 'echo' && call.args.text === 'hi');

  await host.receive({ t: 'nova', k: 'ai-ret', id: call.id, ok: true, v: 'echo hi' });
  check('AI 方法：ai-ret 解析为宿主可用的返回值', (await pending) === 'echo hi');

  const unknownRejected = await host.callAiMethod('nope', {}).then(() => false, e => /未声明 AI 方法/.test(e.message));
  check('AI 方法：未声明的名字在宿主侧拒绝，不进 guest', unknownRejected);

  const pendingErr = host.callAiMethod('echo', { text: 'oops' });
  await new Promise(r => setTimeout(r, 0));
  const call2 = toGuest.filter(m => m.k === 'ai-call').pop();
  await host.receive({ t: 'nova', k: 'ai-ret', id: call2.id, ok: false, error: 'boom' });
  const errorReadable = await pendingErr.then(() => false, e => /boom/.test(e.message));
  check('AI 方法：guest 抛错回到宿主为可读错误', errorReadable);

  const pendingClose = host.callAiMethod('echo', { text: 'closing' });
  await new Promise(r => setTimeout(r, 0));
  host.dispose();
  const closedRejected = await pendingClose.then(() => false, e => /已关闭/.test(e.message));
  check('AI 方法：dispose 会拒绝等待中的调用', closedRejected);
}

console.log(fail === 0 ? '\nSANDBOX 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
