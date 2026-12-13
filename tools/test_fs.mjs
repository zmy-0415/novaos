/* 工作区化文件系统专项测试：增量全文索引 + 单文件历史 + 工作区/最近文件
 * 运行: node tools/test_fs.mjs
 */
const { EventEmitter } = await import('node:events');

/* ---------------- 浏览器环境桩（同 test_search.mjs） ---------------- */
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
            put: (v, k) => { idbData.kv[k] = { v }; return fakeRequest(() => k); }, delete: (k) => { delete idbData.kv[k]; return fakeRequest(() => undefined); }, clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); }, createIndex() { },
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
const { searchContent, warmIndex, indexStats, invalidateIndex } = await import('../src/system/services/fsindex.js');
const { history } = await import('../src/system/services/history.js');
const { workspace } = await import('../src/system/services/workspace.js');

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { process.exitCode = 1; fail++; }
}

await vfs.ensureDir('/home/User/项目/src');
await vfs.write('/home/User/项目/src/main.js', 'const 入口 = 1;\nexport function run() { return 入口; }\n');
await vfs.write('/home/User/项目/说明.md', '# 项目\n- 待办：接入宿主桥接\n');
await vfs.write('/home/User/项目/big.log', 'x'.repeat(300 * 1024) + ' 超大文件里的词');

/* ---- 增量索引 ---- */
const n1 = warmIndex();
check('warmIndex：文本文件入索引', n1 >= 3 && indexStats().cached === n1 - 1);   // 超限的 big.log 不缓存正文
check('搜索：命中源码', searchContent('入口', { limit: 5 }).some(r => r.node.name === 'main.js'));
check('搜索：行号正确', searchContent('export function', { limit: 5 })[0]?.lineNo === 2);
check('搜索：超过 256KB 的文件不入索引', !searchContent('超大文件里的词', { limit: 5 }).length);

await vfs.write('/home/User/项目/src/main.js', 'const 入口 = 2;\n// 新增：增量失效\n');
const r2 = searchContent('增量失效', { limit: 5 });
check('写入后索引自动失效并命中新内容', r2.length === 1 && r2[0].node.name === 'main.js');
check('旧内容不再命中', !searchContent('export function', { limit: 5 }).length);
check('失效后缓存按新内容重建', indexStats().cached >= 1);

await vfs.rm('/home/User/项目/说明.md', { toTrash: false });
check('删除后不再命中', !searchContent('待办', { limit: 5 }).length);
check('已删节点的缓存被回收', indexStats().files === 2 && indexStats().cached === 1);

invalidateIndex();
check('手动失效后仍可搜索', searchContent('入口', { limit: 5 }).length === 1);
check('空查询返回空数组', searchContent('', { limit: 5 }).length === 0);
check('结果形状保持 { node, path, line, lineNo }', (() => {
  const r = searchContent('入口', { limit: 1 })[0];
  return r && r.node && typeof r.path === 'string' && typeof r.line === 'string' && typeof r.lineNo === 'number';
})());

/* ---- 单文件历史 ---- */
const P = '/home/User/项目/src/main.js';
check('首次记录成功', await history.record(P, 'v1 内容'));
check('内容未变不重复记录', !(await history.record(P, 'v1 内容')));
await history.record(P, 'v2 内容');
await history.record(P, 'v3 内容');
let versions = await history.list(P);
check('新→旧排序', versions.length === 3 && versions[0].content === 'v3 内容' && versions[2].content === 'v1 内容');
check('版本带时间、来源与唯一 id', typeof versions[0].t === 'number' && versions[0].source === '保存' && new Set(versions.map(v => v.id)).size === 3);

const id2 = versions[1].id;
await vfs.write(P, '当前磁盘内容');
const restored = await history.restore(P, id2);
check('恢复写回指定版本', (await vfs.read(P)) === 'v2 内容' && restored.content === 'v2 内容');
versions = await history.list(P);
check('恢复前的内容被另存一版（不丢数据）', versions.some(v => v.content === '当前磁盘内容' && v.source === '恢复前'));
check('恢复动作本身也记一版', versions.some(v => v.content === 'v2 内容' && v.source === '恢复'));
check('超过上限的单版不记录', !(await history.record(P, 'y'.repeat(600 * 1024))));

