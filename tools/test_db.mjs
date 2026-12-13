/* IndexedDB 封装 专项测试：版本迁移表 / 幂等 / 缺段守卫 / nodes+kv 往返 */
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
const { db, MIGRATIONS, DB_VERSION } = await import('../src/driver/storage.idb.js');

let fail = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (extra && !cond) console.log(`     ↳ ${String(extra).slice(0, 200)}`);
  if (!cond) process.exitCode = 1, fail++;
}

/* ---- 迁移表结构守卫 ---- */
check('db：DB_VERSION 与迁移段数一致（防漏加迁移）', DB_VERSION === MIGRATIONS.length, `${DB_VERSION} vs ${MIGRATIONS.length}`);
check('db：每段迁移都是函数', MIGRATIONS.every(m => typeof m === 'function'));
check('db：首段（v1）与既有结构一致：nodes(keyPath=id) + kv', (() => {
  const d = makeDb();
  MIGRATIONS[0](d, makeTx(d));
  return d.objectStoreNames.contains('nodes') && d.objectStoreNames.contains('kv')
    && d._stores.get('nodes').def.keyPath === 'id'
    && d._stores.get('nodes').indexes.has('parentId');
})());

/* ---- 幂等：重复跑不应抛或产生重复索引 ---- */
check('db：迁移可重复执行（幂等）', (() => {
  const d = makeDb();
  MIGRATIONS[0](d, makeTx(d));
  MIGRATIONS[0](d, makeTx(d));
  return d._stores.get('nodes').indexes.size === 1;
})());

/* ---- 老库升级：结构已在但缺索引 → 只补索引，不重建存储 ---- */
check('db：从 v1 老库升级时补齐缺失索引且不重复建表', (() => {
  const d = makeDb(['nodes', 'kv']);          // 已有存储，无索引
  let created = 0;
  const orig = d.createObjectStore;
  d.createObjectStore = (n, def) => { created++; return orig(n, def); };
  MIGRATIONS[0](d, makeTx(d));
  return created === 0 && d._stores.get('nodes').indexes.has('parentId');
})());

/* ---- 真实打开路径 + 读写往返（走测试桩 IndexedDB） ---- */
const ok = await db.init();
check('db：init 成功（测试桩）', ok === true);
await db.putNodes([
  { id: 'root', parentId: null, name: '', type: 'dir' },
  { id: 'a', parentId: 'root', name: 'a.txt', content: 'hi' },
  { id: 'b', parentId: 'a', name: 'b.txt', content: 'x' },
]);
const all = await db.allNodes();
check('db：putNodes / allNodes 往返', all.length === 3 && all.some(n => n.id === 'b'));
await db.delNodes(['b']);
check('db：delNodes 生效', (await db.allNodes()).length === 2);
await db.setKV('k1', { v: 1 });
check('db：kv 读写', JSON.stringify(await db.getKV('k1')) === '{"v":1}');
await db.delKV('k1');
check('db：kv 删除', (await db.getKV('k1')) === undefined);
await db.clearAll();
check('db：clearAll 清空节点', (await db.allNodes()).length === 0);

/* ---------------- 假 IndexedDB 结构（供迁移段单测） ---------------- */
function wrap(s) {
  return {
    indexNames: { contains: (i) => s.indexes.has(i) },
    createIndex: (i, keyPath) => { s.indexes.set(i, keyPath); return {}; },
  };
}
function makeDb(names = []) {
  const stores = new Map(names.map(n => [n, { def: null, indexes: new Map() }]));
  return {
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore: (n, def) => {
      if (stores.has(n)) throw new Error('store 已存在: ' + n);
      stores.set(n, { def: def || null, indexes: new Map() });
      return wrap(stores.get(n));
    },
    _stores: stores,
  };
}
function makeTx(db) { return { objectStore: (n) => wrap(db._stores.get(n)) }; }

console.log(fail === 0 ? '\nDB 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
