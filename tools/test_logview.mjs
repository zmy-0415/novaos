/* 日志检视器专项测试 —— 纯逻辑（tail / level / time / hex / table / filter）+ VFS 集成
 * 运行: node tools/test_logview.mjs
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
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
const { bytesToDataUrl, dataUrlToBytes } = await import('../src/kernel/vfs/model.js');
await vfs.init();
const { workspace } = await import('../src/system/services/workspace.js');

const T = await import('../src/apps/logview/lib/tail.js');
const L = await import('../src/apps/logview/lib/level.js');
const TM = await import('../src/apps/logview/lib/time.js');
const HX = await import('../src/apps/logview/lib/hex.js');
const TB = await import('../src/apps/logview/lib/table.js');
const FL = await import('../src/apps/logview/lib/filter.js');

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { process.exitCode = 1; fail++; }
}

/* ================= 1. tail 状态机 ================= */
{
  const s = T.createTailState({ maxLines: 10 });
  const r1 = T.applyChunk(s, 'first\nsecond');
  check('tail：完整行立刻产出，半行不产出', r1.added.length === 1 && r1.added[0] === 'first' && s.partial === 'second');
  const r2 = T.applyChunk(s, '-still\nthird\n');
  check('tail：跨 chunk 拼回被截断的一行', r2.added[0] === 'second-still' && r2.added[1] === 'third' && s.partial === '');
  check('tail：consumed 随增量累加', s.consumed === 'first\nsecond-still\nthird\n'.length);
  const c = T.createTailState();
  T.applyChunk(c, 'a\r\nb\r\n');
  check('tail：CRLF 行尾的残留 \\r 被清掉', c.lines.join('|') === 'a|b');
  const bom = T.createTailState();
  T.applyChunk(bom, '﻿首行\n次行\n');
  check('tail：首行 BOM 被剥离', bom.lines[0] === '首行');
  const cap = T.createTailState({ maxLines: 3 });
  T.applyChunk(cap, '1\n2\n3\n4\n5\n');
  check('tail：超出上限只留最新行', cap.lines.join(',') === '3,4,5');
  check('tail：被丢弃行数计入 dropped', cap.dropped === 2 && cap.total === 5);
  const big = T.createTailState({ maxLines: 2 });
  const bigRes = T.applyChunk(big, 'a\nb\nc\nd\n');
  check('tail：单次 chunk 就超上限时同样裁剪', big.lines.join(',') === 'c,d' && big.dropped === 2 && bigRes.added.length === 4);
  const rot = T.createTailState({ maxLines: 5 });
  T.applyChunk(rot, 'aaaaaaaa\n');
  check('tail：长度未变短不算轮转', T.noteSize(rot, 9) === false && rot.rotations === 0);
  check('tail：文件变短判定为轮转并重置', T.noteSize(rot, 3) === true && rot.lines.length === 0 && rot.consumed === 0 && rot.rotations === 1);
  const p = T.createTailState({ maxLines: 5 });
  T.primeTail(p, 'l1\nl2\nl3\nl4\nl5\nl6\nl7\n');
  check('primeTail：取末尾 N 行', p.lines.join(',') === 'l3,l4,l5,l6,l7' && p.partial === '');
  check('primeTail：total 记全部行、dropped 记丢弃数', p.total === 7 && p.dropped === 2);
  const p2 = T.createTailState({ maxLines: 2 });
  T.primeTail(p2, 'x1\nx2\n没写完的行');
  check('primeTail：末尾无换行的部分进 partial 等待续写', p2.lines.join(',') === 'x1,x2' && p2.partial === '没写完的行');
  const add = T.applyChunk(p2, '继续\n');
  check('primeTail 之后续写能接上半行', add.added[0] === '没写完的行继续');
  check('primeTail：consumed 对齐到全文末尾便于切片', p2.consumed === 'x1\nx2\n没写完的行继续\n'.length);
  T.primeTail(p2, '﻿bom 开头\n下一行\n');
  check('primeTail：剥掉文件头 BOM', p2.lines[0] === 'bom 开头');
  const empty = T.createTailState();
  T.primeTail(empty, '');
  check('primeTail：空文件得到空缓冲', empty.lines.length === 0 && empty.total === 0 && empty.partial === '');
  const lo = T.createTailState({ maxLines: 4 });
  T.applyChunk(lo, ['a', 'b', 'c'].join('\n') + '\n');
  check('linesOf：副本取末尾 n 行且不影响状态', T.linesOf(lo, 2).join(',') === 'b,c' && lo.lines.length === 3);
  T.resetTail(lo);
  check('resetTail：清空行/缓冲/偏移但保留轮转计数', lo.lines.length === 0 && lo.consumed === 0 && lo.rotations === 0);
  const mx = T.createTailState({ maxLines: 4 });
  T.applyChunk(mx, ['1', '2', '3', '4', '5'].join('\n') + '\n');
  T.setMaxLines(mx, 2);
  check('setMaxLines：收紧上限立刻裁剪', mx.lines.join(',') === '4,5' && mx.dropped === 3);
  const nl = T.createTailState({ maxLines: 3 });
  T.applyChunk(nl, 'x' + '\n');
  T.applyChunk(nl, '');
  check('applyChunk：空增量不产出也不破坏偏移', T.applyChunk(nl, 'y' + '\n').added.join(',') === 'y');
}

