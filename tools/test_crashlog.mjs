/* 运行期异常收集 专项测试：去重 / 栈帧提取 / 落盘 / 截尾 / 清理 */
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

/* ---------------- 开始测试 ---------------- */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();
const { crashlog, LOG_PATH } = await import('../src/system/services/crashlog.js');

let fail = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (extra && !cond) console.log(`     ↳ ${String(extra).slice(0, 200)}`);
  if (!cond) process.exitCode = 1, fail++;
}

crashlog.clear();
const e1 = crashlog.record('boom', { source: 'test', stack: 'Error: boom\n    at foo (http://127.0.0.1:8137/src/services/ai.js:123:45)\n    at bar (x.js:1:1)' });
check('收集：记录一条异常并提取本项目栈帧', e1.message === 'boom' && e1.where === 'src/services/ai.js:123', JSON.stringify(e1));
const e2 = crashlog.record('boom', { source: 'test', stack: 'Error: boom\n    at foo (http://127.0.0.1:8137/src/services/ai.js:123:45)' });
check('去重：同签名 30s 内合并计数而不新增条目', e2 === e1 && e1.count === 2 && crashlog.entries.length === 1, `count=${e1.count} len=${crashlog.entries.length}`);
crashlog.record('另一件事', { source: 'test' });
check('去重：不同签名各自成条', crashlog.entries.length === 2);
check('tail：只取末尾 n 条', crashlog.tail(1).length === 1 && crashlog.tail(1)[0].message === '另一件事');

await crashlog._write(true);
const file = await vfs.read(LOG_PATH);
check('落盘：写入 /system/logs/runtime.log', /boom @ src\/services\/ai\.js:123/.test(file) && /另一件事/.test(file), file.slice(0, 200));
check('落盘：重复计数体现在文本里', /\(x2\)/.test(file));

/* 环形缓冲上限 */
crashlog.clear();
for (let i = 0; i < 450; i++) crashlog.record('压力' + i, { source: 'test', toast: false, stack: '' });
check('缓冲：条目数封顶 400', crashlog.entries.length === 400, crashlog.entries.length);
check('缓冲：保留的是最新条目', crashlog.entries[399].message === '压力449');

/* 超大日志截尾（不无限增长） */
await crashlog._write(true);
const big = await vfs.read(LOG_PATH);
check('落盘：文件体积受限', big.length <= 256 * 1024 + 64, big.length);

/* install 幂等且不抛（测试桩的 window 有 addEventListener） */
check('安装：install 不抛异常且幂等', (() => { try { crashlog.install(() => { }); crashlog.install(); return crashlog._installed === true; } catch { return false; } })());
crashlog.clear();
await crashlog._write(true);
check('清理：clear 后文件被重置', (await vfs.read(LOG_PATH)).trim() === '');

console.log(fail === 0 ? '\nCRASHLOG 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
