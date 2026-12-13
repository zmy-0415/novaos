/* NovaOS 开发者工具箱：日期时间纯算法（格式化/解析/时区偏移/日期运算）
 * 无 DOM 依赖，可在 node 中 import（Node 14 自带 full-icu，Intl 时区可用）。
 */

/** 常见 IANA 时区（≥30，UI 侧另行追加 Local / UTC） */
export const TIMEZONES = [
  'Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Taipei', 'Asia/Singapore', 'Asia/Tokyo', 'Asia/Seoul',
  'Asia/Bangkok', 'Asia/Jakarta', 'Asia/Kolkata', 'Asia/Dubai',
  'Asia/Tashkent', 'Asia/Almaty', 'Asia/Riyadh', 'Asia/Jerusalem',
  'Europe/London', 'Europe/Dublin', 'Europe/Lisbon', 'Europe/Madrid', 'Europe/Paris', 'Europe/Berlin',
  'Europe/Amsterdam', 'Europe/Zurich', 'Europe/Rome', 'Europe/Stockholm', 'Europe/Warsaw', 'Europe/Prague',
  'Europe/Moscow', 'Europe/Istanbul', 'Europe/Athens',
  'Africa/Cairo', 'Africa/Lagos', 'Africa/Nairobi', 'Africa/Johannesburg', 'Africa/Casablanca',
  'America/New_York', 'America/Toronto', 'America/Chicago', 'America/Mexico_City', 'America/Denver',
  'America/Los_Angeles', 'America/Anchorage', 'America/Sao_Paulo', 'America/Buenos_Aires', 'America/Bogota',
  'Australia/Sydney', 'Australia/Melbourne', 'Australia/Brisbane', 'Australia/Perth',
  'Pacific/Auckland', 'Pacific/Fiji', 'Pacific/Honolulu',
  'UTC',
];

export const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

export function pad2(n) {
  n = Math.trunc(Math.abs(n));
  const s = String(n);
  return s.length < 2 ? '0' + s : s;
}

/**
 * 按 pattern 格式化本地时间。记号：YYYY/YY 年，m 月，d 日，H 时，i 分，s 秒（均两位，Y 可四位）。
 * 例：'YYYY-mm-dd HH:i:s' → '2024-05-01 09:05:03'
 */
export function formatDate(d, pattern) {
  if (!(d instanceof Date) || isNaN(d.getTime())) return '';
  const Y = String(d.getFullYear());
  const tokens = {
    m: pad2(d.getMonth() + 1),
    d: pad2(d.getDate()),
    H: pad2(d.getHours()),
    i: pad2(d.getMinutes()),
    s: pad2(d.getSeconds()),
  };
  return String(pattern == null ? '' : pattern).replace(/YYYY|YY|[YmdHis]/g, function (t) {
    if (t === 'YYYY') return Y;
    if (t === 'YY') return Y.slice(-2);
    return tokens[t];
  });
}

/** 宽容解析 'YYYY-MM-DD[ /T ][HH:mm[:ss]]'（也接受 / 或 . 分隔）。非法返回 null。 */
export function parseDateText(s) {
  const t = String(s == null ? '' : s).trim();
  if (!t) return null;
  const m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?:[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(t);
  if (!m) return null;
  const y = +m[1]; const mo = +m[2]; const d = +m[3];
  const h = +(m[4] || 0); const mi = +(m[5] || 0); const se = +(m[6] || 0);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null;
  const dt = new Date(y, mo - 1, d, h, mi, se);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt;
}

/** 某时刻在指定时区的 UTC 偏移（分钟，东正西负）。tz 为 'Local' 时用浏览器本地时区。 */
export function tzOffsetMinutes(instantMs, tz) {
  if (!tz || tz === 'Local') return -new Date(instantMs).getTimezoneOffset();
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const parts = dtf.formatToParts(new Date(instantMs));
    const v = {};
    for (const p of parts) if (p.type !== 'literal') v[p.type] = p.value;
    let hour = parseInt(v.hour, 10);
    if (hour === 24) hour = 0;
    const asUtc = Date.UTC(+v.year, +v.month - 1, +v.day, hour, +v.minute, +v.second);
    return Math.round((asUtc - instantMs) / 60000);
  } catch (e) {
    return NaN;
  }
}

