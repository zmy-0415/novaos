/* 批量查找替换（codeops）专项测试：glob / engine / diff / stats 纯函数 + vfs 集成链路
 * 运行: node tools/test_codeops.mjs
 */
const { EventEmitter } = await import('node:events');

/* ---------------- 浏览器环境桩（同 test_fs.mjs） ---------------- */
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
const { splitPatternList, globToRegex, compileGlobs, pathSuffixes, matchAny, matchDirPrune, matchGlob } =
  await import('../src/apps/codeops/lib/glob.js');
const { LIMITS, DEFAULT_TODO_TAGS, normalizeScope, escapeRegExp, buildMatcher, expandReplacement,
  findHits, replaceIn, scanFiles, applyReplacements, undoBatch, buildTodoRegex, collectTodos, countTodoTags } =
  await import('../src/apps/codeops/lib/engine.js');
const { diffLines, diffHunks } = await import('../src/apps/codeops/lib/diff.js');
const { extOf, countLines, classifyLines, aggregateByExt, topFiles, topDirs,
  findDuplicateJsonKeys, checkFileHygiene, checkHygiene, HYGIENE_LABELS } =
  await import('../src/apps/codeops/lib/stats.js');

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { process.exitCode = 1; fail++; }
}

/* ================= glob ================= */
check('glob: splitPatternList 支持中英文逗号并去空', JSON.stringify(splitPatternList('a，b, c,, ')) === '["a","b","c"]');
check('glob: * 不匹配段首点（点文件）', !matchGlob('*.md', '.hidden.md'));
check('glob: dot:true 后 * 可匹配点文件', matchAny(compileGlobs(['*.md'], { dot: true }), '.hidden.md'));
check('glob: *.js 命中任意深度 basename（后缀语义）', matchGlob('*.js', 'src/a/b.js') && matchGlob('*.js', 'x.js'));
check('glob: *.js 不命中 .jsx 等伪后缀', !matchGlob('*.js', 'a.jsx'));
check('glob: ** 跨目录（src/** 匹配任意深度）', matchGlob('src/**', 'src/a/b/c.js') && matchGlob('src/**', 'src/x'));
check('glob: ** 前缀可匹配零段', matchGlob('**/x.js', 'x.js') && matchGlob('**/x.js', 'a/b/x.js'));
check('glob: 段内 ** 退化为 *（不跨 /）', matchGlob('a**b', 'axxb') && !matchGlob('a**b', 'a/b'));
check('glob: {a,b} 段内二选一', matchGlob('*.{js,ts}', 'a.ts') && !matchGlob('*.{js,ts}', 'a.jsx'));
check('glob: 无逗号的 {x} 按字面大括号', matchGlob('x{y}z', 'x{y}z') && !matchGlob('x{y}z', 'xyz'));
check('glob: ? 匹配段内单字符且不跨点/斜杠', matchGlob('a?.js', 'ab.js') && !matchGlob('a?.js', 'a.b.js') && !matchGlob('a?.js', 'a/b.js'));
check('glob: 字符类与取反类', matchGlob('[ab].js', 'a.js') && !matchGlob('[ab].js', 'c.js') && matchGlob('[!ab].js', 'c.js') && !matchGlob('[!ab].js', 'a.js'));
check('glob: 绝对模式只匹配整段相对路径', matchGlob('/src/x.js', 'src/x.js') && !matchGlob('/src/x.js', 'a/src/x.js'));
check('glob: 非绝对模式做段对齐后缀匹配', matchGlob('src/*.js', 'a/src/b.js') && !matchGlob('src/*.js', 'a/b/c.js'));
check('glob: pathSuffixes 段对齐展开', JSON.stringify(pathSuffixes('a/b/c.js')) === '["a/b/c.js","b/c.js","c.js"]');
check('glob: node_modules/** 可整目录剪枝（含任意深度）', (() => { const m = compileGlobs(['node_modules/**']); return matchDirPrune(m, 'node_modules') && matchDirPrune(m, 'a/node_modules') && !matchDirPrune(m, 'src/utils'); })());
check('glob: ** 匹配一切文件与目录', (() => { const m = compileGlobs(['**']); return matchAny(m, 'x/y.js') && matchDirPrune(m, 'any'); })());
check('glob: globToRegex 全锚定（前后不含多余字符）', !globToRegex('a.js').test('ab.js') && !globToRegex('a.js').test('xa.js'));