/* ================= 2. 级别判定 ================= */
{
  check('level：[ERROR] 括号写法', L.detectLevel('[ERROR] db down') === 'error');
  check('level：小写括号写法 [error]（nginx 风格）', L.detectLevel('2026/01/02 03:04:05 [error] open() failed') === 'error');
  check('level：level=error 结构化', L.detectLevel('ts=1 level=error msg=x') === 'error');
  check('level：JSON "level":"warn"', L.detectLevel('{"level":"warn","msg":"slow"}') === 'warn');
  check('level：severity: info', L.detectLevel('severity: info hello') === 'info');
  check('level：裸大写 ERROR 开头', L.detectLevel('ERROR failed to start') === 'error');
  check('level：时间戳后跟 WARN（log4j 风格）', L.detectLevel('2026-01-02 03:04:05,123 WARN [main] slow query') === 'warn');
  check('level：DEBUG 与 TRACE', L.detectLevel('DEBUG x') === 'debug' && L.detectLevel('[TRACE] deep') === 'trace');
  check('level：中文「错误」', L.detectLevel('错误：数据库连接失败') === 'error');
  check('level：中文【警告】括号', L.detectLevel('【警告】磁盘将满') === 'warn');
  check('level：正文里的小写 error 不误判', L.detectLevel('user reported an error in the error page copy') === null);
  check('level：无级别行返回 null', L.detectLevel('GET /api/health 200 3ms') === null);
  check('level：线程名 [main] 不被当成级别', L.detectLevel('[main] starting service') === null);
  const counts = L.countLevels(['[ERROR] a', 'level=warn b', 'INFO c', 'DEBUG d', 'plain', 'plain2']);
  check('level：统计覆盖各级别与未识别', counts.error === 1 && counts.warn === 1 && counts.info === 1 && counts.debug === 1 && counts.none === 2);
  check('level：别名表包含 FATAL/WARNING', L.levelOf('FATAL') === 'error' && L.levelOf('WARNING') === 'warn');
  check('level：LEVELS 顺序固定', L.LEVELS.join(',') === 'error,warn,info,debug,trace');
}

