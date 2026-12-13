/* DEVKIT 2a 自测：文本处理 / 行级 diff / cron / 校验和 / SQL 参数填充
 * 运行：node tools/test_devkit2a.mjs（Node 14+，ESM）
 */
import * as T from '../src/apps/devkit/lib/g2_text.js';
import { diffLines } from '../src/apps/devkit/lib/g2_diff.js';
import { parseCron, nextRuns } from '../src/apps/devkit/lib/g2_cron.js';
import * as C from '../src/apps/devkit/lib/g2_crc.js';
import { fillQuestion, fillNamed } from '../src/apps/devkit/lib/g2_sqlparam.js';

let failed = 0;
function eq(actual, expected, msg) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) { failed++; console.error('FAIL: ' + msg + '\n  actual  : ' + a + '\n  expected: ' + e); }
}
function ok(cond, msg) { if (!cond) { failed++; console.error('FAIL: ' + msg); } }

/* ---- g2_text ---- */
{
  const c = T.counts('hello world\nfoo');
  eq(c, { chars: 15, charsNoWs: 13, words: 3, lines: 2 }, 'counts 基本计数');
  eq(T.counts(''), { chars: 0, charsNoWs: 0, words: 0, lines: 0 }, 'counts 空串');

  eq(T.dedupeLines('a\nb\na\nc\nb'), 'a\nb\nc', 'dedupeLines 保序去重');
  eq(T.sortLines('b\na\nc', 'asc'), 'a\nb\nc', 'sortLines asc');
  eq(T.sortLines('b\na\nc', 'desc'), 'c\nb\na', 'sortLines desc');
  eq(T.sortLines('bb\na\nccc', 'len'), 'a\nbb\nccc', 'sortLines len');
  eq(T.toCase('Hello World', 'upper'), 'HELLO WORLD', 'toCase upper');
  eq(T.toCase('Hello World', 'lower'), 'hello world', 'toCase lower');
  eq(T.toCase('hello world', 'title'), 'Hello World', 'toCase title');
  eq(T.trimLines('  a  \n\tb\t'), 'a\nb', 'trimLines');
  eq(T.removeEmpty('a\n\n  \nb'), 'a\nb', 'removeEmpty');
  eq(T.addLineNumbers('x\ny'), '1: x\n2: y', 'addLineNumbers');
  eq(T.reverse('a\nb\nc'), 'c\nb\na', 'reverse');
}

/* ---- g2_diff ---- */
{
  const r = diffLines('a\nb\nc', 'a\nc\nd');
  eq(r.stats, { add: 1, del: 1, same: 2 }, 'diff 统计 add/del/same');
  const set = new Set(r.lines.map(l => l.type + '|' + l.text));
  ok(set.has('-|b'), 'diff 含 -b');
  ok(set.has('+|d'), 'diff 含 +d');
  ok(set.has(' |a') && set.has(' |c'), 'diff 含相同行 a/c');
  eq(r.lines.length, 4, 'diff 总行数 = same+add+del');
  eq(diffLines('', '').lines.length, 0, 'diff 空文本');
  eq(diffLines('x', '').stats, { add: 0, del: 1, same: 0 }, 'diff 全删');
}

/* ---- g2_cron ---- */
{
  const p1 = parseCron('*/15 9-17 * * 1-5');
  ok(p1.ok === true && p1.error === null, 'cron 解析成功');
  ok(Array.isArray(p1.fields) && p1.fields.length === 5, 'cron 5 字段解释');

  const from = new Date(2026, 11, 8, 9, 0, 0); /* 2026-12-08 周二 09:00 */
  eq(from.getDay(), 2, '前置：2026-12-08 是周二');
  const runs = nextRuns('*/15 9-17 * * 1-5', from, 3);
  eq(runs.length, 3, 'cron 返回 3 次');
  eq(runs.map(d => d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0')),
    ['9:15', '9:30', '9:45'], 'cron */15 9-17 * * 1-5 前 3 次 = 09:15/09:30/09:45');

  const p2 = parseCron('0 0 1 1 *');
  ok(p2.ok, 'cron 0 0 1 1 * 解析');
  const runs2 = nextRuns('0 0 1 1 *', new Date(2026, 5, 1), 1);
  eq(runs2.length, 1, 'cron 年度任务返回 1 次');
  const d = runs2[0];
  eq([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()],
    [2027, 1, 1, 0, 0], 'cron 0 0 1 1 * 从 2026-06-01 → 2027-01-01 00:00');

  ok(parseCron('a b c').ok === false, 'cron 非法字段数报错');
  ok(parseCron('60 * * * *').ok === false, 'cron 分钟越界报错');
  ok(parseCron('*/15 9-17 * * 1-5').sets.size === undefined, 'cron sets 内部结构不抛错');
  eq(nextRuns('bad expr', new Date(), 3), [], 'cron 非法表达式 nextRuns 返回空');
}

/* ---- g2_crc ---- */
{
  eq(C.crc32('123456789').hex.toLowerCase(), 'cbf43926', 'CRC-32("123456789") = cbf43926');
  eq(C.crc16CcittFalse('123456789').hex.toLowerCase(), '29b1', 'CRC-16-CCITT-FALSE("123456789") = 29b1');
  eq(C.crc8('123456789').hex.toLowerCase(), 'f4', 'CRC-8(0x07,"123456789") = f4');

  /* LRC/BCC 自洽验证（用字节和/异或和反推） */
  const bytes = Array.from(new TextEncoder().encode('123456789'));
  const sum = bytes.reduce((a, b) => a + b, 0);
  const xor = bytes.reduce((a, b) => a ^ b, 0);
  eq(C.lrc('123456789').dec, (0x100 - (sum & 0xFF)) & 0xFF, 'LRC 与字节和取补自洽');
  eq(C.bcc('123456789').dec, xor, 'BCC 与字节异或和自洽');
  eq(C.bcc('123456789').dec, 0x31, 'BCC("123456789") = 0x31（按异或定义）');
  eq(C.lrc('1').dec, (0x100 - 0x31) & 0xFF, 'LRC("1") 按字节和定义自洽');

  /* hex 输入等价于 UTF-8 字符串输入 */
  eq(C.crc32('313233343536373839', true), C.crc32('123456789'), 'hex 输入与字符串输入等价');
  ok(C.crc32('').hex === '00000000', 'CRC-32 空串 = 0');
  ok(typeof C.crc32('x').bin === 'string' && C.crc32('x').bin.length === 32, '结果含 32 位 bin');
}

/* ---- g2_sqlparam ---- */
{
  eq(fillQuestion('select * from t where id in (?) and a=?', [[1, 2, 3], 'x']),
    "select * from t where id in (1,2,3) and a='x'", 'fillQuestion 数组 IN 展开 + 字符串引号');
  eq(fillQuestion('a=?', ["it's"]), "a='it''s'", 'fillQuestion 单引号转义');
  eq(fillQuestion('q=?', [null, true, 3.5]), 'q=NULL', 'fillQuestion 值不足时 ? 保留（仅填第一个）');
  eq(fillQuestion('x=? y=?', [1, 2]), 'x=1 y=2', 'fillQuestion 多占位');
  eq(fillNamed('select :id, :name from t', { id: 42, name: "o'brien" }),
    "select 42, 'o''brien' from t", 'fillNamed 命名填充 + 转义');
  eq(fillNamed('a=:x b=:y', { x: 1 }), 'a=1 b=:y', 'fillNamed 缺失占位保留');
}

if (failed) { console.error('\n' + failed + ' 个断言失败'); process.exit(1); }
console.log('DEVKIT2A TESTS PASS');