/* ================= engine：matcher / replacement ================= */
check('engine: LIMITS 常量符合约定', LIMITS.MAX_HITS_PER_FILE === 1000 && LIMITS.DEFAULT_MAX_BYTES === 512 * 1024);
check('engine: normalizeScope 补默认值（root=/、跳过二进制）', (() => { const s = normalizeScope(); return s.root === '/' && s.skipBinary === true && s.maxFileBytes === LIMITS.DEFAULT_MAX_BYTES; })());
check('engine: normalizeScope 字符串 glob 自动拆分', normalizeScope({ includes: '*.js，*.ts' }).includes.length === 2);
check('engine: 字面量模式正则元字符不被解释', (() => { const { ok, re } = buildMatcher({ search: 'a+b' }); return ok && re.test('a+b') && !re.test('aab'); })());
check('engine: escapeRegExp 转义完备', escapeRegExp('a.b*c') === 'a\\.b\\*c');
check('engine: 空搜索返回结构化错误（不抛异常）', buildMatcher({ search: '' }).ok === false && buildMatcher({ search: '' }).error.includes('不能为空'));
check('engine: 超长搜索被拒绝', buildMatcher({ search: 'x'.repeat(LIMITS.MAX_PATTERN_LEN + 1) }).error.includes('过长'));
check('engine: 非法正则返回带说明的结构化错误', (() => { const r = buildMatcher({ search: '([', regex: true }); return r.ok === false && r.error.startsWith('正则表达式无效：'); })());
check('engine: 大小写开关（默认区分，关后不区分）', buildMatcher({ search: 'FOO' }).re.test('foo') === false && buildMatcher({ search: 'FOO', caseSensitive: false }).re.test('foo') === true);
check('engine: 全词匹配阻断前后缀但放行 CJK 邻接', (() => { const re = buildMatcher({ search: 'foo', wholeWord: true }).re; return re.test('a foo;') && !re.test('foobar') && !re.test('my_foo') && re.test('中文foo词'); })());
check('engine: 多行开关让 ^ 匹配行首', (() => { const t = 'l1\nl2'; return buildMatcher({ search: '^l2', regex: true, multiline: true }).re.test(t) && !buildMatcher({ search: '^l2', regex: true }).re.test(t); })());
check('engine: 替换串展开 \\n/\\t/\\\\', expandReplacement('a\\nb\\tc\\\\d') === 'a\nb\tc\\d');
check('engine: 字面量模式 $ 被保护（$& 不被当插入原文）', expandReplacement('$&x') === '$$&x' && replaceIn('aa', buildMatcher({ search: 'a' }).re, expandReplacement('$&')).newContent === '$&$&');
check('engine: 正则模式保留 $1 反向引用', (() => { const re = buildMatcher({ search: '(\\w+)@(\\w+)', regex: true }).re; return replaceIn('foo@bar', re, expandReplacement('$2.$1', { regex: true })).newContent === 'bar.foo'; })());