/* ================= 3. 时间戳与增量 ================= */
{
  check('time：ISO 带 Z', TM.parseTimestamp('2026-01-02T03:04:05.678Z x') === Date.UTC(2026, 0, 2, 3, 4, 5, 678));
  check('time：ISO 带时区偏移', TM.parseTimestamp('2026-01-02T11:04:05+08:00 x') === Date.UTC(2026, 0, 2, 3, 4, 5));
  check('time：yyyy-MM-dd HH:mm:ss.SSS', TM.parseStamp('2026-01-02 03:04:05.123 INFO x')?.timeOnly === false);
  check('time：log4j 逗号毫秒', TM.parseTimestamp('2026-01-02 03:04:05,123 ERROR x') === TM.parseTimestamp('2026-01-02 03:04:05.123 ERROR x'));
  check('time：HH:mm:ss 标记为 timeOnly', TM.parseStamp('[03:04:05] hello')?.timeOnly === true);
  check('time：方括号包裹日期', TM.parseTimestamp('[2026-01-02 03:04:05.000] ok') === TM.parseTimestamp('2026-01-02 03:04:05.000 ok'));
  check('time：无时间戳返回 null', TM.parseTimestamp('no timestamp here') === null);
  check('time：普通数字不被误认为纪元秒', TM.parseTimestamp('123 users online') === null);
  const a = TM.parseStamp('10:00:00.000 a'), b = TM.parseStamp('10:00:01.250 b');
  check('time：间隔计算（1.25 秒）', TM.gapMs(a, b) === 1250);
  const d1 = TM.parseStamp('23:59:59 x'), d2 = TM.parseStamp('00:00:01 y');
  check('time：跨零点修正', TM.gapMs(d1, d2) === 2000);
  check('time：带日期与纯时间混用不给增量', TM.gapMs(TM.parseStamp('2026-01-02 10:00:00 x'), d2) === null);
  check('time：任一侧缺时间戳 → null', TM.gapMs(null, b) === null);
  check('time：增量格式 12 ms', TM.fmtGap(12) === '12 ms');
  check('time：增量格式 1.24 s', TM.fmtGap(1240) === '1.24 s');
  check('time：增量格式 分秒', TM.fmtGap(65000) === '1m05s');
  check('time：增量格式 空值', TM.fmtGap(null) === '');
}

/* ================= 4. Hex ================= */
{
  const bytes = new Uint8Array([...Array.from({ length: 20 }, (_, i) => i), 0x41, 0x42, 0x0a, 0xff]);
  const one = HX.formatRows(bytes, 0, 2, 16);
  check('hex：首行偏移从 0 开始', one.rows[0].offset === 0 && one.rows[0].offsetText === '00000000');
  check('hex：十六进制两位大写空格分隔', one.rows[0].hex.startsWith('00 01 02 03') && one.rows[0].hex.endsWith('0E 0F'));
  check('hex：ASCII 列不可打印用 .（含换行与 0xff）', one.rows[1].ascii.includes('.') && one.rows[1].ascii.includes('A'));
  check('hex：尾行不足一行标记 truncated', one.rows[0].truncated === false && HX.formatRows(bytes, 1, 1, 16).rows[0].truncated === true);
  check('hex：总行数按 cols 折算', HX.totalRows(bytes.length, 16) === 2 && HX.totalRows(bytes.length, 32) === 1);
  check('hex：32 列切换后单行含 32 个字节', HX.formatRows(bytes, 0, 1, 32).rows[0].hex.split(' ').length === 24);
  const win = HX.formatRows(bytes, 1, 5, 16);
  check('hex：窗口化只渲染请求区间', win.rows.length === 1 && win.rows[0].offset === 16);
  check('hex：越界起始行被钳制（不报错、不多画）', HX.formatRows(bytes, 99, 10, 16).rows.length === 0);
  check('hex：可打印字符映射', HX.asciiChar(0x41) === 'A' && HX.asciiChar(0x00) === '.' && HX.asciiChar(0x7f) === '.');
  check('hex：parseHexInput 支持空格分隔', Array.from(HX.parseHexInput('48 65 6c')).join(',') === '72,101,108');
  check('hex：parseHexInput 支持紧凑写法', Array.from(HX.parseHexInput('48656C')).join(',') === '72,101,108');
  check('hex：parseHexInput 非法字符返回 null', HX.parseHexInput('zz 41') === null);
  const txt = new TextEncoder().encode('Hello hex, hello HEX!');
  const h1 = HX.searchBytes(txt, 'hex');
  check('hex：文本搜索命中（忽略大小写）', h1.hits.length === 2 && h1.hits[0] === 6);
  const h2 = HX.searchBytes(txt, HX.parseHexInput('48 45 58'), { caseSensitive: false });
  check('hex：hex 序列搜索命中（大小写不敏感）', h2.hits.length >= 1);
  const cs = HX.searchBytes(txt, HX.parseHexInput('48 45 58'), { caseSensitive: true });
  check('hex：区分大小写时只命中原始大小写', cs.hits.join(',') === '17');
  check('hex：无命中返回空数组', HX.searchBytes(txt, 'zzzz').hits.length === 0);
  check('hex：搜索窗口越界不报错', HX.searchBytes(txt, 'hex', { start: 999 }).hits.length === 0);
  check('hex：窗口左边界生效', HX.searchBytes(txt, 'hex', { start: 10 }).hits.join(',') === '17');
  check('hex：窗口右边界生效（跨边界的命中不算）', HX.searchBytes(txt, 'hex', { end: 8 }).hits.length === 0);
  check('hex：parseOffset 支持 0x 与十进制', HX.parseOffset('0x10') === 16 && HX.parseOffset('4200') === 4200);
  check('hex：parseOffset 非法输入返回 null', HX.parseOffset('abc') === null && HX.parseOffset('-3') === null);
  check('hex：parseOffset 越界钳到文件大小', HX.parseOffset('999999', 100) === 100);
  check('hex：parseOffset 支持单位简写', HX.parseOffset('1kb') === 1024);
}

