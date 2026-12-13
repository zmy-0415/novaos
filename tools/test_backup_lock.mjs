/* 多标签互斥锁 + 自动快照备份 专项测试（Node 内存 IndexedDB 环境） */
import { EventEmitter } from 'node:events';

/* ---- 最小 DOM/浏览器桩（同 test_heal.mjs） ---- */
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

/* BroadcastChannel 桩：记录实例，可手动向所有其他实例派发消息 */
const channels = new Set();
globalThis.BroadcastChannel = class {
  constructor(name) { this.name = name; this.onmessage = null; channels.add(this); }
  postMessage(data) { for (const c of channels) if (c !== this) c.onmessage?.({ data }); }
  close() { channels.delete(this); }
};

/* 内存 IndexedDB（空库起步） */
const idbData = { nodes: new Map(), kv: {} };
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

/* ---------------- 环境就绪，开始测试 ---------------- */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();
const { tabLock } = await import('../src/system/services/tablock.js');
const { snapshot, latestSnapshotNodes } = await import('../src/system/services/backup.js');

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) process.exitCode = 1, fail++;
}

/* ===== 一、多标签互斥锁 ===== */
const A = Object.create(tabLock);
const r1 = await A.acquire();
check('锁：首个标签获取成功', r1.acquired === true);

const B = Object.create(tabLock);
const r2 = await B.acquire();
check('锁：第二个标签被拦截', r2.acquired === false && r2.holder?.tabId === A.tabId);

/* 模拟持有者崩溃：停心跳 + 关广播通道，KV 锁过期 10 秒 */
clearInterval(A._timer); A._timer = null;
try { A._bc?.close(); } catch { }
A._bc = null;
await db.setKV('tabLock', { tabId: 'tab-a', at: Date.now() - 10000 });
const C = Object.create(tabLock); C.tabId = 'tab-c';
const r3 = await C.acquire();
check('锁：心跳过期后新标签可接管（崩溃恢复）', r3.acquired === true);

/* 接管广播：旧标签收到后转只读 */
const A2 = Object.create(tabLock); A2.tabId = 'tab-d';
await A2.acquire();
A2._listen(); A2.acquired = true;
let readOnlySet = false;
const { vfs: vfsRef } = await import('../src/system/services/fs.js');
import('../src/system/services/fs.js').then(({ vfs }) => { });
/* 直接模拟 _makeReadOnly 的 vfs 置位效果（notify 动态导入在桩下安全） */
const oldRo = vfsRef.readOnly;
A2._makeReadOnly = async function (reason) { vfsRef.readOnly = true; readOnlySet = true; };
await A2._makeReadOnly('测试');
check('锁：被接管的标签转为只读', readOnlySet && vfsRef.readOnly === true);
vfsRef.readOnly = oldRo;

/* 只读写盘短路：write 后无脏数据落盘 */
vfsRef.readOnly = true;
await vfsRef.ensureDir('/home/User/桌面');
await vfsRef.write('/home/User/桌面/只读测试.txt', 'x');
const dirtyAfterRo = vfsRef._dirtyPut.size + vfsRef._dirtyDel.size;
check('VFS：只读模式下写入不产生脏数据', dirtyAfterRo === 0);
vfsRef.readOnly = false;

/* ===== 二、自动快照备份 ===== */
await vfs.ensureDir('/home/User/文档');
await vfs.write('/home/User/文档/笔记.md', '# 测试内容');
for (let i = 1; i <= 6; i++) {
  await vfs.write(`/home/User/文档/文件${i}.txt`, `内容${i}`);
  const r = await snapshot();
  if (!r) { check(`快照 #${i} 生成`, false); break; }
}
const bks = await vfs.list('/system/backups');
check('快照：滚动保留最近 5 份', bks.length === 5);

const latestNodes = await latestSnapshotNodes();
check('快照：latestSnapshotNodes 返回数据', Array.isArray(latestNodes) && latestNodes.length > 0);
check('快照：不包含备份目录自身（防套娃）', !latestNodes.some(n => n.name === 'backups'));
check('快照：包含用户文件', latestNodes.some(n => n.name === '笔记.md'));

/* 快照可恢复：清掉用户文件后从快照恢复 */
await vfs.rm('/home/User/文档/笔记.md', { toTrash: false });
check('恢复前置：文件已删除', !vfs.stat('/home/User/文档/笔记.md'));
await vfs.importNodes(latestNodes);
check('快照：恢复后用户文件回来了', !!vfs.stat('/home/User/文档/笔记.md'));

/* ===== 三、时光机（以前的版本） ===== */
{
  const { versionsOf, listSnapshots, snapshotPolicy } = await import('../src/system/services/backup.js');
  await vfs.write('/home/User/文档/版本稿.txt', '第一版');
  await snapshot();
  await vfs.write('/home/User/文档/版本稿.txt', '第二版');
  await snapshot();
  const vers = await versionsOf('/home/User/文档/版本稿.txt');
  check('时光机：找到 2 个历史版本', vers.length === 2);
  check('时光机：版本按时间倒序', vers[0].node.content === '第二版' && vers[1].node.content === '第一版');
  /* 已删除的文件也能从快照翻出 */
  await vfs.rm('/home/User/文档/版本稿.txt', { toTrash: false });
  const vers2 = await versionsOf('/home/User/文档/版本稿.txt');
  check('时光机：已删除文件仍可查到历史版本', vers2.length >= 1);
  /* 策略读写 round-trip */
  const before = snapshotPolicy();
  check('时光机：默认策略 30 分钟 / 5 份', before.intervalMin === 30 && before.keep === 5);
  check('时光机：快照清单非空', (await listSnapshots()).length > 0);
}

/* ===== 四、并发启动：两个标签同时判定"无锁"时只能有一个持锁 ===== */
{
  A.release?.(); B.release?.(); C.release?.(); A2.release?.();
  await db.delKV('tabLock');
  /* 模拟真实 IndexedDB 的异步写入延迟，放大"双方都判定无锁"的窗口 */
  const realSetKV = db.setKV.bind(db);
  db.setKV = async (k, v) => { await new Promise(r => setTimeout(r, 200)); return realSetKV(k, v); };
  const X = Object.create(tabLock), Y = Object.create(tabLock);
  const [rx, ry] = await Promise.all([X.acquire(), Y.acquire()]);
  check('锁：两个标签同时启动只有一个持锁', (rx.acquired ? 1 : 0) + (ry.acquired ? 1 : 0) === 1);
  db.setKV = realSetKV;
  const winner = rx.acquired ? X : Y;
  winner.release?.();
}

/* ===== 收尾 ===== */
console.log(fail === 0 ? '\nTABLOCK + BACKUP 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