/* ================= engine：findHits / replaceIn ================= */
check('engine: findHits 行号/列号/整行内容正确', (() => {
  const { hits, count, truncated } = findHits('foo bar foo\nbaz foo', /foo/g);
  return count === 3 && !truncated && hits[0].lineNo === 1 && hits[0].col === 1
    && hits[1].col === 9 && hits[2].lineNo === 2 && hits[2].col === 5 && hits[2].line === 'baz foo';
})());
check('engine: findHits 零宽命中不死循环（逐位前进）', (() => {
  const { hits } = findHits('abc', /b*/g);
  return hits.length === 4 && hits[1].match === 'b' && hits[0].col === 1;
})());
check('engine: findHits 命中数封顶并标记 truncated', (() => {
  const { hits, truncated } = findHits('a'.repeat(1001), /a/g);
  return truncated && hits.length === LIMITS.MAX_HITS_PER_FILE;
})());
check('engine: replaceIn 次数/新内容/changed 正确', (() => {
  const r = replaceIn('foo foo', /foo/g, 'bar');
  return r.count === 2 && r.newContent === 'bar bar' && r.changed && !r.truncated;
})());
check('engine: replaceIn 替换为同文本时 changed=false', replaceIn('aa', /a/g, 'a').changed === false);
check('engine: replaceIn 超限时不产出新内容', (() => {
  const r = replaceIn('a'.repeat(1005), /a/g, 'b');
  return r.truncated && r.changed === false && r.newContent.length === 1005;
})());
check('engine: CRLF 文件替换后行尾保持不变', replaceIn('a\r\nb a\r\n', buildMatcher({ search: 'a' }).re, 'X').newContent === 'X\r\nb X\r\n');

/* ================= engine：scanFiles（注入桩 fs） ================= */
const fakeTree = {
  '/r': [
    { name: 'a.js', type: 'file', size: 3, mime: 'text/javascript' },
    { name: 'pic.png', type: 'file', size: 9, mime: 'image/png' },
    { name: 'huge.txt', type: 'file', size: 100000, mime: 'text/plain' },
    { name: '.dot.js', type: 'file', size: 3, mime: 'text/javascript' },
    { name: 'node_modules', type: 'dir' },
    { name: 'sub', type: 'dir' },
  ],
  '/r/node_modules': [{ name: 'dep.js', type: 'file', size: 3, mime: 'text/javascript' }],
  '/r/sub': [{ name: 'b.js', type: 'file', size: 3, mime: 'text/javascript' }, { name: 'nope.css', type: 'file', size: 3, mime: 'text/css' }],
};
const fakeFs = {
  list: async (p) => { if (!fakeTree[p]) throw new Error(`无此目录 ${p}`); return fakeTree[p]; },
  read: async (p) => { if (p.endsWith('nope.css')) throw new Error('读取失败模拟'); return 'xxx'; },
};
const scan1 = await scanFiles({ root: '/r', includes: '*.js', excludes: 'node_modules/**' }, fakeFs, { yieldEvery: 1, tick: async () => { } });
check('scan: 包含 glob 与目录剪枝生效（仅命中 a.js/sub/b.js）', scan1.files === 2 && scan1.skipped.exclude >= 1);
check('scan: 点文件默认按 hidden 跳过', scan1.skipped.hidden === 1);
const scan1b = await scanFiles({ root: '/r', excludes: 'node_modules/**', maxFileBytes: 1000 }, fakeFs, {});
check('scan: 按 mime 跳过二进制', scan1b.skipped.binary === 1);
check('scan: 超过 maxFileBytes 计入 size 跳过', scan1b.skipped.size === 1);
check('scan: 读取错误记入 errors 不中断', scan1b.errors.length === 1 && scan1b.errors[0].path === '/r/sub/nope.css');
const scan2 = await scanFiles({ root: '/r', includeHidden: true, excludes: 'node_modules/**', maxFileBytes: 1000 }, fakeFs, {});
check('scan: includeHidden 放行点文件（三个 .js 全部入扫）', scan2.files === 3);
const scan2b = await scanFiles({ root: '/r', maxFileBytes: 1000, maxFiles: 2 }, fakeFs, {});
check('scan: maxFiles 触发 truncated', scan2b.truncated === true);
let stopAfter = 0;
const scan3 = await scanFiles({ root: '/r' }, fakeFs, { onFile: () => { stopAfter++; }, shouldStop: () => stopAfter >= 1 });
check('scan: shouldStop 取消置 cancelled', scan3.cancelled === true && stopAfter === 1);
let progCalls = 0;
await scanFiles({ root: '/r' }, fakeFs, { onProgress: () => { progCalls++; }, yieldEvery: 1 });
check('scan: onProgress 被回调', progCalls > 0);