/* ================= 5. 表格（CSV / JSON / NDJSON） ================= */
{
  const basic = TB.parseCsv('a,b,c\n1,2,3\n');
  check('csv：基本解析（表头 + 数据行）', basic.headers.join(',') === 'a,b,c' && basic.rows.length === 1 && basic.rows[0][2] === '3');
  check('csv：结果带 kind 标记（UI 状态栏显示 CSV/TSV）', basic.kind === 'csv' && TB.parseCsv('a\tb', { kind: 'tsv' }).kind === 'tsv' && TB.parseTable('a\tb', { name: 'x.tsv' }).kind === 'tsv');
  const quoted = TB.parseCsv('name,note\n"x,y","say ""hi"""\n');
  check('csv：引号内逗号不分列', quoted.rows[0][0] === 'x,y');
  check('csv：转义引号还原为单个引号', quoted.rows[0][1] === 'say "hi"');
  const multiline = TB.parseCsv('a,b\n"line1\nline2",2\n');
  check('csv：字段内换行被保留', multiline.rows.length === 1 && multiline.rows[0][0] === 'line1\nline2');
  const bom = TB.parseCsv('﻿a,b\n1,2\n');
  check('csv：BOM 被剥离', bom.headers[0] === 'a');
  check('csv：分隔符猜测（分号）', TB.guessDelimiter('a;b;c\n1;2;3\n') === ';');
  check('csv：分隔符猜测（Tab）', TB.guessDelimiter('a\tb\n1\t2\n') === '\t');
  check('csv：引号内的逗号不参与分隔符猜测', TB.guessDelimiter('a,b\n"x;y",2\n') === ',');
  const ragged = TB.parseCsv('a,b,c\n1,2\n1,2,3,4\n');
  check('csv：行列不齐 → 表头补齐、行补空/截断', ragged.headers.length === 4
    && ragged.ragged === 1 && ragged.rows[0].join(',') === '1,2,,' && ragged.rows[1].join(',') === '1,2,3,4');
  check('csv：不齐时给出可读提示', ragged.warnings.some(w => /不一致/.test(w)));
  const emptyFile = TB.parseCsv('   ');
  check('csv：空文件不报错', emptyFile.headers.length === 0 && emptyFile.rows.length === 0 && emptyFile.warnings.length === 1);
  const onlyHead = TB.parseCsv('a,b\n');
  check('csv：纯表头 → 有列无行', onlyHead.headers.length === 2 && onlyHead.rows.length === 0);
  const unclosed = TB.parseCsv('a,b\n"oops,1\n');
  check('csv：引号未闭合仍能出结果并提示', unclosed.rows.length === 1 && unclosed.warnings.some(w => /未闭合/.test(w)));
  check('csv：末尾换行不产生多余空行', TB.parseCsv('a\n1\n2\n').rows.length === 2);

  const flat = TB.flattenJson ? null : true;
  void flat;
  const jsonRows = TB.parseJson('[{"a":{"b":{"c":1}},"d":[1,2]}]');
  check('json：嵌套对象按点路径展平', jsonRows.headers.includes('a.b.c') && jsonRows.rows[0][jsonRows.headers.indexOf('a.b.c')] === '1');
  check('json：数组值转 JSON 字符串显示', jsonRows.rows[0][jsonRows.headers.indexOf('d')] === '[1,2]');
  const mixed = TB.parseJson('[{"a":1},{"a":"x","b":true},{"c":null}]');
  check('json：混合类型不报错且列取并集', mixed.headers.join(',') === 'a,b,c' && mixed.rows.length === 3 && mixed.rows[2][2] === '');
  const scalars = TB.parseJson('["甲","乙"]');
  check('json：纯量数组得到单列表', scalars.rows.length === 2 && scalars.rows[1][scalars.headers.indexOf('值')] === '乙');
  const obj = TB.parseJson('{"name":"nova","nested":{"k":"v"}}');
  check('json：顶层对象 → 字段/值两列', obj.headers.join(',') === '字段,值' && obj.rows.some(r => r[0] === 'nested.k' && r[1] === 'v'));
  const bad = TB.parseJson('{oops}');
  check('json：坏 JSON 返回错误信息而不是抛出', !!bad.error && bad.rows.length === 0);
  const nd = TB.parseNdjson('{"i":1}\n\n{"i":2,"s":"x"}\n坏行\n');
  check('ndjson：逐行解析并跳过损坏行', nd.rows.length === 2 && nd.headers.includes('s') && nd.warnings.some(w => /第 4 行/.test(w)));

  const nums = [['1'], ['2'], ['10'], ['9']];
  const order = TB.sortRows(nums, 0, 1);
  check('sort：数字感知（1<2<9<10 而非字典序）', order.join(',') === '0,1,3,2');
  check('sort：降序反向', TB.sortRows(nums, 0, -1).join(',') === '2,3,1,0');
  check('sort：空值排最后', TB.sortRows([[''], ['b'], ['a']], 0, 1).join(',') === '2,1,0');
  const dates = TB.sortRows([['2026-01-02'], ['2025-12-31'], ['2026-03-01']], 0, 1);
  check('sort：日期列按时间排', dates.join(',') === '1,0,2');
  const stats = TB.columnStats([['1'], ['2'], ['x'], ['3'], ['']], 0);
  check('stats：数值列 count/min/max/sum/唯一值', stats.count === 4 && stats.min === 1 && stats.max === 3 && stats.sum === 6 && stats.unique === 4 && stats.numeric === 3);
  const stats2 = TB.columnStats([['a'], ['b'], ['a']], 0);
  check('stats：非数值列不报错', stats2.numeric === 0 && stats2.min === null && stats2.unique === 2);
  check('stats：千分位数字可识别', TB.columnStats([['1,234']], 0).sum === 1234);

  const rows = [['a,b'], ['say "hi"'], ['多行\n第二行'], ['普通']];
  const csvOut = TB.toCsv(rows, ['列1']);
  const back = TB.parseCsv(csvOut);
  check('csv 导出：转义后可往返解析', back.rows.length === 4 && back.rows[0][0] === 'a,b' && back.rows[1][0] === 'say "hi"' && back.rows[2][0] === '多行\n第二行');
  check('csv 导出：表头参与转义', TB.toCsv([], ['a,b']).split('\n')[0] === '"a,b"');
  const js = TB.toJson(['a', 'b'], [['1', '2']]);
  check('json 导出：键取表头', JSON.parse(js)[0].a === '1' && JSON.parse(js)[0].b === '2');

  const tbl = TB.parseTable('a;b\n1;2\n', { name: 'x.csv' });
  check('parseTable：按内容/扩展名选择解析', tbl.headers[0] === 'a' && tbl.rows[0][1] === '2');
  check('parseTable：.json 走 JSON 分支', TB.parseTable('{"a":1}', { name: 'x.json' }).headers.join(',') === '字段,值');
  check('parseTable：.ndjson 走 NDJSON 分支', TB.parseTable('{"a":1}\n{"a":2}\n', { name: 'x.ndjson' }).rows.length === 2);
  check('parseTable：.tsv 用 Tab 分隔', TB.parseTable('a\tb\n1\t2\n', { name: 'x.tsv' }).rows[0][1] === '2');
}

