/* 日志检视器 —— 时间戳解析与行间增量（纯函数，零依赖，Node 可直接 import 测试）
 *
 * 支持的常见前缀：
 *   2026-01-02T03:04:05.678Z / 2026-01-02T03:04:05+08:00   ISO8601（含时区）
 *   2026-01-02 03:04:05.123 / 2026/01/02 03:04:05,123      log4j / 中文栈常见
 *   [2026-01-02 03:04:05.123] / [03:04:05] / [1767...]     方括号包裹
 *   05/Jan/2026:03:04:05 +0800                            nginx / 访问日志
 *   03:04:05.678                                           只有时分秒
 * 只有时分秒的行无法换算绝对时间，返回 timeOnly 标记，增量计算时按跨零点修正。
 */

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

const ISO_RE = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T ](\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d{1,6}))?(Z|[+-]\d{2}:?\d{2})?/;
const TIME_RE = /^(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d{1,6}))?(?=$|[\s,;)\]}])/;
const CLF_RE = /^(\d{1,2})\/([A-Za-z]{3})\/(\d{4}):(\d{1,2}):(\d{2}):(\d{2})\s*([+-]\d{4})?/;
const BRACE_RE = /^\[([^\]]{4,64})\]/;
const EPOCH_RE = /^\[?(\d{10})(\d{3})?(?=$|[\s,;)\]])/;

/** 小数秒文本 → 毫秒 */
function fracToMs(frac) {
  if (!frac) return 0;
  return Math.floor(Number('0.' + frac) * 1000);
}

/** 时区标记 → 相对 UTC 的毫秒偏移 */
function zoneToMs(zone) {
  if (!zone || zone === 'Z') return 0;
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
  if (!m) return 0;
  const off = Number(m[2]) * 3600000 + Number(m[3]) * 60000;
  return m[1] === '-' ? -off : off;
}

function parseIso(s) {
  const m = ISO_RE.exec(s);
  if (!m) return null;
  const ms = fracToMs(m[7]);
  const y = +m[1], mo = +m[2] - 1, d = +m[3], h = +m[4], mi = +m[5], sec = +m[6];
  /* 带时区标记按 UTC 折算；无时区按本机墙上时间（与 Date 语义一致） */
  const t = m[8] ? Date.UTC(y, mo, d, h, mi, sec, ms) - zoneToMs(m[8]) : new Date(y, mo, d, h, mi, sec, ms).getTime();
  return { ms: t, timeOnly: false };
}

function parseClf(s) {
  const m = CLF_RE.exec(s);
  if (!m) return null;
  const mo = MONTHS[String(m[2]).toLowerCase()];
  if (mo === undefined) return null;
  const t = Date.UTC(+m[3], mo, +m[1], +m[4], +m[5], +m[6]) - zoneToMs(m[7]);
  return { ms: t, timeOnly: false };
}

function parseEpoch(s) {
  const m = EPOCH_RE.exec(s);
  if (!m) return null;
  const sec = Number(m[1]);
  /* 只接受合理区间的纪元秒（2001-09-09 起，约到 2106 年），避免把普通 10 位数字当时间戳 */
  if (sec < 1e9 || sec > 4e9) return null;
  return { ms: sec * 1000 + (m[2] ? +m[2] : 0), timeOnly: false };
}

function parseTimeOnly(s) {
  const m = TIME_RE.exec(s);
  if (!m) return null;
  return { ms: (+m[1]) * 3600000 + (+m[2]) * 60000 + (+m[3]) * 1000 + fracToMs(m[4]), timeOnly: true };
}

/**
 * 解析一行开头的日志时间戳。
 * @returns {null|{ms:number,timeOnly:boolean}}
 */
export function parseStamp(line) {
  const s = String(line ?? '').replace(/^\uFEFF/, '').trimStart();
  if (!s) return null;
  const iso = parseIso(s);
  if (iso) return iso;
  const clf = parseClf(s);
  if (clf) return clf;
  const ep = parseEpoch(s);
  if (ep) return ep;
  const to = parseTimeOnly(s);
  if (to) return to;
  /* [ ... ] 包裹的写法：解开括号再试一遍 */
  const b = BRACE_RE.exec(s);
  if (b) {
    const inner = b[1].trim();
    return parseIso(inner) || parseClf(inner) || parseEpoch(inner) || parseTimeOnly(inner);
  }
  return null;
}

/** 便捷版：只要毫秒值（识别不到返回 null） */
export function parseTimestamp(line) {
  const st = parseStamp(line);
  return st ? st.ms : null;
}

/** 该行是否只有时分秒（无日期） */
export function isTimeOnly(line) {
  const st = parseStamp(line);
  return !!st && st.timeOnly;
}

/**
 * 相邻两行的时间增量（毫秒）。
 * 两者都是"只有时分秒"时按跨零点修正（23:59:59 → 00:00:01 记 2 秒）；
 * 时间样式不同（一个带日期一个不带）无法换算，返回 null。
 */
export function gapMs(prev, cur) {
  if (!prev || !cur) return null;
  if (prev.timeOnly !== cur.timeOnly) return null;
  let d = cur.ms - prev.ms;
  if (prev.timeOnly && d < -43200000) d += 86400000;
  return d;
}

/** 增量格式化：12 ms / 1.24 s / 3m12s / 1h02m */
export function fmtGap(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '';
  const sign = ms < 0 ? '-' : '';
  const v = Math.abs(ms);
  if (v < 1000) return `${sign}${v} ms`;
  if (v < 60000) return `${sign}${(v / 1000).toFixed(2)} s`;
  if (v < 3600000) return `${sign}${Math.floor(v / 60000)}m${String(Math.floor((v % 60000) / 1000)).padStart(2, '0')}s`;
  return `${sign}${Math.floor(v / 3600000)}h${String(Math.floor((v % 3600000) / 60000)).padStart(2, '0')}m`;
}

/** 时间戳原样展示（用于详情提示） */
export function fmtStamp(st) {
  if (!st) return '';
  const d = new Date(st.ms);
  const p = (x, n = 2) => String(x).padStart(n, '0');
  if (st.timeOnly) return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}
