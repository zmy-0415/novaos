/* 日志检视器拆分后的纯函数测试 —— loader / query / logrender / hexrender / tablerender
 *
 * 这些模块零依赖、不碰 DOM，因此不需要浏览器桩，直接 import 断言即可。
 * 覆盖点：加载管线的注入行为（开文件/增量/轮转/二进制/上限）、过滤状态机、
 * 以及三个页签的 HTML/文案换算（保证拆分"行为不变"）。
 * 运行: node tools/test_logview_lib.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const LD = await import('../src/apps/logview/lib/loader.js');
const Q = await import('../src/apps/logview/lib/query.js');
const LR = await import('../src/apps/logview/lib/logrender.js');
const HR = await import('../src/apps/logview/lib/hexrender.js');
const TR = await import('../src/apps/logview/lib/tablerender.js');
const C = await import('../src/apps/logview/lib/consts.js');
const FL = await import('../src/apps/logview/lib/filter.js');
const HX = await import('../src/apps/logview/lib/hex.js');

let fail = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${!cond && detail ? `  (${detail})` : ''}`);
  if (!cond) { process.exitCode = 1; fail++; }
}

/* ================= 1. loader：行对象与纯换算 ================= */
{
  check('loader：路径归一折叠重复斜杠', LD.normalizePath('//logs//app.log') === '/logs/app.log', LD.normalizePath('//logs//app.log'));
  check('loader：路径归一保留末尾斜杠', LD.normalizePath('logs/dir/') === '/logs/dir/');

  const r1 = LD.makeRow('2026-01-02T03:04:05.000Z ERROR boom', null);
  check('loader：行对象带级别与时间戳', r1.level === 'error' && r1.stamp && r1.stamp.ms === Date.UTC(2026, 0, 2, 3, 4, 5));
  check('loader：首行没有上一行 → gap 为 null', r1.gap === null);
  const r2 = LD.makeRow('2026-01-02T03:04:06.500Z INFO ok', r1.stamp);
  check('loader：相邻两行的增量按毫秒算', r2.gap === 1500 && r2.level === 'info');

  const rows = [];
  const appended = LD.appendRows(rows, ['a', 'b', 'c'], 2);
  check('loader：appendRows 按上限裁剪最旧行', rows.map(r => r.text).join(',') === 'b,c' && appended.added === 3 && appended.shifted === 1);

  const rebuilt = [];
  const firstNo = LD.rebuildRows(rebuilt, { lines: ['x', 'y'], maxLines: 5, total: 7 });
  check('loader：rebuildRows 重建行并算首行行号', rebuilt.map(r => r.text).join(',') === 'x,y' && firstNo === 6);

  check('loader：状态栏文案（完整）',
    LD.loadedSummary({ fmt: n => `${n}B`, size: 100, total: 5, buffered: 5, dropped: 0, maxLines: 2, reason: '' }) === '100B · 共 5 行 · 缓冲 5 行');
  check('loader：状态栏文案（丢弃 + 原因）',
    LD.loadedSummary({ fmt: n => `${n}B`, size: 100, total: 5, buffered: 3, dropped: 2, maxLines: 3, reason: '已重读' })
    === '100B · 共 5 行 · 缓冲 3 行（只留末尾 3） · 已重读');
}

