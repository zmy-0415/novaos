/* 多文件删除专项测试：复现"多个删除进回收站，但原目录文件没减少" */
import { EventEmitter } from 'node:events';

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
    addEventListener() { }, removeEventListener() { },
    append(...cs) { for (const c of cs.flat(Infinity)) if (c) { c.parentNode = el; el.children.push(c); } },
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    remove() { }, removeChild() { }, prepend() { }, insertBefore(n) { return n; },
    setAttribute() { }, getAttribute() { return null; }, removeAttribute() { },
    querySelector() { return null; }, querySelectorAll() { return { forEach() { } }; },
    closest() { return null; }, contains() { return false; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    focus() { }, blur() { }, click() { }, animate() { return { finished: Promise.resolve(), cancel() { } }; },
    setPointerCapture() { }, releasePointerCapture() { }, scrollIntoView() { }, insertAdjacentHTML() { },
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
globalThis.addEventListener = () => { }; globalThis.removeEventListener = () => { };
globalThis.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);
globalThis.cancelAnimationFrame = () => { };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test', storage: { estimate: async () => ({ usage: 0, quota: 0 }), persist: async () => true, persisted: async () => true } }, configurable: true, writable: true });
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
globalThis.location = { href: 'http://127.0.0.1:8137/', origin: 'http://127.0.0.1:8137', reload() { } };
globalThis.history = { pushState() { }, replaceState() { } };
globalThis.innerWidth = 1280; globalThis.innerHeight = 800;
Object.defineProperty(globalThis, 'crypto', { value: { subtle: { digest: async () => new ArrayBuffer(32) } }, configurable: true, writable: true });

/* 内存 IndexedDB */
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
      objectStoreNames: { contains: () => true }, createObjectStore() { return { createIndex() { } }; },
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
            put: (v, k) => { idbData.kv[k] = v; return fakeRequest(() => k); },
            delete: (k) => fakeRequest(() => undefined), clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); },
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

const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();

function check(name, cond) { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`); if (!cond) process.exitCode = 1; }

/* 搭建：桌面 + 3 个文件 */
const desk = await vfs.ensureDir('/home/User/桌面');
await vfs.write('/home/User/桌面/A.txt', 'a');
await vfs.write('/home/User/桌面/B.txt', 'b');
await vfs.write('/home/User/桌面/C.txt', 'c');
await vfs.flush();

const before = (await vfs.list('/home/User/桌面')).length;
check('初始桌面 3 个文件', before === 3);

/* 模拟 deleteToTrash 的多选删除（与 fileops.js 相同的循环） */
const paths = ['/home/User/桌面/A.txt', '/home/User/桌面/B.txt', '/home/User/桌面/C.txt'];
for (const p of paths) { try { await vfs.rm(p, { toTrash: true }); } catch (e) { console.log('  rm 异常:', p, e.message); } }

const after = (await vfs.list('/home/User/桌面')).length;
const trash = await vfs.trashList();
check(`删除后桌面文件减少 (${before} → ${after})`, after === before - 3);
check('回收站有 3 个条目', trash.length === 3);
check('回收站条目 parentId=trash', trash.every(n => n.parentId === 'trash'));

/* flush 后读回数据库验证 */
await vfs.flush();
await new Promise(r => setTimeout(r, 10));
const deskNode = vfs.stat('/home/User/桌面');
const aNode = [...idbData.nodes.values()].find(n => n.name === 'A.txt');
check('A.txt 已落盘且 parentId=trash', aNode && aNode.parentId === 'trash');

/* 模拟重启：清空内存重新从库加载，验证删除持久化 */
const vfsMod = await import('../src/system/services/fs.js');
vfs2_check: {
  /* 新建一个 VFS 实例语义：直接重跑 init 逻辑（简化：检查库内记录） */
  const all = [...idbData.nodes.values()];
  const stillOnDesk = all.filter(n => n.parentId === desk.id);
  check('落盘后桌面下无残留文件节点', stillOnDesk.length === 0);
  const inTrash = all.filter(n => n.parentId === 'trash');
  check('落盘后回收站下有 3 个节点', inTrash.length === 3);
}

/* 场景二：模拟用户实际操作——断链数据自愈收容到"恢复的文件"后，在里面多选删除 */
{
  const idb2 = { nodes: new Map(), kv: {} };
  /* 库状态：无 root，有断链的文件夹 + 文件（历史上曾被删到回收站但 trash 节点丢失） */
  idb2.nodes.set('f_old', { id: 'f_old', parentId: 'gone', name: '旧资料', type: 'dir', content: '', size: 0, hidden: false, created: 1, modified: 1 });
  idb2.nodes.set('doc1', { id: 'doc1', parentId: 'f_old', name: '报告.docx', type: 'file', content: 'x', size: 1, hidden: false, created: 1, modified: 1 });
  idb2.nodes.set('doc2', { id: 'doc2', parentId: 'f_old', name: '照片.jpg', type: 'file', content: 'y', size: 1, hidden: false, created: 1, modified: 1 });
  idb2.nodes.set('loose1', { id: 'loose1', parentId: 'gone2', name: '散落文件.txt', type: 'file', content: 'z', size: 1, hidden: false, created: 1, modified: 1 });
  /* 用第二个内存库跑一次完整 init */
  const saved = idbData.nodes; idbData.nodes = idb2.nodes;
  const vfsMod = await import('../src/system/services/fs.js');
  const { vfs: v2 } = vfsMod;
  /* 直接重置实例状态模拟冷启动 */
  v2.nodes = new Map(); v2.children = new Map(); v2._dirtyPut = new Map(); v2._dirtyDel = new Set(); v2._flushing = false;
  await v2.init();

  const rescue = v2.stat('/home/恢复的文件');
  check('恢复目录存在', !!rescue);
  const rescueList = await v2.list('/home/恢复的文件');
  check(`断链数据已收容（${rescueList.map(n => n.name).join('、')}）`, rescueList.length === 2);

  /* 多选删除恢复目录里的全部条目 */
  const targets = rescueList.map(n => `/home/恢复的文件/${n.name}`);
  for (const p of targets) { try { await v2.rm(p, { toTrash: true }); } catch (e) { console.log('  rm 异常:', p, e.message); } }
  const afterList = await v2.list('/home/恢复的文件');
  check(`恢复目录删除后清空 (${rescueList.length} → ${afterList.length})`, afterList.length === 0);
  const tl = await v2.trashList();
  check(`回收站收到 ${tl.length} 条`, tl.length === 2);
  /* 双挂载检查：所有节点只挂在 parentId 一处 */
  let dupCount = 0;
  for (const n of v2.nodes.values()) {
    if (n.id === 'root') continue;
    for (const [pid, ids] of v2.children) if (pid !== n.parentId && ids.has(n.id)) dupCount++;
  }
  check('无任何双挂载残留', dupCount === 0);
  idbData.nodes = saved;
}

console.log(process.exitCode ? 'DELETE TEST FAILED' : 'DELETE TEST OK');
process.exit(process.exitCode || 0);