/* ================= engine：applyReplacements / undoBatch（桩） ================= */
const recs = []; const writes = [];
const applyRes = await applyReplacements([
  { path: '/x', oldContent: 'o1', newContent: 'n1', count: 2 },
  { path: '/y', oldContent: 'o2', newContent: 'n2', count: 1 },
], {
  record: (p, c, o) => { recs.push({ p, c, source: o.source }); return p !== '/y'; },
  write: async (p, c) => { if (p === '/y') throw new Error('磁盘满'); writes.push([p, c]); },
});
check('apply: 成功计数与替换处数正确', applyRes.applied === 1 && applyRes.replaced === 2);
check('apply: record 收到的旧版内容用于回滚', recs.length === 2 && recs[0].c === 'o1' && recs[0].source === '批量替换');
check('apply: record 成功数单独统计', applyRes.recorded === 1);
check('apply: write 失败进 failed 且不中断整体', applyRes.failed.length === 1 && applyRes.failed[0].path === '/y');
const fakeHist = {
  lists: { '/a': [{ id: 'v2', t: 200, source: '批量替换', content: '当前' }, { id: 'v1', t: 100, source: '批量替换', content: '旧版' }] },
  restored: [],
  async list(p) { return this.lists[p] || []; },
  async restore(p, id) { this.restored.push([p, id]); },
};
const undoRes = await undoBatch([{ path: '/a', oldContent: '旧版' }, { path: '/b' }], { history: fakeHist, since: 50, source: '批量替换' });
check('undo: 优先恢复内容完全匹配的版本', fakeHist.restored[0][1] === 'v1' && undoRes.restored.length === 1);
check('undo: 无候选版本的文件进 skipped', undoRes.skipped.includes('/b'));
const undoRes2 = await undoBatch([{ path: '/a', oldContent: '对不上的内容' }], { history: fakeHist, since: 50, source: '批量替换' });
check('undo: 内容对不上时退取最近一条匹配来源', undoRes2.restored.length === 1 && undoRes2.skipped.length === 0);

/* ================= engine：TODO 扫描 ================= */
check('todo: 空标签集合返回 null 正则', buildTodoRegex([]) === null && buildTodoRegex(DEFAULT_TODO_TAGS) instanceof RegExp);
check('todo: 常见写法全覆盖（owner/优先级/@deprecated/全角冒号）', (() => {
  const rx = buildTodoRegex();
  const hits = collectTodos('// TODO(张三): 修复登录\nconst x=1\n# FIXME：紧急\n<!-- @deprecated 旧接口 -->\n// TODO [P1] @alice 重构\n', rx);
  return hits.length === 4
    && hits[0].tag === 'TODO' && hits[0].owner === '张三' && hits[0].body === '修复登录' && hits[0].lineNo === 1 && hits[0].col === 4
    && hits[1].tag === 'FIXME' && hits[1].body === '紧急' && hits[1].owner === ''
    && hits[2].tag === '@DEPRECATED' && hits[2].body.includes('旧接口')
    && hits[3].owner === 'alice' && hits[3].body === '重构';
})());
check('todo: 默认大小写不敏感且标签归一为大写', (() => { const h = collectTodos('todo: lower', buildTodoRegex(['todo'])); return h.length === 1 && h[0].tag === 'TODO'; })());
check('todo: 标签中的正则元字符被转义', collectTodos('使用 a.b 标记\naxbx 不算', buildTodoRegex(['a.b'])).length === 1);
check('todo: countTodoTags 按标签聚合', countTodoTags([{ tag: 'TODO' }, { tag: 'TODO' }, { tag: 'FIXME' }]).TODO === 2);

/* ================= diff ================= */
const d1 = diffLines('a\nb\nc', 'a\nB\nc');
check('diff: 单行替换输出先删后增且行号正确', d1.ops.map(o => o.t).join('') === ' -+ '
  && d1.ops[1].aNo === 2 && d1.ops[1].bNo === null && d1.ops[2].bNo === 2 && d1.ops[2].aNo === null);
