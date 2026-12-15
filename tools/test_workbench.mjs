/* 代码工作台专项测试：模型纯函数 + 应用模块契约
 * 运行: node tools/test_workbench.mjs
 */
const { caretPos, lineStart, scrollForLine, parseFileLine, LINE_H } = await import('../src/apps/workbench/lib/model.js');

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { process.exitCode = 1; fail++; }
}

/* ---- 1. 模型纯函数 ---- */
const text = 'line1\nline2\nline3';
check('caretPos：首行', JSON.stringify(caretPos(text, 0)) === '{"line":1,"col":1}');
check('caretPos：第二行行中', JSON.stringify(caretPos(text, 8)) === '{"line":2,"col":3}');
check('caretPos：末行行尾', JSON.stringify(caretPos(text, text.length)).includes('"line":3'));
check('lineStart：越界返回文末', lineStart(text, 99) === text.length);
check('lineStart：第 3 行行首', text.slice(lineStart(text, 3), lineStart(text, 3) + 5) === 'line3');
check('scrollForLine：不低于 0', scrollForLine(1, 400) === 0);
check('scrollForLine：居中大致的行号', scrollForLine(50, 400, LINE_H) === Math.max(0, Math.floor(49 * LINE_H - (400 - LINE_H) / 2)));
check('parseFileLine：a.txt:12', JSON.stringify(parseFileLine('src/a.txt:12')) === '{"path":"src/a.txt","line":12}');
check('parseFileLine：带列号', parseFileLine('a.js:3:9').line === 3);
check('parseFileLine：非定位串返回 null', parseFileLine('hello world') === null);

/* ---- 2. 应用模块契约（浏览器桩） ---- */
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
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
globalThis.location = { href: 'http://x/', reload() { }, origin: 'http://x' };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test', storage: { estimate: async () => ({ usage: 0, quota: 0 }), persist: async () => true, persisted: async () => true } }, configurable: true, writable: true });
globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });

const app = (await import('../src/apps/workbench/app.js')).default;
check('workbench 导出契约：id/title/setup', app.id === 'workbench' && typeof app.title === 'string' && typeof app.setup === 'function');

/* ---- 2.5 linkifyFileLines（命令输出跳转链接） ---- */
const { linkifyFileLines } = await import('../src/apps/workbench/lib/model.js');
const lk = linkifyFileLines('fail at src/app.js:42:7 and C:\\proj\\文档\\a.md:3');
check('linkify：unix 相对路径成链', lk.includes('data-path="src/app.js" data-line="42"'));
check('linkify：盘符+CJK 路径成链', lk.includes('data-line="3"') && lk.includes('a.md'));
check('linkify：无 file:line 原样返回', linkifyFileLines('plain output 123') === 'plain output 123');

/* ---- 3. fuzzyFilter（Ctrl+P 打分） ---- */const { fuzzyFilter } = await import('../src/apps/workbench/lib/model.js');
const files = [
  { path: '/mnt/proj/src/userService.js' },
  { path: '/mnt/proj/src/user.test.js' },
  { path: '/mnt/proj/README.md' },
  { path: '/mnt/proj/utils/uuid.js' },
];
const got = fuzzyFilter('user', files, r => r.path);
check('fuzzyFilter：子序列命中并按分数排序', got.length === 2 && got[0].path.includes('userService.js'));
check('fuzzyFilter：跨段子序列（ud → uuid.js 低分兜底）', fuzzyFilter('ud', files, r => r.path).length >= 1);
check('fuzzyFilter：全路径兜底命中', fuzzyFilter('projreadme', files, r => r.path).some(r => r.path.endsWith('README.md')));
check('fuzzyFilter：空查询返回空', fuzzyFilter('', files, r => r.path).length === 0);

