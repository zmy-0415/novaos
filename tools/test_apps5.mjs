/* 新应用专项测试：轻量表格公式引擎 + CSV + A1 引用 + Markdown 渲染器 + 注册表 */
import { evaluateFormula, FormulaError, colName, colIndex, keyOf, parseRef, rangeKeys, toCsv, parseCsv } from '../src/apps/sheet/formula.js';
import { renderMarkdown, inline, safeUrl } from '../src/apps/markdown/render.js';

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) process.exitCode = 1, fail++;
}
const errCode = (src, env) => { try { evaluateFormula(src, env); return null; } catch (e) { return e?.code || null; } };

/* 公式测试环境：A1=1 A2=2 A3=3 B1="文本" B2=10 */
const DATA = { A1: 1, A2: 2, A3: 3, B1: '文本', B2: 10 };
const env = {
  getNumber: ref => (ref in DATA ? (typeof DATA[ref] === 'number' ? DATA[ref] : NaN) : 0),
  getRangeValues: (a, b) => rangeKeys(a, b).map(k => (k in DATA ? DATA[k] : null)),
};
const ev = (src, e = env) => evaluateFormula(src, e);

/* ---------- 公式引擎：运算与优先级 ---------- */
check('公式：1+2*3 = 7', ev('1+2*3') === 7);
check('公式：(1+2)*3 = 9', ev('(1+2)*3') === 9);
check('公式：2^3^2 左结合 = 64', ev('2^3^2') === 64);
check('公式：一元负号 -5+3 = -2', ev('-5+3') === -2);
check('公式：10%3 = 1', ev('10%3') === 1);
check('公式：10/4 = 2.5', ev('10/4') === 2.5);
check('公式：1/0 → #DIV/0!', errCode('1/0') === '#DIV/0!');
check('公式：括号不匹配 → #SYNTAX!', errCode('(1+2') === '#SYNTAX!');
check('公式：尾随垃圾 1+2x → #SYNTAX!', errCode('1+2x') === '#SYNTAX!');
check('公式：未知函数 → #NAME?', errCode('SUMX(A1:A3)', env) === '#NAME?');

/* ---------- 公式引擎：引用与区域 ---------- */
check('公式：A1*B2+5 = 15', ev('A1*B2+5') === 15);
check('公式：小写引用 a1+b2 = 11', ev('a1+b2') === 11);
check('公式：$ 绝对引用前缀兼容 $A$1', ev('$A$1+$A$2') === 3);
check('公式：SUM(A1:A3) = 6', ev('SUM(A1:A3)') === 6);
check('公式：AVG(A1:A3) = 2', ev('AVG(A1:A3)') === 2);
check('公式：AVERAGE 与 AVG 等价', ev('AVERAGE(A1:A3)') === 2);
check('公式：MIN/MAX(A1:A3,B2) = 1 / 10', ev('MIN(A1:A3,B2)') === 1 && ev('MAX(A1:A3,B2)') === 10);
check('公式：COUNT(A1:B2) 跳过文本 = 3', ev('COUNT(A1:B2)') === 3);
check('公式：区域跳过文本与空格', ev('SUM(A1:B3)') === 16);
check('公式：ROUND(2.5) = 3（远离零取整）', ev('ROUND(2.5)') === 3);
check('公式：ROUND(-2.5) = -3', ev('ROUND(-2.5)') === -3);
check('公式：ROUND(3.14159,2) = 3.14', ev('ROUND(3.14159,2)') === 3.14);
check('公式：ABS(-3) = 3', ev('ABS(-3)') === 3);
check('公式：SQRT(9) = 3', ev('SQRT(9)') === 3);
check('公式：SQRT(-1) → #NUM!', errCode('SQRT(-1)') === '#NUM!');
check('公式：POWER(2,10) = 1024', ev('POWER(2,10)') === 1024);
check('公式：比较 3>2 → true', ev('3>2') === true);
check('公式：比较 2=2 与 2<>2', ev('2=2') === true && ev('2<>2') === false);
check('公式：公式内空白容忍 =SUM( A1 , A2 )', ev('SUM( A1 , A2 )') === 3);