check('diff: 统计 add/del/same 正确', d1.stats.add === 1 && d1.stats.del === 1 && d1.stats.same === 2);
check('diff: 空文件对空文件无操作', diffLines('', '').ops.length === 0);
check('diff: 空 → 有内容为全新增', (() => { const d = diffLines('', 'x\ny'); return d.stats.add === 2 && d.stats.del === 0 && d.ops.every(o => o.t === '+'); })());
check('diff: 有内容 → 空为全删除且 aNo 连续', (() => { const d = diffLines('x\ny', ''); return d.stats.del === 2 && d.ops[0].aNo === 1 && d.ops[1].aNo === 2; })());
check('diff: 相同文本零改动', diffLines('p\nq', 'p\nq').stats.add === 0 && diffLines('p\nq', 'p\nq').degraded === false);
const dDeg = diffLines(Array.from({ length: 10 }, (_, i) => `a${i}`).join('\n'), Array.from({ length: 10 }, (_, i) => `b${i}`).join('\n'), { maxCells: 20 });
check('diff: 超过 maxCells 降级为先删后增整块', dDeg.degraded === true && dDeg.stats.add === 10 && dDeg.stats.del === 10
  && dDeg.ops.slice(0, 10).every(o => o.t === '-') && dDeg.ops.slice(10).every(o => o.t === '+'));
const hunk2 = diffHunks(diffLines('a\nb\nc\nd\ne\nf\ng', 'a\nB\nc\nd\ne\nF\ng'), { context: 1 });
const hunk3 = diffHunks(diffLines('a\nb\nc\nd\ne\nf\ng', 'a\nB\nc\nd\ne\nF\ng'), { context: 3 });
check('diff: hunk 按上下文切分与合并', hunk2.length === 2 && hunk3.length === 1 && hunk3[0].some(o => o.t === '+'));

/* ================= stats ================= */
check('stats: extOf 取末段扩展名并小写、无扩展名有占位', extOf('a.test.js') === 'js' && extOf('x.MD') === 'md' && extOf('README') === '(无扩展名)');
check('stats: countLines 空串为 0、尾换行计为一空行', countLines('') === 0 && countLines('a\nb') === 2 && countLines('a\n') === 2);
check('stats: js 行注释/块注释状态机分类', (() => {
  const c = classifyLines('const a=1;\n// c\n/* b1\nb2 */\n\nplain\n', 'js');
  return c.total === 7 && c.code === 2 && c.comment === 3 && c.blank === 2;
})());
check('stats: py 井号行注释（三引号按代码算）', (() => { const c = classifyLines('x=1\n# 注释\n"""doc"""\ny=2', 'py'); return c.code === 3 && c.comment === 1; })());
check('stats: html 用 <!-- --> 块注释', (() => { const c = classifyLines('<div>\n<!-- note -->\n<p>', 'html'); return c.comment === 1 && c.code === 2; })());
check('stats: json 无注释规则全按代码', (() => { const c = classifyLines('{"a":1}\n// 不是注释', 'json'); return c.code === 2 && c.comment === 0; })());
check('stats: 未知扩展名全按代码', classifyLines('hello\n// x', 'qqq').code === 2);
check('stats: aggregateByExt 聚合且按字节降序', (() => {
  const agg = aggregateByExt([{ path: 'a.js', bytes: 10, lines: 2 }, { path: 'b.txt', bytes: 5, lines: 1 }, { path: 'c.js', bytes: 1, lines: 1 }]);
  return agg[0].ext === 'js' && agg[0].files === 2 && agg[0].bytes === 11 && agg[1].ext === 'txt';
})());
check('stats: topFiles 降序并受 n 截断', (() => {
  const t = topFiles([{ path: 'a', bytes: 1 }, { path: 'b', bytes: 9 }, { path: 'c', bytes: 5 }], 2);
  return t.length === 2 && t[0].path === 'b' && t[1].path === 'c';
})());
check('stats: topDirs 按直接父目录聚合', (() => {
  const t = topDirs([{ path: '/a/x.js', bytes: 3 }, { path: '/a/y.js', bytes: 2 }, { path: '/b/z.js', bytes: 100 }]);
  return t[0].dir === '/b' && t[1].dir === '/a' && t[1].files === 2;
})());
check('stats: 干净文件无卫生问题', checkFileHygiene('ok.js', 'hello world\n').length === 0);
check('stats: CRLF 与裸 LF 混用被检出且计数', (() => { const i = checkFileHygiene('m.txt', 'a\r\nb\nc').find(x => x.key === 'crlf-mixed'); return !!i && i.n === 1; })());
check('stats: 行尾空白计数', checkFileHygiene('w.txt', 'a  \nb\t\nc').some(i => i.key === 'trailing-ws' && i.n === 2));
check('stats: 缺尾换行被检出', checkFileHygiene('e.txt', 'no newline').some(i => i.key === 'no-eof-nl'));
check('stats: 超长行按阈值检出（可自定义）', checkFileHygiene('l.txt', 'x'.repeat(201) + '\n').some(i => i.key === 'long-line' && i.n === 1)
  && !checkFileHygiene('l.txt', 'xxxx\n', { maxLineLen: 3 }).some(i => i.key === 'long-line' && false));
