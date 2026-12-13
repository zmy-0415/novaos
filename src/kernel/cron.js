/* Cron 解析与未来执行时间（5 字段：分 时 日 月 周；数值月/周），node 可测，无 DOM
 * 支持：* , 列表 , 范围 a-b , 步长 /step（*\/n、a-b/n、a/n）；周 0-7（7=日）。
 * 日与周同时限定（均非 *）时按 OR 匹配（标准 cron 语义）。
 */

const RANGES = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
const UNITS = ['分钟', '小时', '日期', '月份', '星期'];
const DOW_NAMES = ['日', '一', '二', '三', '四', '五', '六'];

/* 解析单个字段 → Set<number>（周字段 7 归一为 0）；非法返回 null */
function parseField(tok, idx) {
  if (typeof tok !== 'string' || tok === '') return null;
  const [lo, hi] = RANGES[idx];
  const max = hi; /* 周字段 hi=7，允许 7 后归一 */
  const set = new Set();
  for (const part of tok.split(',')) {
    if (!part) return null;
    const slash = part.indexOf('/');
    const range = slash < 0 ? part : part.slice(0, slash);
    const stepStr = slash < 0 ? null : part.slice(slash + 1);
    let step = 1;
    if (stepStr !== null) {
      if (!/^\d+$/.test(stepStr)) return null;
      step = Number(stepStr);
      if (step < 1) return null;
    }
    let s, e;
    if (range === '*') { s = lo; e = max; }
    else if (/^\d+$/.test(range)) {
      s = Number(range);
      e = stepStr !== null ? max : s; /* "a/step" = a 到最大值按步长 */
    } else if (/^\d+-\d+$/.test(range)) {
      const ps = range.split('-');
      s = Number(ps[0]); e = Number(ps[1]);
    } else return null;
    if (s < lo || e > max || s > e) return null;
    for (let v = s; v <= e; v += step) set.add(idx === 4 && v === 7 ? 0 : v);
  }
  return set.size ? set : null;
}

/* 单段中文解释 */
function explainPart(tok, idx) {
  const u = UNITS[idx];
  const dow = (v) => '周' + DOW_NAMES[v % 7];
  if (tok === '*') return idx === 4 ? '任意（每天）' : '每' + u;
  const slash = tok.indexOf('/');
  if (slash > 0) {
    const range = tok.slice(0, slash);
    const step = tok.slice(slash + 1);
    if (range === '*') return '每 ' + step + ' ' + u + '一次';
    const from = idx === 4 ? dow(Number(range.split('-')[0])) : range + ' ' + u;
    return from + '起，每 ' + step + ' ' + u;
  }
  if (tok.indexOf('-') > 0) {
    const ps = tok.split('-');
    if (idx === 4) return dow(Number(ps[0])) + ' 至 ' + dow(Number(ps[1]));
    return ps[0] + ' 至 ' + ps[1] + ' ' + u;
  }
  if (/^\d+$/.test(tok)) return idx === 4 ? dow(Number(tok)) : tok + ' ' + u;
  return tok;
}

/**
 * parseCron(expr) → { ok, error, fields: [{raw, desc}] }
 */
export function parseCron(expr) {
  const bad = (msg) => ({ ok: false, error: msg, fields: [] });
  if (typeof expr !== 'string') return bad('表达式必须是字符串');
  const toks = expr.trim().split(/\s+/).filter(Boolean);
  if (toks.length !== 5) return bad('需要 5 个字段（分 时 日 月 周），当前 ' + toks.length + ' 个');
  const sets = [];
  for (let i = 0; i < 5; i++) {
    const s = parseField(toks[i], i);
    if (!s) return bad('第 ' + (i + 1) + ' 个字段「' + toks[i] + '」无效（范围应分' + RANGES[i][0] + '-' + RANGES[i][1] + '）');
    sets.push(s);
  }
  const fields = toks.map((t, i) => ({
    raw: t,
    desc: UNITS[i] + '：' + t.split(',').map(p => explainPart(p, i)).join('、'),
  }));
  return { ok: true, error: null, fields, sets };
}

/**
 * nextRuns(expr, fromDate, n=5) → Date[]（严格晚于 fromDate 的最近 n 次；解析失败返回 []）
 */
export function nextRuns(expr, fromDate, n = 5) {
  const p = parseCron(expr);
  if (!p.ok) return [];
  const [minS, hrS, domS, monS, dowS] = p.sets;
  const start = new Date(fromDate.getTime());
  start.setSeconds(0, 0);
  start.setMinutes(start.getMinutes() + 1);

  const mins = Array.from(minS).sort((a, b) => a - b);
  const hrs = Array.from(hrS).sort((a, b) => a - b);
  const domAll = domS.size === 31;   /* 日字段不限 */
  const dowAll = dowS.size === 7;    /* 周字段不限 */

  const out = [];
  const d = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  for (let day = 0; day < 366 * 5 && out.length < n; day++) {
    const y = d.getFullYear(), mo = d.getMonth() + 1, dom = d.getDate(), dow = d.getDay();
    let dayOk;
    if (domAll && dowAll) dayOk = true;
    else if (domAll) dayOk = dowS.has(dow);
    else if (dowAll) dayOk = domS.has(dom);
    else dayOk = domS.has(dom) || dowS.has(dow); /* 日与周同时限定 → OR */
    if (dayOk && monS.has(mo)) {
      for (const hr of hrs) {
        for (const mi of mins) {
          const cand = new Date(y, mo - 1, dom, hr, mi, 0, 0);
          if (cand.getTime() >= start.getTime()) {
            out.push(cand);
            if (out.length >= n) break;
          }
        }
        if (out.length >= n) break;
      }
    }
    d.setDate(d.getDate() + 1);
  }
  return out;
}