/* 应用包（.napkg）专项测试：清单校验 / 打包解包 / 安装 / 相对 import 加载 / 更新 / 卸载 / 冲突与越界拒绝 */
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

/* ---------------- 开始测试 ---------------- */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();
const { registry } = await import('../src/system/services/apps.js');
registry.init();
const { zipNodes, unzip, decodeText } = await import('../src/system/services/zip.js');
const { installFromBytes, isPackageNode } = await import('../src/system/services/pkginst.js');
const { validateManifest, ManifestError, MANIFEST_NAME } = await import('../src/system/services/pkgmanifest.js');
const { sanitizeSvgIcon } = await import('../src/system/sdk/icons.js');

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) process.exitCode = 1, fail++;
}

/* ================= 1. 清单校验 ================= */
check('清单：最小合法清单通过', (() => { try { return validateManifest({ id: 'abc', title: '应用', version: '1.0.0' }).entry === 'main.js'; } catch { return false; } })());
check('清单：window 默认值补齐', validateManifest({ id: 'abc', title: 'x', version: '1.0' }).window.width === 420);
for (const [label, bad] of [
  ['id 大写非法', { id: 'MyApp', title: 'x', version: '1.0.0' }],
  ['id 含下划线', { id: 'my_app', title: 'x', version: '1.0.0' }],
  ['title 缺失', { id: 'abc', version: '1.0.0' }],
  ['version 非法', { id: 'abc', title: 'x', version: 'latest' }],
  ['entry 越界', { id: 'abc', title: 'x', version: '1.0.0', entry: '../evil.js' }],
  ['entry 绝对路径', { id: 'abc', title: 'x', version: '1.0.0', entry: '/main.js' }],
  ['permissions 非数组', { id: 'abc', title: 'x', version: '1.0.0', permissions: 'notify' }],
]) {
  let threw = false;
  try { validateManifest(bad); } catch (e) { threw = e instanceof ManifestError; }
  check(`清单：${label} 被拒绝`, threw);
}

/* ================= 2. 造一个多文件应用包（zip → .napkg 字节） ================= */
const FILES = {
  'app.json': JSON.stringify({
    id: 'hello-pkg', title: '你好应用包', version: '1.2.0', author: '测试者',
    description: '多文件应用包', icon: '👋', color: '#e91e63',
    entry: 'src/main.js', permissions: ['notify'],
    window: { width: 360, height: 260, singleton: true },
  }),
  'src/main.js': [
    "import { greet } from '../lib/greet.js';",
    "export default {",
    "  id: 'hello-pkg', title: '被清单覆盖前的标题',",
    "  setup(ctx) {",
    "    const div = document.createElement('div');",
    "    div.textContent = greet('NovaOS');",
    "    ctx.win.body.append(div);",
    "    return { destroy() {} };",
    "  },",
    "};",
  ].join('\n'),
  'lib/greet.js': "export function greet(who) { return `Hello, ${who}!` ; }",
  'icon.svg': '<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#e91e63"/><script>alert(1)</script></svg>',
};
const toZip = (files) => zipNodes(Object.entries(files).map(([path, content]) => ({ path, dir: false, data: new TextEncoder().encode(content) })));
const pkgBytes2 = toZip(FILES);
check('打包：zipNodes 产物是 PK 头 zip', pkgBytes2[0] === 0x50 && pkgBytes2[1] === 0x4b);

/* ================= 3. 安装 → 注册 → 懒加载 → setup 运行 ================= */
const before = registry.list().length;
const installResult = await installFromBytes(pkgBytes2, { interactive: false });
check('安装：installFromBytes 返回结果', installResult?.id === 'hello-pkg' && installResult.version === '1.2.0');
check('安装：文件已落盘 /apps/hello-pkg/', !!vfs.stat('/apps/hello-pkg/app.json') && !!vfs.stat('/apps/hello-pkg/src/main.js') && !!vfs.stat('/apps/hello-pkg/lib/greet.js'));
await registry.loadUserApps();
check('注册：应用包出现在注册表', registry.list().length === before + 1 && !!registry.get('hello-pkg'));
const entry = registry.get('hello-pkg');
check('注册：清单 title 覆盖模块内标题', entry?.title === '你好应用包');
check('注册：版本号来自清单', entry?.version === '1.2.0');
check('注册：权限来自清单且已归一化', Array.isArray(entry?.permissions) && entry.permissions.includes('notify'));
check('注册：包路径与清单路径标记', entry?._pkg === '/apps/hello-pkg' && entry?._srcFile === '/apps/hello-pkg/app.json');
check('注册：懒加载形态（setup 由 load 提供）', typeof entry?.setup !== 'function' && typeof entry?.load === 'function');
const resolved = await registry.resolve('hello-pkg');
check('懒加载：resolve 后 setup 可用', typeof resolved?.setup === 'function');
check('懒加载：resolve 后保持用户应用身份', resolved?._user === true && resolved?._builtin === false);
/* setup 实跑：相对 import 的 greet 必须真的工作 */
let setupOK = false;
try {
  const fakeWin = { body: fakeEl('body'), setTitle() { }, on: () => () => { } };
  const api = await resolved.setup({ win: fakeWin, args: {}, has: () => true, vfs: {}, ipc: { on: () => () => { } } });
  const text = (fakeWin.body.children || []).map(c => c.textContent).join('|');
  setupOK = /Hello, NovaOS!/.test(text) && typeof api?.destroy === 'function';
} catch (e) { console.log('   setup 异常:', e.message); }
check('懒加载：setup 运行且相对 import 生效（greet 输出）', setupOK);