/* ================= 2. loader：注入驱动的加载/跟随/轮转 ================= */
{
  const store = { text: 'l1\nl2\nl3\n', type: 'file' };
  const calls = { status: [], appended: [], rotated: [], notify: [], reads: 0 };
  const loader = LD.createLoader({
    readBody: async () => { calls.reads++; return { text: store.text, bytes: null, size: store.text.length, binary: false }; },
    stat: async () => ({ type: store.type, size: store.text.length }),
    isHostPath: () => false,
    resolveAdapter: async () => null,
    notify: { push: n => calls.notify.push(n) },
    fmt: n => `${n}B`,
    maxLines: 10,
    status: (t, c) => calls.status.push([t, c]),
    appended: n => calls.appended.push(n),
    rotated: r => calls.rotated.push(r),
  });

  const res = await loader.open('/logs//app.log', { reason: '已重读' });
  check('loader.open：返回归一后的路径与规模', res && res.clean === '/logs/app.log' && res.binary === false && res.size === 9);
  check('loader.open：缓冲写入 state（行对象已带级别）', loader.state.rows.map(r => r.text).join(',') === 'l1,l2,l3' && loader.state.firstNo === 1);
  check('loader.open：状态栏给出总行数/缓冲/原因', calls.status.at(-1)[0] === '9B · 共 3 行 · 缓冲 3 行 · 已重读');

  /* 长度预检：stat 尺寸不变时不再读正文 */
  const readsBefore = calls.reads;
  await loader.poll();
  check('loader.poll：无变化不读正文', calls.reads === readsBefore);

  /* 追加 → 只读一次，增量进缓冲并回调 */
  store.text += 'l4\n';
  await loader.poll();
  check('loader.poll：增量追加到缓冲', loader.state.rows.map(r => r.text).join(',') === 'l1,l2,l3,l4');
  check('loader.poll：回调新增行数', calls.appended.join(',') === '1');
  check('loader.poll：跟随状态栏提示轮询中', calls.status.at(-1)[0] === '12B · 4 行 · 跟随中');

  /* 轮转：变短 → 重置 + 通知 + 重绘回调 */
  store.text = 'fresh\n';
  await loader.poll();
  check('loader.poll：轮转后缓冲重置', loader.state.rows.map(r => r.text).join(',') === 'fresh' && loader.state.tail.rotations === 1);
  check('loader.poll：轮转回调带上次数与新大小', calls.rotated.length === 1 && calls.rotated[0].rotations === 1 && calls.rotated[0].size === 6);
  check('loader.poll：轮转状态栏 + 系统通知', calls.status.at(-1)[0] === '文件已轮转（第 1 次）· 6B'
    && calls.notify.some(n => n.title === '文件已轮转'));

  loader.destroy();
  check('loader.destroy：标记销毁并回收跟随定时器', loader.state.destroyed === true && loader.state.timer === null);
}

/* ================= 3. loader：错误/二进制/行数上限/文件消失 ================= */
{
  const make = (body, node) => LD.createLoader({
    readBody: async () => body,
    stat: async () => node,
    isHostPath: () => false,
    resolveAdapter: async () => null,
    fmt: n => `${n}B`,
    maxLines: 10,
    status: (t, c) => make.last = [t, c],
  });

  const l1 = make({ text: '', bytes: null, size: 0, binary: false }, null);
  check('loader.open：stat 返回空 → 文件不存在', (await l1.open('/a.log')) === null && /文件不存在/.test(make.last[0]));
  const l2 = make({ text: '', bytes: null, size: 0, binary: false }, { type: 'dir' });
  check('loader.open：目录给出可读提示', (await l2.open('/d')) === null && make.last[0] === '这是目录，请选一个文件');

  const bin = make({ text: '', bytes: new Uint8Array([1, 2, 3, 4]), size: 4, binary: true }, { type: 'file', size: 4 });
  const bres = await bin.open('/b.bin');
  check('loader.open：二进制走 Hex 提示且不进行缓冲', bres.binary === true && bin.state.rows.length === 0 && make.last[0] === '二进制 · 4B · 请用 Hex 页签');

  const l3 = make({ text: 'a\nb\nc\nd\n', bytes: null, size: 8, binary: false }, { type: 'file', size: 8 });
  await l3.open('/t.log');
  check('loader.setMaxLines：收紧上限并用全文重建', l3.setMaxLines(2) === true
    && l3.state.rows.map(r => r.text).join(',') === 'c,d' && l3.state.firstNo === 3);
  const l4 = make({ text: 'x\n', bytes: null, size: 2, binary: false }, { type: 'file', size: 2 });
  await l4.open('/x.log');
  l4.state.text = '';
  check('loader.setMaxLines：无全文时返回 false（调用方回退重读）', l4.setMaxLines(2) === false);
  loaderStop(l4);

  /* 文件被删除：走状态栏 err，不抛异常 */
  let alive = true;
  const goneCalls = [];
  const l5 = LD.createLoader({
    readBody: async () => ({ text: 'x\n', bytes: null, size: 2, binary: false }),
    stat: async () => (alive ? { type: 'file', size: 2 } : null),
    isHostPath: () => false,
    resolveAdapter: async () => null,
    fmt: n => `${n}B`,
    maxLines: 10,
    status: (t, c) => goneCalls.push([t, c]),
  });
  await l5.open('/g.log');
  alive = false;
  await l5.poll();
  check('loader.poll：文件消失时给出错误状态', goneCalls.at(-1)[0] === '文件已被删除' && goneCalls.at(-1)[1] === 'err');
  loaderStop(l5);

  /* located 必须在读正文之前触发（标题/最近文件不被读失败吞掉） */
  const order = [];
  const l6 = LD.createLoader({
    readBody: async () => { order.push('read'); return { text: 'x\n', bytes: null, size: 2, binary: false }; },
    stat: async () => ({ type: 'file', size: 2 }),
    isHostPath: () => false,
    resolveAdapter: async () => null,
    fmt: n => `${n}B`,
    maxLines: 5,
    located: () => order.push('located'),
    status: () => order.push('status'),
  });
  await l6.open('/o.log');
  check('loader.open：located 先于读取正文', order.slice(0, 3).join(',') === 'located,status,read');
  loaderStop(l6);
}

