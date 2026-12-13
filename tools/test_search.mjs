/* 全局内容搜索专项测试 */
const { EventEmitter } = await import('node:events');

/* 复用内存环境桩（同 test_backup_lock.mjs 的精简版） */
function fakeEl(tag = 'div') {
  const el = { tagName: String(tag).toUpperCase(), nodeType: 1, children: [], parentNode: null, className: '', innerHTML: '', textContent: '', value: '', hidden: false, dataset: {}, style: {}, classList: { add() { }, remove() { }, toggle() { }, contains() { return false; } }, addEventListener() { }, removeEventListener() { }, append(...cs) { for (const c of cs.flat(Infinity)) if (c) { c.parentNode = el; el.children.push(c); } }, appendChild(c) { c.parentNode = el; el.children.push(c); return c; }, remove() { }, removeChild() { }, querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute() { }, getAttribute() { return null; }, closest() { return null; }, contains() { return false; }, getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }, focus() { }, click() { }, getContext() { return new Proxy({}, { get: () => () => { } }); } };
  return el;
}
globalThis.document = { getElementById: () => fakeEl('div'), querySelector: () => null, querySelectorAll: () => [], createElement: (t) => fakeEl(t), createTextNode: (t) => ({ nodeType: 3, textContent: t }), addEventListener() { }, removeEventListener() { }, documentElement: fakeEl('html'), body: fakeEl('body'), head: fakeEl('head'), title: '', activeElement: null, visibilityState: 'visible' };
globalThis.window = globalThis;
globalThis.addEventListener = () => { };
globalThis.removeEventListener = () => { };
globalThis.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);
globalThis.cancelAnimationFrame = () => { };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test', storage: { estimate: async () => ({ usage: 0, quota: 0 }), persist: async () => true, persisted: async () => true } }, configurable: true, writable: true });
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
globalThis.location = { href: 'http://x/', reload() { }, origin: 'http://x' };
globalThis.history = { pushState() { }, replaceState() { } };
globalThis.innerWidth = 1280; globalThis.innerHeight = 800;
function param() { const o = { value: 0 }; o.setValueAtTime = () => o; o.linearRampToValueAtTime = () => o; o.exponentialRampToValueAtTime = () => o; return o; }
globalThis.AudioContext = class { constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; } resume() { return Promise.resolve(); } createGain() { return { gain: param(), connect() { }, disconnect() { } }; } createOscillator() { return { type: '', frequency: param(), connect() { }, start() { }, stop() { } }; } createBufferSource() { return { connect() { }, start() { }, stop() { } }; } createMediaElementSource() { return { connect() { } }; } createBuffer() { return { getChannelData: () => new Float32Array(8) }; } };
globalThis.Audio = class { constructor() { this.volume = 1; } play() { return Promise.resolve(); } pause() { } };

const idbData = { nodes: new Map(), kv: {} };
function fakeRequest(getValue) { const rq = { result: undefined, onsuccess: null, onerror: null }; queueMicrotask(() => { rq.result = getValue(); rq.onsuccess && rq.onsuccess(); }); return rq; }
globalThis.indexedDB = {
  open() {
    const rq = { result: null, onsuccess: null, onerror: null };
    const conn = {
      objectStoreNames: { contains: () => true }, createObjectStore() { return { createIndex() { } }; },
      transaction() {
        const stores = {
          nodes: {
            get: (k) => fakeRequest(() => idbData.nodes.get(k)), getAll: () => fakeRequest(() => [...idbData.nodes.values()]),
            put: (v) => { idbData.nodes.set(v.id, v); return fakeRequest(() => v.id); }, delete: (k) => { idbData.nodes.delete(k); return fakeRequest(() => undefined); }, clear: () => { idbData.nodes.clear(); return fakeRequest(() => undefined); }, createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
          },
          kv: {
            get: (k) => fakeRequest(() => (idbData.kv[k] ?? {}).v), getAllKeys: () => fakeRequest(() => Object.keys(idbData.kv)),
            clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); },
            put: (v, k) => { idbData.kv[k] = { v }; return fakeRequest(() => k); }, delete: (k) => fakeRequest(() => undefined), clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); }, createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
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
Object.defineProperty(globalThis, 'crypto', { value: { subtle: { digest: async () => new ArrayBuffer(32) } }, configurable: true, writable: true });

/* ---------------- 开始 ---------------- */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();
const { searchContent } = await import('../src/system/services/search.js');

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) process.exitCode = 1, fail++;
}

await vfs.ensureDir('/home/User/文档');
await vfs.ensureDir('/home/User/图片');
await vfs.write('/home/User/文档/待办.md', '# 今日待办\n- 修复登录页 bug\n- 写周报\n- 修复首页样式错位\n');
await vfs.write('/home/User/文档/笔记.txt', 'JavaScript 是弱类型语言。');
await vfs.write('/home/User/文档/数据.json', '{"name": "NovaOS", "tag": "browser"}');
await vfs.write('/home/User/图片/logo.png', 'binary-ish');

/* 文件名匹配（vfs.search 语义） */
const byName = vfs.search('待办', '/', 10);
check('文件名搜索：命中', byName.length === 1 && byName[0].node.name === '待办.md');

/* 内容搜索 */
const r1 = searchContent('bug', { limit: 5 });
check('内容搜索：命中 .md', r1.length === 1 && r1[0].node.name === '待办.md');
check('内容搜索：带行号', r1[0]?.lineNo === 2);

const r2 = searchContent('弱类型', { limit: 5 });
check('内容搜索：中文命中 .txt', r2.length === 1 && r2[0].node.name === '笔记.txt');

const r3 = searchContent('novaos', { limit: 5 });
check('内容搜索：大小写不敏感', r3.length === 1 && r3[0].node.name === '数据.json');

/* 图片/二进制不参与内容搜索 */
const r4 = searchContent('binary', { limit: 5 });
check('内容搜索：非文本文件跳过', !r4.some(r => r.node.name === 'logo.png'));

/* 不存在的内容 */
check('内容搜索：无结果返回空数组', searchContent('绝不存在的词xyz', { limit: 5 }).length === 0);

/* limit 生效 */
for (let i = 0; i < 10; i++) await vfs.write(`/home/User/文档/bulk${i}.txt`, `这里是 limit 关键词 ${i}`);
check('内容搜索：limit 截断', searchContent('limit 关键词', { limit: 3 }).length === 3);

console.log(fail === 0 ? '\nSEARCH 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