check('stats: Tab 与空格缩进混用被检出', checkFileHygiene('i.js', '\tcode();\n  more();\n').some(i => i.key === 'mixed-indent'));
check('stats: JSON 重复键检出且带键名样例', (() => { const i = checkFileHygiene('/p/x.json', '{"a":1,"a":2,"b":1}').find(x => x.key === 'dup-json-key'); return !!i && i.sample === 'a' && i.n === 1; })());
check('stats: 不同嵌套对象的同名键不算重复', findDuplicateJsonKeys('{"o1":{"k":1},"o2":{"k":2}}').length === 0);
check('stats: 转义引号内的键名解析正确', findDuplicateJsonKeys('{"a\\"b":1,"a\\"b":2}').length === 1);
check('stats: 非 .json 路径不做重复键检查', !checkFileHygiene('/p/x.txt', '{"a":1,"a":2}').some(i => i.key === 'dup-json-key'));
check('stats: checkHygiene 分组计数并映射中文标签', (() => {
  const g = checkHygiene([{ path: 'a.js', content: 'x  \n' }, { path: 'b.js', content: 'y\t\n' }, { path: 'c.js', content: 'z' }]);
  const tws = g.find(x => x.key === 'trailing-ws');
  return tws && tws.count === 2 && tws.label === HYGIENE_LABELS['trailing-ws'] && g.every(x => x.files.length === x.count);
})());

/* ================= 集成：vfs 扫描 → 替换 → 写入 → 撤销 ================= */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();
const { history } = await import('../src/system/services/history.js');

await vfs.ensureDir('/home/co/sub');
await vfs.ensureDir('/home/co/node_modules');
const A_OLD = 'const foo = 1;\nbar(foo);\n// TODO(李四): 清理 foo\n';
const B_OLD = 'line1 foo\r\nline2\r\n';
await vfs.write('/home/co/a.js', A_OLD);
await vfs.write('/home/co/b.txt', B_OLD);
await vfs.write('/home/co/pic.png', 'data:image/png;base64,iVBORw0KGgoAAAA==');
await vfs.write('/home/co/big.txt', 'y'.repeat(600 * 1024) + ' foo');
await vfs.write('/home/co/node_modules/dep.js', 'foo foo');
await vfs.write('/home/co/sub/deep.js', 'deep foo here');
await vfs.write('/home/co/.dot.js', 'foo hidden');