/** 偏移分钟 → '+08:00' / '-04:30' / 'Z' */
export function formatOffset(min) {
  if (isNaN(min)) return '?';
  if (min === 0) return 'Z';
  const sign = min < 0 ? '-' : '+';
  const a = Math.abs(min);
  return sign + pad2(Math.floor(a / 60)) + ':' + pad2(a % 60);
}

/** 把「某时区的墙上时间」换算为 UTC 毫秒时刻（迭代逼近，处理 DST） */
export function zonedTimeToInstant(parts, tz) {
  const y = parts.y; const mo = parts.mo; const d = parts.d;
  const h = parts.h || 0; const mi = parts.i || 0; const s = parts.s || 0;
  let guess;
  if (!tz || tz === 'Local') guess = new Date(y, mo - 1, d, h, mi, s).getTime();
  else guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let inst = guess;
  for (let i = 0; i < 4; i++) {
    const off = tzOffsetMinutes(inst, tz);
    if (isNaN(off)) return NaN;
    const next = guess - off * 60000;
    if (next === inst) break;
    inst = next;
  }
  return inst;
}

/** 时刻在某时区的墙上时间分量 { y, mo, d, h, i, s } */
export function zoneParts(instantMs, tz) {
  if (!tz || tz === 'Local') {
    const d = new Date(instantMs);
    return { y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), i: d.getMinutes(), s: d.getSeconds() };
  }
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const parts = dtf.formatToParts(new Date(instantMs));
    const v = {};
    for (const p of parts) if (p.type !== 'literal') v[p.type] = p.value;
    let hour = parseInt(v.hour, 10);
    if (hour === 24) hour = 0;
    return { y: +v.year, mo: +v.month, d: +v.day, h: hour, i: +v.minute, s: +v.second };
  } catch (e) {
    return null;
  }
}

/** 日期分量 → 'YYYY-mm-dd HH:i:s' 文本 */
export function partsText(p) {
  if (!p) return '?';
  return p.y + '-' + pad2(p.mo) + '-' + pad2(p.d) + ' ' + pad2(p.h) + ':' + pad2(p.i) + ':' + pad2(p.s);
}

export function daysInMonth(y, mIndex) { return new Date(y, mIndex + 1, 0).getDate(); }

/** 加 N 天（本地日历日运算，跨 DST 安全） */
export function addDays(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds());
}

/** 加 N 月；clamp=true 时目标月不足则钳制到月末（1-31 → 2-28） */
export function addMonths(d, n, clamp) {
  const total = d.getMonth() + n;
  const ny = d.getFullYear() + Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const maxDay = daysInMonth(ny, nm);
  const day = clamp ? Math.min(d.getDate(), maxDay) : d.getDate();
  return new Date(ny, nm, day, d.getHours(), d.getMinutes(), d.getSeconds());
}

/** 加 N 年（闰年 2-29 钳制规则同 addMonths） */
export function addYears(d, n, clamp) { return addMonths(d, n * 12, clamp); }

/** 两日期相差天数（按本地日历日，b - a） */
export function diffDays(a, b) {
  const A = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime();
  const B = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime();
  return Math.round((B - A) / 86400000);
}

/** 差值分解为 周+天（带符号） */
export function diffWeeksDays(a, b) {
  const t = diffDays(a, b);
  const abs = Math.abs(t);
  return { sign: t < 0 ? -1 : 1, total: t, weeks: Math.floor(abs / 7), days: abs % 7 };
}

/** 差值分解为 年/月/天（日历月分解，带符号） */
export function diffYMD(a, b) {
  let sign = 1; let x = a; let y = b;
  if (y.getTime() < x.getTime()) { sign = -1; x = b; y = a; }
  let months = (y.getFullYear() - x.getFullYear()) * 12 + (y.getMonth() - x.getMonth());
  const mk = (mm) => new Date(x.getFullYear(), x.getMonth() + mm, x.getDate(), x.getHours(), x.getMinutes(), x.getSeconds());
  let anchor = mk(months);
  if (anchor.getTime() > y.getTime()) { months -= 1; anchor = mk(months); }
  const A = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate()).getTime();
  const B = new Date(y.getFullYear(), y.getMonth(), y.getDate()).getTime();
  const days = Math.round((B - A) / 86400000);
  return { sign: sign, years: Math.floor(months / 12), months: months % 12, days: days };
}