/* ================= 4. query：过滤状态机 ================= */
{
  const hit = Q.compileQuery('error -cache', false);
  check('query：包含 + 排除条件', hit.terms.length === 1 && hit.negates.length === 1);
  const rows = [
    { text: 'error cache miss', level: 'error' },
    { text: 'error boom', level: 'error' },
    { text: 'error low', level: 'warn' },
    { text: 'plain', level: null },
  ];
  check('query：级别过滤优先于文本条件', Q.passRow(rows[2], hit, new Set(['error'])) === false);
  check('query：级别为空时不限制', Q.passRow(rows[2], hit, new Set()) === true);
  check('query：排除词生效', Q.passRow(rows[0], hit, new Set()) === false);

  const sel = Q.selectRows(rows, 100, hit, new Set(['error']));
  check('query：视图带原始行号且只含命中', sel.length === 1 && sel[0].no === 101 && sel[0].row.text === 'error boom');
  check('query：视图转纯文本', Q.linesOf(sel).join('|') === 'error boom');
  check('query：capRows 保留最后 N 条', Q.capRows([1, 2, 3], 2).join(',') === '2,3' && Q.capRows([1, 2, 3], 5).length === 3);

  const counts = Q.countLevels(rows);
  check('query：级别统计（未识别计入 none）', counts.error === 2 && counts.warn === 1 && counts.none === 1);

  check('query：点「全部」清空级别', Q.toggleLevel(new Set(['error']), 'all').size === 0);
  check('query：点已选级别 → 取消', Q.toggleLevel(new Set(['error']), 'error').size === 0);
  check('query：点未选级别 → 只看该级别', [...Q.toggleLevel(new Set(['error']), 'warn')].join(',') === 'warn');
  check('query：onlyLevel / clearLevels', [...Q.onlyLevel('none')].join(',') === 'none' && Q.clearLevels().size === 0);

  const bad = Q.compileQuery('(', true);
  check('query：非法正则不抛异常并带错误信息', bad.valid === false && /无效/.test(bad.error));
}

/* ================= 5. logrender：行 HTML 与文案 ================= */
{
  const hit = FL.parseQuery('error');
  const html = LR.rowHtml({ no: 7, row: { text: 'has error <x>', level: 'error', stamp: { ms: 1, timeOnly: false }, gap: 12 } }, hit, { lineNo: true, delta: true });
  check('logrender：行号/增量/高亮齐全', html.includes('<span class="lv-no">7</span>')
    && html.includes('<span class="lv-gap">12 ms</span>')
    && html.includes('<mark class="lv-hit">error</mark>')
    && html.includes('lv-lv-error') && html.includes('data-lv="error"'));
  check('logrender：正文 HTML 被转义', html.includes('&lt;x&gt;'));

  const bare = LR.rowHtml({ no: 1, row: { text: 'x', level: null, stamp: { ms: 0, timeOnly: false }, gap: null } }, FL.parseQuery(''), { lineNo: false, delta: true });
  check('logrender：关闭行号后不吐 lv-no', !bare.includes('class="lv-no"') && bare.includes('lv-lv-none'));
  check('logrender：有戳但无增量显示「首行」', bare.includes('<span class="lv-gap">首行</span>'));

  check('logrender：空态文案三分支', LR.emptyText('', '') === '先打开一个文件'
    && LR.emptyText('/a.log', '') === '文件内容为空'
    && LR.emptyText('/a.log', 'x') === '已加载行里没有匹配项');

  const counts = { error: 2, warn: 0, info: 1, debug: 0, trace: 0, none: 3 };
  const chips = LR.levelChips(counts, new Set(['error']));
  check('logrender：chips 顺序为 全部 → 已知级别 → 其他', chips.map(c => c.id).join(',') === 'all,error,info,none');
  check('logrender：chips 数字与选中态', chips[0].n === 6 && chips[1].n === 2 && chips[3].n === 3
    && chips[1].on === true && chips[0].on === false);
  check('logrender：chips 标题文案', chips[0].title === '清除级别过滤' && chips[1].title === '只看「错误」行' && chips[3].title === '只看未识别级别的行');

  check('logrender：空缓冲状态栏', LR.footText({ buffered: 0, hits: 0, drawn: 0, dropped: 0, followMs: 0, error: '' }) === '无缓冲 · 过滤命中 0 行');
  check('logrender：状态栏含渲染上限/丢弃/轮询/错误',
    LR.footText({ buffered: 500, hits: 120, drawn: 100, dropped: 20, followMs: 1000, error: '正则无效：(' })
    === '已加载 500 行 · 过滤命中 120 行 · 仅渲染最后 100 行 · 20 行超出缓冲已丢弃 · 每 1000 ms 轮询 · 正则无效：(');
  check('logrender：跟随状态栏始终带轮询间隔',
    LR.appendFoot({ buffered: 10, hits: 4, drawn: 4, dropped: 0, followMs: 500 }) === '已加载 10 行 · 过滤命中 4 行 · 每 500 ms 轮询');
  check('logrender：回到底部气泡文案', LR.pillText(3) === '↓ 新内容 3 行，点击回到底部' && LR.pillText(0).includes('0 行'));
}