for (let i = 0; i < 30; i++) await history.record(P, `批量版本 ${i}`);
check('版本数封顶 20', (await history.list(P)).length === 20);
await history.clear(P);
check('clear 后清空', (await history.list(P)).length === 0);
check('历史存 KV，不进 VFS（不污染备份）', !(await vfs.exists('/system/history')) && Object.keys(idbData.kv).some(k => k.startsWith('history:')) === false);

/* ---- 工作区与最近文件 ---- */
const ws = await workspace.add('/home/User/项目');
check('加入工作区：默认取目录名', ws.name === '项目' && ws.root === '/home/User/项目');
check('同目录重复加入返回原条目', (await workspace.add('/home/User/项目')).id === ws.id);
await workspace.add('/home/User/项目/src', '源码');
check('列表含两个工作区', (await workspace.list()).length === 2);
await workspace.remove(ws.id);
check('移除工作区', (await workspace.list()).length === 1 && (await workspace.list())[0].name === '源码');

await workspace.touch('/home/User/项目/src/main.js');
await workspace.touch('/home/User/项目/说明.md');
await workspace.touch('/home/User/项目/src/main.js');
let recent = await workspace.recent();
check('最近文件：去重且置顶', recent.length === 2 && recent[0].path === '/home/User/项目/src/main.js');
for (let i = 0; i < 40; i++) await workspace.touch(`/home/User/批量${i}.txt`);
check('最近文件封顶 30', (await workspace.recent()).length === 30);
await workspace.forget('/home/User/项目/src/main.js');
check('forget 移除单条', !(await workspace.recent()).some(r => r.path === '/home/User/项目/src/main.js'));
await workspace.clearRecent();
check('clearRecent 清空', (await workspace.recent()).length === 0);

/* ---- 符号收集（工作台 @ 跳符号的服务层） ---- */
const { collectSymbols, symbolsOfFile, clearSymbolCache, symbolStats } = await import('../src/system/services/symbols.js');
const symDir = '/home/User/符号项目';
await vfs.ensureDir(`${symDir}/src`);
await vfs.ensureDir(`${symDir}/node_modules`);
await vfs.write(`${symDir}/src/main.js`, 'export function boot() {}\nconst cfg = {};\n');
await vfs.write(`${symDir}/src/util.js`, 'export function helper() {}\nclass Box {}\n');
await vfs.write(`${symDir}/notes.md`, '# 说明\n## 安装\n');
await vfs.write(`${symDir}/node_modules/dep.js`, 'export function shouldSkip() {}\n');
clearSymbolCache();
const collected = await collectSymbols(symDir);
const cnames = collected.map(s => s.name);
check('符号收集：目录内 js/md 符号全部命中', cnames.includes('boot') && cnames.includes('helper') && cnames.includes('Box') && cnames.includes('安装'), cnames.join(','));
check('符号收集：跳过 node_modules', !cnames.includes('shouldSkip'));
check('符号收集：条目带 path 与 line', collected.every(s => s.path.startsWith(symDir) && s.line >= 1));
check('符号收集：结果带类别标记', collected.some(s => s.kind === 'class') && collected.some(s => s.kind === 'heading'));
const before = symbolStats().cachedFiles;
await collectSymbols(symDir);
check('符号收集：二次收集命中缓存（不再增长）', symbolStats().cachedFiles === before, `${before} → ${symbolStats().cachedFiles}`);
await new Promise(r => setTimeout(r, 6));
await vfs.write(`${symDir}/src/main.js`, 'export function boot() {}\nexport function reboot() {}\n');
const after = (await collectSymbols(symDir)).map(s => s.name);
check('符号收集：文件改动后缓存失效并反映新符号', after.includes('reboot'), after.join(','));
const one = await symbolsOfFile(`${symDir}/src/util.js`);
check('symbolsOfFile：单文件符号含路径回填', one.length === 2 && one.every(s => s.path.endsWith('util.js')));
check('collectSymbols：limit 生效', (await collectSymbols(symDir, { limit: 2 })).length <= 2);
await vfs.rm(symDir, { toTrash: false });

console.log(fail === 0 ? '\nFS 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
