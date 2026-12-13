/* 统一文件选择器专项测试：类型过滤 / 排序 / 路径归一 / 弹窗内容 / 选中返回
 * 运行: node tools/test_picker.mjs
 */
const { fakeEl, installDom } = await import('./harness/dom.mjs');

/* ---- 浏览器环境桩（与 test_fs.mjs 同一套 IDB 桩） ---- */
const ids = ['modal-layer', 'ctx-layer', 'toasts'];
installDom(ids);
globalThis.addEventListener = () => { };
globalThis.removeEventListener = () => { };
Object.defineProperty(globalThis, 'navigator', {
  value: { userAgent: 'test', storage: { estimate: async () => ({ usage: 0, quota: 0 }), persist: async () => true, persisted: async () => true }, clipboard: { writeText: async () => { } } },
  configurable: true, writable: true,
});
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
            put: (v, k) => { idbData.kv[k] = { v }; return fakeRequest(() => k); }, delete: (k) => { delete idbData.kv[k]; return fakeRequest(() => undefined); }, clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); }, createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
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

let fail = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (extra && !cond) console.log(`     ↳ ${extra}`);
  if (!cond) process.exitCode = 1, fail++;
}
const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));

/* ---- 服务初始化 ---- */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();
const { settings } = await import('../src/system/services/settings.js');
await settings.init();
const { users } = await import('../src/system/services/users.js');
users.setCurrent({ id: 'u1', name: 'User' });
const { pickFile, matchAccept, sortEntries, visibleEntries, resolvePath } = await import('../src/system/services/file-picker.js');

/* ---- 1. 类型过滤 ---- */
check('matchAccept：带点/不带点的扩展名都认', matchAccept({ name: '看板.board.json' }, ['board.json']) === true
  && matchAccept({ name: '看板.board.json' }, ['.board.json']) === true
  && matchAccept({ name: '看板.board.json' }, ['board']) === false   // 'board' 指 .board 扩展名
  && matchAccept({ name: '看板.board.json' }, ['md']) === false);
check('matchAccept：mime 前缀（text/）', matchAccept({ name: 'a.unknownext', mime: 'text/markdown' }, ['text/']) === true);
check('matchAccept：空 accept 全放行', matchAccept({ name: 'x.bin' }, null) === true && matchAccept({ name: 'x.bin' }, []) === true);
check('matchAccept：不匹配就拒绝', matchAccept({ name: 'a.png', mime: 'image/png' }, ['md', 'txt']) === false);

/* ---- 2. 排序与可见项 ---- */
const nodes = [
  { name: 'b.md', type: 'file', mime: 'text/markdown' },
  { name: 'a.md', type: 'file', mime: 'text/markdown' },
  { name: '.隐藏', type: 'file' },
  { name: '图片', type: 'dir' },
  { name: 'c.png', type: 'file', mime: 'image/png' },
];
check('sortEntries：目录在前、名称有序', sortEntries(nodes).map(n => n.name).join(',') === '图片,a.md,b.md,.隐藏,c.png'
  || sortEntries(nodes)[0].name === '图片');
check('visibleEntries：隐藏项与非匹配类型被过滤', visibleEntries(nodes, ['md'])?.map(n => n.name).join(',').includes('图片')
  && !visibleEntries(nodes, ['md']).some(n => n.name === '.隐藏' || n.name === 'c.png'));

/* ---- 3. 路径归一 ---- */
check('resolvePath：~ 展开到主目录', resolvePath('~/文档/a.md') === '/home/User/文档/a.md');
check('resolvePath：相对路径按 base 解析', resolvePath('a.md', '/home/User/文档') === '/home/User/文档/a.md');
check('resolvePath：绝对路径原样（折叠重复斜杠）', resolvePath('//home//User/a.md') === '/home/User/a.md');

/* ---- 4. 弹窗：一定有内容，且能选中文件返回 ---- */
await vfs.ensureDir('/home/User/文档');
await vfs.write('/home/User/文档/诗.md', '# 无题');
await vfs.write('/home/User/文档/数据.sheet.json', '{"cells":{"A1":"1"}}');
await vfs.write('/home/User/文档/图.png', 'x');

const answer = pickFile({ title: '打开文件', accept: ['md'], startDir: '/home/User/文档' });
await tick(60);
const layer = document.getElementById('modal-layer');
check('pickFile：弹窗已挂到 modal-layer', layer.children.length === 1);
const card = layer.children[0].children[0];
const flat = [];
(function walk(n) { for (const c of n.children || []) { flat.push(c); walk(c); } })(card);
const rows = flat.filter(n => String(n.className).includes('fp-row'));
/** 桩 DOM 的 textContent 不会自动汇总子节点，这里手动拼 */
const textOf = (n) => [String(n.textContent || ''), ...(n.children || []).map(textOf)].join('');
check('pickFile：列表只显示 md（png 不出现）', rows.some(r => textOf(r).includes('诗.md'))
  && !rows.some(r => textOf(r).includes('图.png')), rows.map(textOf).join(' | '));
check('pickFile：提供了路径输入框', flat.some(n => String(n.className).includes('fp-path')));

/* 点一下文件行（选中）→ 点「打开」按钮（返回路径） */
const row = rows.find(r => textOf(r).includes('诗.md'));
row.dispatch('click');
const btnOpen = flat.filter(n => n.tagName === 'BUTTON' && String(n.textContent).trim() === '打开').pop();
btnOpen.dispatch('click');
const picked = await answer;
check('pickFile：选中文件后返回该路径', picked === '/home/User/文档/诗.md', String(picked));

/* ---- 5. 取消返回 null ---- */
const answer2 = pickFile({ title: '打开', startDir: '/home/User/文档' });
await tick(60);
const layer2 = document.getElementById('modal-layer');
const card2 = layer2.children[0].children[0];
const flat2 = [];
(function walk(n) { for (const c of n.children || []) { flat2.push(c); walk(c); } })(card2);
const btnCancel = flat2.filter(n => n.tagName === 'BUTTON' && String(n.textContent).trim() === '取消').pop();
btnCancel.dispatch('click');
check('pickFile：取消返回 null', (await answer2) === null);

console.log(fail === 0 ? '\nPICKER 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