/* ================= 6. hexrender：窗口/单元格/文案 ================= */
{
  check('hexrender：滚动位置换算首行与行数', HR.paintWindow(0, 100, 1000).first === 0 && HR.paintWindow(0, 100, 1000).count === 11);
  check('hexrender：首行向上留 3 行余量', HR.paintWindow(22 * 100, 50, 1000).first === 97);
  check('hexrender：越界滚动钳到最后一屏', HR.paintWindow(999999, 50, 10).first === 9 && HR.paintWindow(999999, 50, 0).first === 0);
  check('hexrender：选区端点乱序也归一', HR.selRange(5, 2).join(',') === '2,5' && HR.selRange(-1, 3).join(',') === '-1,-1');

  check('hexrender：文本查询编码为 UTF-8', Array.from(HR.patternOf('hi')).join(',') === '104,105');
  check('hexrender：hex 序列查询', Array.from(HR.patternOf('48 65')).join(',') === '72,101');
  check('hexrender：空查询返回 null', HR.patternOf('') === null);

  const buf = new Uint8Array([0x41, 0x42, 0x00, 0xff]);
  const painted = HX.formatRows(buf, 0, 1, 16).rows;
  const html = HR.rowsHtml(buf, painted, { cols: 16, lo: 1, hi: 2, cur: 0, hitLen: 1 });
  check('hexrender：选中区间加 sel，当前命中加 hit', html.includes('class="lv-hb sel" data-i="1"')
    && html.includes('class="lv-hb hit" data-i="0"') && html.includes('class="lv-ha sel" data-i="2"'));
  check('hexrender：当前命中行标记 cur', html.includes('class="lv-hrow cur"'));
  check('hexrender：不可打印字符显示为点', html.includes('>.<'));
  const wide = new Uint8Array(8).fill(0x41);
  const wideHtml = HR.rowsHtml(wide, HX.formatRows(wide, 0, 1, 32).rows, { cols: 32, lo: -1, hi: -1, cur: -1, hitLen: 0 });
  check('hexrender：32 列每 8 字节插一个间隔', (wideHtml.match(/lv-hgap/g) || []).length === 1);

  check('hexrender：底栏（选中 + 命中序号）',
    HR.footText({ len: 4, rows: 1, cols: 16, slo: 1, shi: 2, hits: [1], at: 0 }) === '4 字节 · 1 行 × 16 · 选中 2 字节 · 1–2 · 命中 1（第 1 个）');
  check('hexrender：底栏（无选中无命中）',
    HR.footText({ len: 1024, rows: 64, cols: 16, slo: -1, shi: -1, hits: [], at: -1 }) === '1,024 字节 · 64 行 × 16');
  check('hexrender：空态文案', HR.emptyFoot(true) === '二进制文件已就绪' && HR.emptyFoot(false) === '打开文件后在此按字节检视'
    && HR.emptyText('/a.bin') === '此文件没有可读内容' && HR.emptyText('') === '尚未打开文件');

  check('hexrender：有选区时复制整段字节', Array.from(HR.pickedBytes(buf, 1, 2, 0)).join(',') === '66,0');
  check('hexrender：无选区时复制指针下 1 字节', Array.from(HR.pickedBytes(buf, -1, -1, 3)).join(',') === '255');

  check('hexrender：命中行滚动位置（上留 1/3 视野）', HR.scrollTopForRow(10, 66) === 198);
  check('hexrender：偏移跳转滚动位置', HR.scrollTopForOffset(64, 16) === 44);
}