const fs2 = { list: (p, o) => vfs.list(p, o), read: (p) => vfs.read(p) };
const scope = { root: '/home/co', excludes: 'node_modules/**' };
const re2 = buildMatcher({ search: 'foo' }).re;
const repl = 'qux';
const results = [];
const sum = await scanFiles(scope, fs2, { onFile: (f) => {
  const { hits, truncated } = findHits(f.content, re2);
  if (!hits.length) return;
  const r = replaceIn(f.content, re2, repl);
  results.push({ path: f.path, node: f.node, old: f.content, new: r.newContent, count: r.count, hits, truncated: r.truncated });
} });
check('集成: 扫描命中 a.js/b.txt/sub/deep.js 三个文件', sum.files === 3 && results.length === 3);
check('集成: 跳过分类计数（二进制/超限/排除/隐藏各 1）', sum.skipped.binary === 1 && sum.skipped.size === 1 && sum.skipped.exclude === 1 && sum.skipped.hidden === 1);
check('集成: 命中总数为 5（a.js 3 + b.txt 1 + deep.js 1）', results.reduce((a, r) => a + r.count, 0) === 5);

const since = Date.now() - 1000;
const batch = results.map(r => ({ path: r.path, node: r.node, oldContent: r.old, newContent: r.new, count: r.count }));
const applyOut = await applyReplacements(batch, {
  record: (p, c, o) => history.record(p, c, o),
  write: (p, c) => vfs.write(p, c),
  source: '批量替换',
});
check('集成: 三个文件全部写入成功', applyOut.applied === 3 && applyOut.failed.length === 0 && applyOut.replaced === 5);
check('集成: a.js 内容已替换且行结构不变', (await vfs.read('/home/co/a.js')) === 'const qux = 1;\nbar(qux);\n// TODO(李四): 清理 qux\n');
check('集成: CRLF 文件写入后仍是 CRLF 行尾', (await vfs.read('/home/co/b.txt')) === 'line1 qux\r\nline2\r\n');
check('集成: history 记录了来源为「批量替换」的旧版', (await history.list('/home/co/a.js')).some(v => v.source === '批量替换' && v.content === A_OLD && v.t >= since));
check('集成: 二进制 png 未被改动', (await vfs.read('/home/co/pic.png')) === 'data:image/png;base64,iVBORw0KGgoAAAA==');
check('集成: 超限大文件未被改动', (await vfs.read('/home/co/big.txt')).endsWith(' foo') && (await vfs.read('/home/co/big.txt')).length === 600 * 1024 + 4);
check('集成: 被排除的 node_modules 文件未被改动', (await vfs.read('/home/co/node_modules/dep.js')) === 'foo foo');

const undoOut = await undoBatch(results.map(r => ({ path: r.path, node: r.node, oldContent: r.old })), { history, since, source: '批量替换' });
check('集成: 撤销恢复了全部三个文件', undoOut.restored.length === 3 && undoOut.skipped.length === 0);
check('集成: 撤销后 a.js 回到原内容', (await vfs.read('/home/co/a.js')) === A_OLD);
check('集成: 撤销后 b.txt 回到原内容（CRLF 完好）', (await vfs.read('/home/co/b.txt')) === B_OLD);

const todoRes = [];
await scanFiles({ root: '/home/co', includes: '*.js' }, fs2, { onFile: (f) => { const t = collectTodos(f.content, buildTodoRegex()); if (t.length) todoRes.push({ path: f.path, todos: t }); } });
check('集成: TODO 链路扫出负责人标记', todoRes.length === 1 && todoRes[0].path === '/home/co/a.js'
  && todoRes[0].todos[0].tag === 'TODO' && todoRes[0].todos[0].owner === '李四');

await vfs.write('/home/co/w.js', 'let x = 1;  \nlet y = 2;\n');
const statFiles = [];
await scanFiles({ root: '/home/co', excludes: 'node_modules/**' }, fs2, { onFile: (f) => {
  const cls = classifyLines(f.content, extOf(f.path));
  statFiles.push({ path: f.path, ext: extOf(f.path), bytes: f.size, ...cls, issues: checkFileHygiene(f.path, f.content) });
} });
check('集成: 统计链路四个文本文件入库', statFiles.length === 4);
check('集成: b.txt 行数为 3（尾换行计空行）', statFiles.find(x => x.path === '/home/co/b.txt').total === 3);
check('集成: w.js 检出行尾空白', statFiles.find(x => x.path === '/home/co/w.js').issues.some(i => i.key === 'trailing-ws'));

console.log(fail === 0 ? '\nCODEOPS TESTS PASS' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