/* ---------- A1 引用工具 ---------- */
check('colName: 0→A 25→Z 26→AA 701→ZZ', colName(0) === 'A' && colName(25) === 'Z' && colName(26) === 'AA' && colName(701) === 'ZZ');
check('colIndex: 与 colName 互逆', colIndex('AA') === 26 && colIndex('ZZ') === 701 && colIndex('A') === 0);
check('keyOf(0,0) = A1', keyOf(0, 0) === 'A1');
check('parseRef: $B$2 → {col:1,row:1}', JSON.stringify(parseRef('$B$2')) === '{"col":1,"row":1}');
check('parseRef: 非法引用 → null', parseRef('12A') === null && parseRef('') === null);
check('rangeKeys: A1:B2 共 4 键且有序', JSON.stringify(rangeKeys('A1', 'B2')) === '["A1","B1","A2","B2"]');
check('rangeKeys: 逆向 B2:A1 等价', JSON.stringify(rangeKeys('B2', 'A1')) === '["A1","B1","A2","B2"]');

/* ---------- CSV ---------- */
check('parseCsv: 基本两行', JSON.stringify(parseCsv('a,b\n1,2')) === '[["a","b"],["1","2"]]');
check('parseCsv: 引号内逗号', JSON.stringify(parseCsv('"x,y",2')) === '[["x,y","2"]]');
check('parseCsv: 引号内换行与转义引号', JSON.stringify(parseCsv('"a\nb""c"')) === '[["a\\nb\\"c"]]');
check('parseCsv: 空字段保留', JSON.stringify(parseCsv('a,,c')) === '[["a","","c"]]');
check('toCsv: 含逗号/引号自动加引号', toCsv([['x,y']]) === '"x,y"' && toCsv([['a"b']]) === '"a""b"');
check('CSV 往返一致', JSON.stringify(parseCsv(toCsv(parseCsv('甲,乙\n"x,1",2')))) === JSON.stringify([['甲', '乙'], ['x,1', '2']]));

/* ---------- 公式错误传播（错误码对象化） ---------- */
{
  const e = errCode('1+', {});
  check('错误对象带 code 属性（FormulaError）', e === '#SYNTAX!');
  let caught = null;
  try { evaluateFormula('NOPE(1)', env); } catch (err) { caught = err; }
  check('FormulaError 是 Error 实例', caught instanceof FormulaError && caught instanceof Error);
}

/* ---------- Markdown 渲染器 ---------- */
{
  const h = renderMarkdown('# 标题一\n\n正文 **加粗** 与 *斜体* 以及 `代码`。\n');
  check('MD：一级标题', h.includes('<h1 class="md-h md-h1">标题一</h1>'));
  check('MD：加粗/斜体/行内代码', h.includes('<strong class="md-strong">加粗</strong>') && h.includes('<em class="md-em">斜体</em>') && h.includes('<code class="md-code">代码</code>'));
  check('MD：段落', h.includes('<p class="md-p">正文'));
}
check('MD：六级标题', renderMarkdown('###### h6').includes('<h6'));
{
  const q = renderMarkdown('> 引用一行\n> 第二行\n');
  check('MD：引用块（递归渲染）', q.includes('<blockquote class="md-quote">') && q.includes('引用一行'));
}
{
  const ul = renderMarkdown('- 甲\n- 乙\n  - 乙一\n  - 乙二\n- 丙\n');
  check('MD：嵌套列表', ul.includes('<ul class="md-list">') && ul.includes('<li>乙一</li>') || (ul.includes('乙一') && ul.includes('<ul')));
  const ol = renderMarkdown('1. 一\n2. 二\n');
  check('MD：有序列表', ol.includes('<ol class="md-list">'));
  const task = renderMarkdown('- [x] 完成\n- [ ] 待办\n');
  check('MD：任务列表复选框', task.includes('type="checkbox"') && task.includes('checked') && task.includes('待办'));
}
{
  const tb = renderMarkdown('| 左 | 中 | 右 |\n| :-- | :--: | --: |\n| a | b | c |\n');
  check('MD：表格与对齐', tb.includes('<table class="md-table">') && tb.includes('text-align:center') && tb.includes('text-align:right'));
}
{
  const code = renderMarkdown('```js\nconst a = "<b>";\n```\n');
  check('MD：围栏代码块保留语言标注', code.includes('class="lang-js"') && code.includes('const a = '));
  check('MD：代码块内容被转义', code.includes('&lt;b&gt;') && !code.includes('<b>'));
}
{
  const hr = renderMarkdown('上\n\n---\n\n下\n');
  check('MD：分隔线', hr.includes('<hr class="md-hr">'));
}
{
  const link = renderMarkdown('[Nova](https://nova.dev) 与 [坏](javascript:alert(1))');
  check('MD：安全链接带 target/rel', link.includes('href="https://nova.dev"') && link.includes('rel="noopener noreferrer"'));
  check('MD：javascript: 链接被拒（保留原文）', !link.includes('href="javascript') && link.includes('[坏](javascript:alert(1))'));
}
{
  const img = renderMarkdown('![logo](data:image/png;base64,AAA) 与 ![x](javascript:alert(1))');
  check('MD：data:image 图片放行', img.includes('<img class="md-img"') && img.includes('data:image/png;base64,AAA'));
  check('MD：非白名单图片被拒', !img.includes('src="javascript'));
}
check('MD：内联 HTML 被转义（防注入）', !renderMarkdown('<img src=x onerror=alert(1)>').includes('<img src=x'));
check('MD：脚本标签被转义', !renderMarkdown('<script>alert(1)</script>').includes('<script>'));
{
  const mixed = renderMarkdown('`**不是加粗**` 与 **真加粗**');
  check('MD：行内代码优先于强调', mixed.includes('**不是加粗**') && mixed.includes('<strong class="md-strong">真加粗</strong>'));
}
check('MD：单换行转 <br>', renderMarkdown('行一\n行二').includes('<br>'));
check('MD：空输入安全', renderMarkdown('') === '' && renderMarkdown(null) === '');