/* ---- 3.5 项目文件索引（Ctrl+P / 资源管理器筛选共用） ---- */
{
  const P = await import('../src/apps/workbench/lib/project.js');
  check('isIgnoredDir：忽略依赖/构建/隐藏目录', P.isIgnoredDir('node_modules') && P.isIgnoredDir('.git') && P.isIgnoredDir('dist') && !P.isIgnoredDir('src'));
  const tree = {
    '/': [{ name: 'src', type: 'dir' }, { name: 'node_modules', type: 'dir' }, { name: '.git', type: 'dir' }, { name: 'README.md', type: 'file', size: 12 }],
    '/src': [{ name: 'main.js', type: 'file', size: 5 }, { name: 'lib', type: 'dir' }, { name: 'Doc.MD', type: 'file', size: 4 }],
    '/src/lib': [{ name: 'util.js', type: 'file', size: 2 }],
    '/node_modules': [{ name: 'pkg.js', type: 'file' }],
  };
  const idx = await P.buildFileIndex('/', async p => tree[p] || []);
  check('文件索引：递归收集并忽略 node_modules/.git', idx.files.map(f => f.rel).join(',') === 'README.md,src/Doc.MD,src/lib/util.js,src/main.js');
  check('文件索引：路径/大小/排序', idx.files.find(f => f.rel === 'src/lib/util.js').path === '/src/lib/util.js' && idx.files.find(f => f.rel === 'README.md').size === 12);
  const cut = await P.buildFileIndex('/', async p => tree[p] || [], { maxFiles: 1 });
  check('文件索引：maxFiles 截断标记', cut.files.length === 1 && cut.truncated === true);
  let rootNow = '/';
  const live = P.createProjectIndex({ getRoot: () => rootNow, lister: async p => tree[p] || [] });
  check('createProjectIndex：首次构建缓存', (await live.ensure()).files.length === 4 && live.loaded);
  rootNow = '/src';
  const changed = await live.ensure();
  check('createProjectIndex：项目根变化自动重建', changed.root === '/src' && changed.files.some(f => f.rel === 'lib/util.js') && !changed.files.some(f => f.rel === 'src/main.js'));
}

/* ---- 4. 符号抽取（@ 跳符号的纯函数层） ---- */
const { extractSymbols, SYMBOL_MARK } = await import('../src/system/services/symbols.js');
const jsSrc = [
  "import { x } from 'y';",
  "export function greet(name) {",
  "  return name;",
  "}",
  "const helper = (n) => n * 2;",
  "export class Widget extends Base {",
  "  render() { return 1; }",
  "  if (true) { }",
  "}",
  "async function* gen() { }",
].join('\n');
const syms = extractSymbols('a/widget.js', jsSrc);
const names = syms.map(s => s.name);
check('符号：导出函数与类被抽出', names.includes('greet') && names.includes('Widget'), names.join(','));
check('符号：箭头函数具名绑定识别为 const', names.includes('helper'));
check('符号：类方法识别为 method', syms.some(s => s.name === 'render' && s.kind === 'method'));
check('符号：if 不会被误判成方法', !names.includes('if'));
check('符号：生成器函数可抽出', names.includes('gen'));
check('符号：行号 1 基且指向声明行', syms.find(s => s.name === 'greet').line === 2 && syms.find(s => s.name === 'render').line === 7);
check('符号：sig 截断到 120 字符内', syms.every(s => s.sig.length <= 120));
const mdSyms = extractSymbols('docs/readme.md', '# 标题一\n正文\n## 小节 A\n### 小节 B');
check('符号：Markdown 标题按级别抽取', mdSyms.length === 3 && mdSyms[0].name === '标题一' && mdSyms.every(s => s.kind === 'heading'));
const jsonSyms = extractSymbols('package.json', '{\n  "name": "x",\n  "scripts": {\n    "test": "node"\n  }\n}');
check('符号：JSON 顶层键抽取（嵌套键不抽）', jsonSyms.some(s => s.name === 'name') && !jsonSyms.some(s => s.name === 'test'), JSON.stringify(jsonSyms.map(s => s.name)));
const pySyms = extractSymbols('a/tool.py', 'def one():\n    pass\n\nclass Two:\n    def three(self):\n        pass');
check('符号：Python def/class 抽取', pySyms.map(s => s.name).join(',') === 'one,Two,three', pySyms.map(s => s.name).join(','));
check('符号：未知类型文件返回空', extractSymbols('a.bin', 'function nope() {}').length === 0);
check('符号：类别标记齐备（界面用）', ['function', 'class', 'method', 'const', 'heading', 'key'].every(k => SYMBOL_MARK[k]));

/* ---- 5. 编辑内核 lib/edit.js ---- */
const E = await import('../src/apps/workbench/lib/edit.js');

check('Enter：继承上一行缩进', E.onEnter('  const a = 1;\n', 14, 14).insert === '\n  ');
check('Enter：行尾 { 再多进一层', E.onEnter('function f() {', 14, 14).insert === '\n  ');
check('Enter：撑开空花括号成三行', (() => {
  const r = E.onEnter('function f() {}', 14, 14);
  return r.insert === '\n  \n}' && r.caret === 3;
})());
check('Enter：Python 冒号同样进层', E.onEnter('def f():', 8, 8, { indent: '    ' }).insert === '\n    ');
check('Enter：块首回车只进一层且不吞换行', E.onEnter('if (a) {\n  b;\n}', 8, 8).insert === '\n  ');