/* ================= 6. 过滤与高亮 ================= */
{
  const q = FL.parseQuery('timeout -cache');
  check('filter：包含 + 排除条件', q.terms.length === 1 && q.negates.length === 1 && q.negates[0].text === 'cache');
  check('filter：AND 命中', FL.matchLine(q, 'timeout on request') === true);
  check('filter：命中排除词则过滤掉', FL.matchLine(q, 'timeout cache miss') === false);
  const re = FL.parseQuery('^\\[ERROR\\]|panic', { regex: true });
  check('filter：正则模式生效', FL.matchLine(re, '[ERROR] boom') && FL.matchLine(re, 'kernel panic'));
  check('filter：正则不匹配时过滤掉', FL.matchLine(re, 'INFO ok') === false);
  const badRe = FL.parseQuery('(', { regex: true });
  check('filter：非法正则不抛异常并给出提示', badRe.valid === false && /无效/.test(badRe.error));
  const lines = ['alpha', 'beta error', 'gamma'];
  const res = FL.filterLines(lines, FL.parseQuery('error'));
  check('filter：只作用在传入的行数组上', res.hits.length === 1 && res.hits[0].n === 2);
  const hl = FL.highlightHtml('a<b error>', FL.parseQuery('error'));
  check('filter：高亮写入 <mark> 且转义 HTML', hl.includes('<mark class="lv-hit">error</mark>') && hl.includes('&lt;b') && hl.includes('&gt;'));
  check('filter：无命中时只做转义', FL.highlightHtml('x & y', FL.parseQuery('zzz')) === 'x &amp; y');
  const hist = FL.pushHistory(['a', 'b'], 'a', 3);
  check('filter：历史去重置顶且封顶', hist.join(',') === 'a,b');
  check('filter：正则空匹配不死循环', FL.matchRanges('abc', FL.parseQuery('(?:)', { regex: true })).length === 0);
}