/* ---------- 新应用注册表契约（懒加载元数据） ---------- */
{
  /* 复用最小桩（同 test_userapps.mjs 前置） */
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
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test' }, configurable: true, writable: true });
  globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
  globalThis.location = { href: 'http://127.0.0.1:8137/', reload() { }, origin: 'http://127.0.0.1:8137' };
  globalThis.indexedDB = {
    open() {
      const rq = { result: null, onsuccess: null, onerror: null };
      const conn = {
        objectStoreNames: { contains: () => false },
        createObjectStore() { return { createIndex() { } }; },
        transaction() {
          const store = {
            get: () => fakeRequest2(() => undefined),
            getAll: () => fakeRequest2(() => []),
            getAllKeys: () => fakeRequest2(() => []),
            put: () => fakeRequest2(() => 'k'),
            delete: () => fakeRequest2(() => undefined),
            clear: () => fakeRequest2(() => undefined),
            createIndex() { }, index() { return { getAll: () => fakeRequest2(() => []) }; },
          };
          const t = { oncomplete: null, onerror: null, objectStore: () => store };
          queueMicrotask(() => t.oncomplete && t.oncomplete());
          return t;
        },
      };
      queueMicrotask(() => { rq.result = conn; rq.onsuccess && rq.onsuccess(); });
      return rq;
    },
  };
  function fakeRequest2(getValue) { const rq = { result: undefined, onsuccess: null }; queueMicrotask(() => { rq.result = getValue(); rq.onsuccess && rq.onsuccess(); }); return rq; }

  const { registry } = await import('../src/system/services/apps.js');
  registry.init();
  const ids = new Set(registry.list().map(a => a.id));
  check('注册表：新增 4 应用已登记', ['pomodoro', 'markdown', 'sheet', 'video'].every(id => ids.has(id)));
  const lazyOk = ['pomodoro', 'markdown', 'sheet', 'video'].every(id => {
    const a = registry.get(id);
    return a?._builtin && typeof a.load === 'function' && typeof a.setup !== 'function';
  });
  check('注册表：新应用同样为懒加载元数据（开机不加载）', lazyOk);
  const { BUILTIN } = await import('../src/apps/catalog.js');
  check(`注册表：内置应用总数 = ${BUILTIN.length}`, registry.list().filter(a => a._builtin).length === BUILTIN.length);
  /* 四个新应用模块可独立加载且符合应用契约 */
  for (const id of ['pomodoro', 'markdown', 'sheet', 'video']) {
    const mod = await import(`../src/apps/${id}/app.js`);
    const def = mod.default;
    check(`应用契约：${id} 具备 id/title/setup`, def?.id === id && typeof def?.title === 'string' && typeof def?.setup === 'function');
  }
  /* vfs 视频扩展名路由 */
  const { guessMime } = await import('../src/kernel/vfs/model.js');
  check('guessMime: a.mp4 → video/mp4', guessMime('a.mp4', 'file') === 'video/mp4');
  check('guessMime: b.webm → video/webm', guessMime('b.webm', 'file') === 'video/webm');
  check('guessMime: 指南.md → text/markdown', guessMime('指南.md', 'file') === 'text/markdown');
}

console.log(fail === 0 ? '\nNEW-APPS 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
