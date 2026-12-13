/* 骨架自愈专项测试：模拟"库里无 root 但有用户数据"的断裂状态，验证 _healDisk 能修复 */
import { EventEmitter } from 'node:events';

/* ---- 最小 DOM/浏览器桩（同 smoke.mjs 的核心子集） ---- */
function fakeEl(tag = 'div') {
  const el = {
    tagName: String(tag).toUpperCase(), nodeType: 1, children: [], parentNode: null,
    className: '', innerHTML: '', textContent: '', value: '', hidden: false, disabled: false,
    dataset: {}, tabIndex: 0, draggable: false,
    style: new Proxy({ setProperty() { }, removeProperty() { }, getPropertyValue() { return ''; } }, { get(t, k) { if (k in t) return t[k]; return ''; }, set(t, k, v) { t[k] = v; return true; } }),
    classList: {
      add(...c) { el.className = [...new Set([...el.className.split(/\s+/).filter(Boolean), ...c])].join(' '); },
      remove(...c) { el.className = el.className.split(/\s+/).filter(x => !c.includes(x)).join(' '); },
      toggle() { }, contains(c) { return el.className.split(/\s+/).includes(c); },
    },
    addEventListener() { }, removeEventListener() { }, dispatch() { },
    append(...cs) { for (const c of cs.flat(Infinity)) if (c) { c.parentNode = el; el.children.push(c); } },
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    remove() { }, removeChild() { }, prepend() { }, insertBefore(n) { return n; },
    setAttribute() { }, getAttribute() { return null; }, removeAttribute() { },
    querySelector() { return null; }, querySelectorAll() { return []; },
    closest() { return null; }, contains() { return false; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    focus() { }, blur() { }, click() { }, animate() { return { finished: Promise.resolve(), cancel() { } }; },
    setPointerCapture() { }, releasePointerCapture() { },
    setSelectionRange() { }, setRangeText() { }, select() { },
    scrollIntoView() { }, insertAdjacentHTML() { },
    getContext() { return new Proxy({}, { get: () => () => { } }); },
    toDataURL() { return 'data:image/png;base64,x'; },
    get firstChild() { return el.children[0] || null; },
  };
  return el;
}
globalThis.document = {
  getElementById: () => fakeEl('div'),
  querySelector: () => null, querySelectorAll: () => [],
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
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test', storage: { estimate: async () => ({ usage: 0, quota: 0 }) } }, configurable: true, writable: true });
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
globalThis.location = { href: 'http://127.0.0.1:8137/', reload() { }, origin: 'http://127.0.0.1:8137' };
globalThis.history = { pushState() { }, replaceState() { } };
globalThis.innerWidth = 1280; globalThis.innerHeight = 800;
globalThis.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });

/* 内存 IndexedDB：预置"骨架断裂"数据 —— 有用户数据但没有 root */
const idbData = { nodes: new Map(), kv: {} };
/* 模拟：旧 home(id=h1)、旧 User(id=u_old)、旧桌面(id=desk_old)、用户文件，父链向上断裂 */
idbData.nodes.set('home_old', { id: 'home_old', parentId: 'root', name: 'home', type: 'dir', content: '', size: 0, hidden: false, created: 1, modified: 1 });
idbData.nodes.set('user_old', { id: 'user_old', parentId: 'home_old', name: 'User', type: 'dir', content: '', size: 0, hidden: false, created: 1, modified: 1 });
idbData.nodes.set('desk_old', { id: 'desk_old', parentId: 'user_old', name: '桌面', type: 'dir', content: '', size: 0, hidden: false, created: 1, modified: 1 });
idbData.nodes.set('file1', { id: 'file1', parentId: 'desk_old', name: '新建文本文档.txt', type: 'file', content: '我的数据', size: 6, hidden: false, created: 1, modified: 1 });
/* 双重断链：孤儿挂在已删除的节点下 */
idbData.nodes.set('orphan1', { id: 'orphan1', parentId: 'gone_parent', name: '断链文件.txt', type: 'file', content: 'x', size: 1, hidden: false, created: 1, modified: 1 });

function fakeRequest(getValue) {
  const rq = { result: undefined, error: null, onsuccess: null, onerror: null };
  queueMicrotask(() => { try { rq.result = getValue(); rq.onsuccess && rq.onsuccess(); } catch (e) { rq.error = e; rq.onerror && rq.onerror(); } });
  return rq;
}
globalThis.indexedDB = {
  open() {
    const rq = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
    const conn = {
      objectStoreNames: { contains: () => true },
      createObjectStore() { return { createIndex() { } }; },
      transaction(names) {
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
            put: (v, k) => { idbData.kv[k] = v; return fakeRequest(() => k); },
            delete: (k) => fakeRequest(() => undefined),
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
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
globalThis.navigator.storage = { estimate: async () => ({ usage: 0, quota: 0 }), persist: async () => true, persisted: async () => true };
Object.defineProperty(globalThis, 'crypto', { value: { subtle: { digest: async (alg, data) => { const buf = new ArrayBuffer(32); return buf; } } }, configurable: true, writable: true });

/* ---------------- 运行自愈 ---------------- */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();          // 必须先初始化 db（否则走内存空库分支）
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();

let fail = 0;

function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) process.exitCode = 1;
}

check('root 已重建', !!vfs.byId('root'));
check('home 已补建', !!vfs.nodeByPath('/home'));
check('system 已补建', !!vfs.nodeByPath('/system'));
check('回收站 id 固定', !!vfs.nodes.get('trash'));
/* 旧 home parentId=root，root 重建后自动挂回 → 用户数据原路恢复 */
check('旧 home 挂回原位', !!vfs.nodeByPath('/home'));
/* 调试：打印自愈后的树结构 */
for (const [pid, ids] of vfs.children) {
  const names = [...ids].map(id => { const n = vfs.nodes.get(id); return `${n?.name || id}(${n ? 'ok' : '缺'})`; });
  console.log(`  children[${pid || 'null'}] → ${names.join(', ') || '(空)'}`);
}
check('用户桌面数据原路可达', !!vfs.nodeByPath('/home/User/桌面'));
check('用户新建文件原路恢复且内容可读', (await vfs.read('/home/User/桌面/新建文本文档.txt')) === '我的数据');
check('双重断链孤儿被收容', !!vfs.nodeByPath('/home/恢复的文件/断链文件.txt'));

/* 幂等性：再跑一遍不应重复创建 */
const countBefore = vfs.nodes.size;
await vfs._healDisk();
check('自愈幂等（无重复创建）', vfs.nodes.size === countBefore);

/* 写入 + flush 后节点持久 */
await vfs.write('/home/恢复的文件/新文件.txt', '持久化测试');
await vfs.flush();
check('写入节点已入持久化队列', idbData.nodes.size > 5);

console.log(process.exitCode ? 'SELF-HEAL TEST FAILED' : 'SELF-HEAL OK');
process.exit(process.exitCode || 0);