check('配对：输入 ( 自动补 )', E.onPair('abc', 3, 3, '(').insert === '()');
check('配对：选中文本时包裹', E.onPair('say hi', 4, 6, '(').insert === '(hi)');
check('配对：光标已在 ) 上则跳过而非重复', E.onPair('f()', 2, 2, ')').skip === 1);
check('配对：引号成对', E.onPair('', 0, 0, '"').insert === '""');
check('退格：夹在括号中间一次删两个', (() => { const r = E.onBackspace('f()', 2, 2); return r.from === 1 && r.to === 3; })());
check('退格：普通字符不干预', E.onBackspace('ab', 2, 2) === null);

{
  const doc = 'aaa\nbbb\nccc';
  const r = E.indentLines(doc, 0, doc.length, { indent: '  ' });
  check('缩进：跨行整体加缩进', r.text === '  aaa\n  bbb\n  ccc', JSON.stringify(r.text));
  const back = E.indentLines(r.text, 2, r.text.length, { indent: '  ', outdent: true });
  check('反缩进：整体回到原样', back.text === doc, JSON.stringify(back.text));
  const tabbed = E.indentLines('a\nb', 0, 3, { indent: '\t' });
  check('缩进：支持 Tab 缩进风格', tabbed.text === '\ta\n\tb');
  const tabOut = E.indentLines('\ta\n\tb', 0, 5, { indent: '\t', outdent: true });
  check('反缩进：Tab 风格按一个 Tab 计算', tabOut.text === 'a\nb', JSON.stringify(tabOut.text));
  const single = E.indentLines('x', 0, 0, { indent: '  ' });
  check('缩进：无选区单行插入一个单位', single.insert === '  ');
}

{
  const doc = 'const a = 1;\nconst b = 2;';
  const on = E.toggleComment(doc, 0, doc.length, '//');
  check('注释：整块加 //', on.text === '//const a = 1;\n//const b = 2;', JSON.stringify(on.text));
  const off = E.toggleComment(on.text, 0, on.text.length, '//');
  check('注释：再按一次还原', off.text === doc, JSON.stringify(off.text));
  const mixed = E.toggleComment('//a\nb', 0, 6, '//');
  check('注释：混合状态只补未注释的行', mixed.text === '//a\n//b', JSON.stringify(mixed.text));
  const skipBlank = E.toggleComment('a\n\nb', 0, 4, '//');
  check('注释：空行跳过', skipBlank.text === '//a\n\n//b', JSON.stringify(skipBlank.text));
  check('注释：无规则语言返回 null 不乱插', E.toggleComment('a', 0, 1, null) === null);
}

check('删行：连同换行符一起删', E.deleteLine('a\nb\nc', 2, 2).text === 'a\nc');
check('删行：末行也能删', E.deleteLine('a\nb', 4, 4).text === 'a\n');
check('复制行：末行复制自动补换行', E.duplicateLine('a\nb', 2, 2).text === 'a\nb\nb');
check('复制行：中间行复制一份', E.duplicateLine('a\nb\nc', 2, 2).text === 'a\nb\nb\nc');
check('移动行：下移交换', E.moveLines('a\nb\nc', 0, 1, 1).text === 'b\na\nc');
check('移动行：上移交换', E.moveLines('a\nb\nc', 2, 3, -1).text === 'b\na\nc');
check('移动行：首行上移不动', E.moveLines('a\nb', 0, 1, -1) === null);
check('移动行：末行下移不动', E.moveLines('a\nb', 2, 3, 1) === null);

check('Ctrl+D：无选区先选单词', (() => { const r = E.selectWordOrNext('let foo = 1', 6, 6); return r && r.start === 4 && r.end === 7; })());
check('Ctrl+D：有选区跳到下一处相同文本', (() => { const r = E.selectWordOrNext('abc abc abc', 0, 3); return r && r.start === 4; })());
check('Ctrl+D：没有下一处返回 null', E.selectWordOrNext('abc ', 0, 3) === null);