/* ================= 7. VFS 集成：读取 / 增量 / 导出落盘 ================= */
const DIR = '/home/User/日志检视';
const LOG = `${DIR}/app.log`;
const CSV = `${DIR}/数据.csv`;
const JSONP = `${DIR}/接口.json`;

await vfs.ensureDir(DIR);
const logSeed = Array.from({ length: 1200 }, (_, i) => (i % 97 === 0 ? `[ERROR] 第 ${i} 次调用失败` : `[INFO] 心跳 ${i} ${'x'.repeat(80)}`)).join('\n') + '\n';
await vfs.write(LOG, logSeed);
await vfs.write(CSV, '名称;耗时ms;状态\r\n"接口 A;副本";12;ok\r\n接口 B;3;fail\r\n');
await vfs.write(JSONP, JSON.stringify([{ id: 1, meta: { tag: 'a' } }, { id: 2, meta: { tag: 'b', n: 3 } }]));

{
  const node = await vfs.statAsync(LOG);
  check('集成：statAsync 报告文本大小（长度预检依据）', node && node.size === logSeed.length);
  const text = await vfs.read(LOG);
  const state = T.createTailState({ maxLines: 500 });
  T.primeTail(state, text, 500);
  check('集成：初次加载只取末尾 500 行', state.lines.length === 500 && state.lines[0] === text.split('\n')[700]);
  check('集成：末行时间/级别可判定', L.detectLevel(state.lines[0]) === 'info');
  const statsBefore = L.countLevels(state.lines);
  check('集成：缓冲内级别统计非空', statsBefore.info > 0);

  /* 追加 → 增量出现（含半行续写） */
  await vfs.append(LOG, 'appended-1\nappended-2-part');
  let next = await vfs.read(LOG);
  check('集成：追加后长度变大（非轮转）', T.noteSize(state, next.length) === false);
  let r = T.applyChunk(state, next.slice(state.consumed));
  check('集成：增量出现新行', r.added[0] === 'appended-1' && r.added.includes('appended-2-part') === false);
  await vfs.append(LOG, '-继续\n');
  next = await vfs.read(LOG);
  r = T.applyChunk(state, next.slice(state.consumed));
  check('集成：半行续写后拼成完整行', r.added.join(',') === 'appended-2-part-继续');
  check('集成：缓冲保留上限不变', state.lines.length === 500 && state.consumed === next.length);

  /* 轮转 */
  await vfs.write(LOG, 'fresh after rotate\n');
  next = await vfs.read(LOG);
  check('集成：文件截断被判定为轮转', T.noteSize(state, next.length) === true && state.rotations === 1);
  T.primeTail(state, next, 500);
  check('集成：轮转后缓冲重置为新内容', state.lines.join(',') === 'fresh after rotate');

  /* 导出过滤结果落盘 */
  const q = FL.parseQuery('[ERROR]', { regex: true });
  const filtered = FL.filterLines(state.lines, q).hits.map(h => h.text);
  const target = `${DIR}/app-filtered.log`;
  await vfs.write(target, `${filtered.join('\n')}\n`, { mime: 'text/plain' });
  check('集成：导出文件真实存在', await vfs.exists(target));
  check('集成：导出内容与视图一致', (await vfs.read(target)) === `${filtered.join('\n')}\n`);
  await vfs.flush();
  check('集成：导出已持久化到 IndexedDB', [...idbData.nodes.values()].some(n => n.name === 'app-filtered.log'));

  /* 表格：读盘 → 解析 → 导出 CSV */
  const csvText = await vfs.read(CSV);
  const model = TB.parseTable(csvText, { name: CSV, delimiter: TB.guessDelimiter(csvText) });
  check('集成：CSV 分号列正确解析', model.headers.join('|') === '名称|耗时ms|状态' && model.rows.length === 2);
  check('集成：引号内的分号不被当分隔符', model.rows[0][0] === '接口 A;副本');
  const viewIdx = TB.filterRows(model.rows, { columns: { 1: '>10' } });
  check('集成：列过滤支持数值比较', viewIdx.length === 1 && model.rows[viewIdx[0]][0] === '接口 A;副本');
  const csvOut = TB.toCsv(viewIdx.map(i => model.rows[i]), model.headers);
  const csvTarget = `${DIR}/数据-export.csv`;
  await vfs.write(csvTarget, `${csvOut}\n`, { mime: 'text/csv' });
  const reread = TB.parseCsv(await vfs.read(csvTarget), { delimiter: ',' });
  check('集成：CSV 导出可被重新读回', reread.rows.length === 1 && reread.rows[0][0] === '接口 A;副本');

  /* JSON：读盘 → 展平 */
  const jmodel = TB.parseTable(await vfs.read(JSONP), { name: JSONP });
  check('集成：JSON 数组展平为表', jmodel.headers.includes('meta.tag') && jmodel.rows.length === 2 && jmodel.rows[1][jmodel.headers.indexOf('meta.n')] === '3');
  const jsonOut = `${DIR}/接口-export.json`;
  await vfs.write(jsonOut, `${TB.toJson(jmodel.headers, jmodel.rows)}\n`, { mime: 'application/json' });
  check('集成：JSON 导出落盘且可解析', JSON.parse(await vfs.read(jsonOut))[0]['meta.tag'] === 'a');

  /* 二进制：data URL → 字节（Hex 页数据源） */
  const bin = bytesToDataUrl(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]));
  await vfs.write(`${DIR}/图标.bin`, bin, { mime: 'application/octet-stream' });
  const raw = await vfs.read(`${DIR}/图标.bin`);
  check('集成：二进制读回 data URL 并可转字节', dataUrlToBytes(raw).join(',') === '255,216,255,224');

  await workspace.touch(LOG);
  check('集成：最近文件登记（下拉数据源）', (await workspace.recent()).some(r => r.path === LOG));
}

console.log(fail === 0 ? '\nLOGVIEW TESTS PASS' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