/* ================= 7. tablerender：表格 HTML 与摘要 ================= */
{
  const model = {
    headers: ['id', 'name'], rows: [['10', 'b'], ['2', 'a'], ['1', 'c']],
    kind: 'csv', warnings: [], ragged: 0,
  };
  check('tablerender：过滤 + 数字感知排序',
    TR.viewIndices(model, { global: '', columns: {}, sort: { col: 0, dir: 1 } }).join(',') === '2,1,0');
  check('tablerender：列过滤先筛再排序',
    TR.viewIndices(model, { global: '', columns: { 0: '>=2' }, sort: { col: 0, dir: 1 } }).join(',') === '1,0');
  check('tablerender：无过滤时保持原始顺序', TR.viewIndices(model, {}).join(',') === '0,1,2');
  check('tablerender：空模型返回空视图', TR.viewIndices(null, {}).length === 0);

  const widths = TR.autoWidths(['id', 'name'], [['1', 'x'.repeat(200)]]);
  check('tablerender：列宽按内容估算并封顶 300', widths[0] === 70 && widths[1] === 300);

  const html = TR.tableHtml({ model, slice: [2, 1], widths, sort: { col: 0, dir: -1 }, colQ: { 1: 'a' } });
  check('tablerender：表头带排序箭头与数据列', html.includes('class="lv-th on"') && html.includes(' ↓') && html.includes('data-c="0"'));
  check('tablerender：列过滤输入回填', html.includes('value="a"'));
  check('tablerender：数值单元格加 num 类', html.includes('class="num" style="width:70px"'));
  check('tablerender：隔行样式与行号', html.includes('<tr class="odd"><td class="lv-tno">2</td>'));
  check('tablerender：无匹配行时给占位（colspan 正确）',
    TR.tableHtml({ model, slice: [], widths, sort: { col: -1, dir: 1 }, colQ: {} }).includes('colspan="3"') );

  check('tablerender：空态文案三分支', TR.emptyText(true, '/x') === '二进制文件不适合表格视图'
    && TR.emptyText(false, '/x.csv') === '表格数据未就绪'
    && TR.emptyText(false, '') === '打开 .csv / .tsv / .json / .ndjson 文件后在此浏览');
  check('tablerender：规模摘要',
    TR.infoText(model, 2, 10) === 'CSV · 2 列 · 显示 2/10 行（共 3 行）');
  check('tablerender：摘要带补齐与告警',
    TR.infoText({ ...model, ragged: 1, warnings: ['列数不一致'] }, 3, 3) === 'CSV · 2 列 · 显示 3/3 行（共 3 行） · 1 行列数不齐已补齐 · 列数不一致');

  const nums = { headers: ['n', 's'], rows: [['1', 'a'], ['2', 'b']], kind: 'csv', warnings: [], ragged: 0 };
  check('tablerender：数值列统计摘要', TR.footText(nums, [0, 1]) === '数值列摘要：n n=2 min=1 max=2 Σ=3 唯一=2');
  check('tablerender：无数值列时给提示', TR.footText({ ...nums, rows: [['a'], ['b']] }, [0, 1]) === '当前视图没有可统计的数值列');
}

/* ================= 8. 常量与拆分预算 ================= */
{
  const keys = Object.values(C.SK);
  check('consts：设置键唯一且带命名空间', new Set(keys).size === keys.length && keys.every(k => k.startsWith('logview.')));
  check('consts：渲染上限为人熟知的默认值', C.RENDER_CAP === 2000 && C.TABLE_PAGE === 200 && C.ROW_OPTIONS.includes(500) && C.FOLLOW_OPTIONS.includes(1000));

  const lineCount = rel => readFileSync(path.join(here, '..', rel), 'utf8').split('\n').length;
  check('拆分：app.js ≤ 500 行', lineCount('src/apps/logview/app.js') <= 500, `${lineCount('src/apps/logview/app.js')} 行`);
  const libs = ['consts.js', 'loader.js', 'query.js', 'logrender.js', 'hexrender.js', 'tablerender.js', 'logpane.js', 'hexpane.js', 'tablepane.js'];
  const over = libs.filter(f => lineCount(`src/apps/logview/lib/${f}`) > 300);
  check('拆分：新增 lib 单文件 ≤ 300 行', over.length === 0, over.join(','));
}

/* 收尾：停掉可能还挂着的跟随定时器（本测试不用 startFollow，仅防御性） */
function loaderStop(l) { try { l.destroy(); } catch { /* 忽略 */ } }

console.log(fail === 0 ? '\nLOGVIEW LIB TESTS PASS' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