{
  const doc = 'foo bar Foo\nfoobar';
  const ci = E.findMatches(doc, 'foo');
  check('查找：默认忽略大小写', ci.matches.length === 3, JSON.stringify(ci.matches));
  check('查找：区分大小写', E.findMatches(doc, 'foo', { caseSensitive: true }).matches.length === 2);
  const ww = E.findMatches(doc, 'foo', { wholeWord: true });
  check('查找：全词排除 foobar', ww.matches.length === 2, JSON.stringify(ww.matches.map(m => doc.slice(m.start, m.end))));
  const rx = E.findMatches('a1 b22 c333', '(\\w)(\\d+)', { regex: true });
  check('查找：正则命中带分组', rx.matches.length === 3 && rx.matches[0].groups[2] === '1');
  const bad = E.findMatches('abc', '(unclosed', { regex: true });
  check('查找：非法正则不抛错并给出 error', bad.matches.length === 0 && bad.error.length > 0);
  check('查找：零宽匹配不死循环', E.findMatches('aaa', 'b*', { regex: true }).matches.length === 0);
  const one = E.replaceAt(doc, ci.matches[0], 'X');
  check('替换：单处替换并给出新光标', one.text === 'X bar Foo\nfoobar' && one.caret === 1);
  const all = E.replaceAll(doc, ci.matches, 'X');
  check('替换：全部替换计数正确', all.count === 3 && all.text === 'X bar X\nXbar', JSON.stringify(all.text));
  const grp = E.replaceAll('a1 b2', E.findMatches('a1 b2', '(\\w)(\\d)', { regex: true }).matches, '$2$1', { regex: true });
  check('替换：$1 分组引用生效', grp.text === '1a 2b', grp.text);
  check('查找：命中数封顶（不卡死）', E.findMatches('x'.repeat(9000), 'x').matches.length === 5000);
}
check('注释前缀：按语言映射', E.commentPrefix('py') === '#' && E.commentPrefix('js') === '//' && E.commentPrefix('html') === null);
check('行首定位：lineStartAt 正确', E.lineStartAt('ab\ncd', 4) === 3 && E.lineStartAt('ab', 0) === 0);

/* 内置注册表懒加载条目存在 */
/* 应用清单已从系统层移到软件层（apps/catalog.js）——系统层不再反向依赖应用 */
const src = await import('node:fs').then(m => m.readFileSync(new URL('../src/apps/catalog.js', import.meta.url), 'utf8'));
check('catalog.js 已注册 workbench（懒加载器）', src.includes("id: 'workbench'") && src.includes('./workbench/app.js'));
const wbFs = await import('node:fs');
const wbApp = wbFs.readFileSync(new URL('../src/apps/workbench/app.js', import.meta.url), 'utf8');
check('workbench app.js ≤ 500 行', wbApp.split('\n').length <= 500, `${wbApp.split('\n').length} 行`);
check('工作台：项目索引 + 新快速打开 + 自定义分栏入口', wbApp.includes('createProjectIndex') && wbApp.includes('createQuickOpen') && wbApp.includes('wb-splitter'));
check('工作台：保存全部 / 重新打开标签 / 终端折叠命令', wbApp.includes('session.saveAll()') && wbApp.includes('session.reopenClosed()') && wbApp.includes('tasks.togglePanel()'));
const wbTree = wbFs.readFileSync(new URL('../src/apps/workbench/lib/tree.js', import.meta.url), 'utf8');
check('资源管理器：头部操作 + 项目文件筛选', wbTree.includes('wb-filter-in') && wbTree.includes('createAtRoot') && wbTree.includes('wb-side-actions'));
const wbTasks = wbFs.readFileSync(new URL('../src/apps/workbench/lib/tasks.js', import.meta.url), 'utf8');
check('终端面板：脚本按锁文件选包管理器、v2 长任务 timeoutMs=0', wbTasks.includes('pnpm-lock.yaml') && wbTasks.includes('Number(info.version) >= 2 ? 0 : 600000') && wbTasks.includes('wb-term-state'));
const wbQuick = wbFs.readFileSync(new URL('../src/apps/workbench/lib/quickopen.js', import.meta.url), 'utf8');
check('Ctrl+P：文件索引 + 方向键选择 + @ 符号', wbQuick.includes('await index.ensure()') && wbQuick.includes('ArrowDown') && wbQuick.includes("raw.startsWith('@')"));

/* 输入性能回归：输入期间直接显示 textarea 文本，overlay 同步延到下一帧 */
{
  const fs2 = await import('node:fs');
  const wbSession = fs2.readFileSync(new URL('../src/apps/workbench/lib/session.js', import.meta.url), 'utf8');
  const wbView = fs2.readFileSync(new URL('../src/apps/workbench/lib/view.js', import.meta.url), 'utf8');
  check('perf: workbench typing plain-text mode + status scheduler', wbSession.includes('view.setTyping') && wbSession.includes('scheduleRefreshStatus'));
  check('perf: workbench overlay scroll scheduled and caret line O(n) without split', wbView.includes('scheduleOverlayScroll') && wbView.includes('caretPos(taEl.value, taEl.selectionStart).line - 1'));
}

console.log(fail === 0 ? '\nWORKBENCH 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