/* ================= 4. 图标净化 ================= */
check('图标：icon.svg 被净化（<script> 剥除）', (() => {
  const clean = sanitizeSvgIcon(FILES['icon.svg']);
  return !/<script/i.test(clean) && /rect/.test(clean);
})());

/* ================= 5. 更新（同 id 重装）与注销 ================= */
FILES['app.json'] = FILES['app.json'].replace('"1.2.0"', '"1.3.0"');
const r2 = await installFromBytes(toZip(FILES), { interactive: false });
check('更新：同 id 覆盖安装', r2?.replaced === true && r2?.version === '1.3.0');
await registry.loadUserApps();
check('更新：注册表数量不变', registry.list().length === before + 1);
await vfs.rm('/apps/hello-pkg', { toTrash: false });
await registry.loadUserApps();
check('卸载：删除目录后自动注销', !registry.get('hello-pkg') && registry.list().length === before);

/* ================= 6. 拒绝场景 ================= */
let conflictThrew = false;
try {
  const evil = zipNodes([{ path: 'app.json', dir: false, data: new TextEncoder().encode(JSON.stringify({ id: 'explorer', title: '冒牌', version: '1.0.0' })) }, { path: 'main.js', dir: false, data: new TextEncoder().encode('export default { id: "explorer", setup() {} }') }]);
  await installFromBytes(evil, { interactive: false });
} catch (e) { conflictThrew = e instanceof ManifestError || /内置/.test(e?.message || ''); }
check('拒绝：id 与内置应用冲突', conflictThrew);

let slipThrew = false;
try {
  const slip = zipNodes([
    { path: 'app.json', dir: false, data: new TextEncoder().encode(JSON.stringify({ id: 'slip', title: 's', version: '1.0.0' })) },
    { path: '../evil.js', dir: false, data: new TextEncoder().encode('export default {}') },
  ]);
  await installFromBytes(slip, { interactive: false });
} catch (e) { slipThrew = true; }
check('拒绝：zip 条目路径越界（zip-slip）', slipThrew);

let noEntryThrew = false;
try {
  const p = zipNodes([
    { path: 'app.json', dir: false, data: new TextEncoder().encode(JSON.stringify({ id: 'noentry', title: 'x', version: '1.0.0', entry: 'gone.js' })) },
    { path: 'readme.txt', dir: false, data: new TextEncoder().encode('hi') },
  ]);
  await installFromBytes(p, { interactive: false });
} catch (e) { noEntryThrew = true; }
check('拒绝：入口文件缺失', noEntryThrew);

check('识别：isPackageNode 判定 .napkg', isPackageNode({ type: 'file', name: 'a.napkg' }) && !isPackageNode({ type: 'file', name: 'a.js' }));

/* ================= 7. 循环导入拒绝 ================= */
let cycleThrew = false;
try {
  const cyc = zipNodes([
    { path: 'app.json', dir: false, data: new TextEncoder().encode(JSON.stringify({ id: 'cyc', title: '环', version: '1.0.0', entry: 'a.js' })) },
    { path: 'a.js', dir: false, data: new TextEncoder().encode("import './b.js';\nexport default { id:'cyc', setup(){} };") },
    { path: 'b.js', dir: false, data: new TextEncoder().encode("import './a.js';\nexport const x = 1;") },
  ]);
  await installFromBytes(cyc, { interactive: false });
  await registry.loadUserApps();
  const app = registry.get('cyc');
  if (app) await registry.resolve('cyc');
} catch (e) { cycleThrew = /循环导入/.test(e?.message || ''); }
check('拒绝：包内循环导入在加载期报错', cycleThrew || !registry.get('cyc'));

console.log(fail === 0 ? '\nPKG 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
