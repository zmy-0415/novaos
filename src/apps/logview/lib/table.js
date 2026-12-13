/* 日志检视器 —— 表格数据解析（纯函数，零依赖，Node 可直接 import 测试）
 *
 * 覆盖 CSV / TSV / JSON / NDJSON 四种输入，统一成 { headers, rows } 的二维结构，
 * 并提供排序、过滤、数值列摘要、CSV 导出等表格交互需要的纯逻辑。
 * 解析器自己实现（不依赖其他应用代码）：要正确处理引号、转义引号 ""、字段内换行、BOM、
 * 分隔符猜测、行列不齐（ragged）补空。
 */

export const DELIMITERS = [',', ';', '\t', '|'];

/** 去掉 UTF-8 BOM */
export function stripBom(text) {
  const s = String(text ?? '');
  return s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s;
}

/**
 * 猜测分隔符：在前若干行里比较候选符在引号外的出现频次，取稳定命中者。
 * @returns {string} 命中失败返回 ','
 */
export function guessDelimiter(text) {
  const lines = stripBom(text).split(/\r?\n/).filter(l => l.trim()).slice(0, 10);
  if (!lines.length) return ',';
  let best = ',';
  let bestScore = 0;
  for (const d of DELIMITERS) {
    let hits = 0, consistent = 0, prev = -1, inQ = false;
    for (const line of lines) {
      let n = 0;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') { if (line[i + 1] === '"') i++; else inQ = !inQ; continue; }
        if (!inQ && c === d) n++;
      }
      if (prev >= 0 && n === prev && n > 0) consistent++;
      if (prev < 0) consistent = 0;
      prev = n;
      hits += n;
    }
    const score = hits + consistent * 2;
    if (hits > 0 && score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

/**
 * CSV / TSV 解析状态机。
 * @param {string} text
 * @param {{delimiter?:string, hasHeader?:boolean}} opts
 * @returns {{headers:string[], rows:string[][], delimiter:string, ragged:number, warnings:string[]}}
 */
export function parseCsv(text, opts = {}) {
  const src = stripBom(text);
  const delimiter = opts.delimiter || guessDelimiter(src);
  const warnings = [];
  if (!src.trim()) return { kind: opts.kind || 'csv', headers: [], rows: [], delimiter, ragged: 0, warnings: ['文件为空'] };

  const raw = [];
  let field = '';
  let row = [];
  let inQuotes = false;
  let quoted = false;      // 当前字段是否以引号开始
  let sawQuote = false;    // 整份数据里出现过引号字段（用于提示）
  let i = 0;
  const pushField = () => { row.push(field); field = ''; quoted = false; };
  const pushRow = () => { pushField(); raw.push(row); row = []; };
  while (i < src.length) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;         // 引号内的换行属于字段内容
    }
    if (c === '"' && field === '') { inQuotes = true; quoted = true; sawQuote = true; i++; continue; }
    if (c === delimiter) { pushField(); i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { pushRow(); i++; continue; }
    field += c; i++;
  }
  /* 收尾：未闭合引号要提示，但仍把已读到的内容当成一行交出 */
  if (inQuotes) warnings.push('引号未闭合，末尾字段按已读内容解析');
  if (field !== '' || row.length) pushRow();
  if (sawQuote) warnings.push('存在被引号包裹的字段（内含分隔符或换行）');

  /* 末尾空行（文件以换行结尾）不算一行 */
  while (raw.length && raw[raw.length - 1].length === 1 && raw[raw.length - 1][0] === '') raw.pop();
  if (!raw.length) return { kind: opts.kind || 'csv', headers: [], rows: [], delimiter, ragged: 0, warnings };

  let width = 0;
  for (const r of raw) width = Math.max(width, r.length);

  let headers, body;
  if (opts.hasHeader === false) {
    headers = Array.from({ length: width }, (_, k) => `列${k + 1}`);
    body = raw;
  } else {
    headers = raw[0].slice();
    body = raw.slice(1);
  }
  if (headers.length < width) {
    for (let k = headers.length; k < width; k++) headers.push(`列${k + 1}`);
    warnings.push(`表头列数少于数据列数，已补齐到 ${width} 列`);
  }
  let ragged = 0;
  const rows = body.map((r, n) => {
    if (r.length === headers.length) return r.slice();
    ragged++;
    const out = r.slice(0, headers.length);
    while (out.length < headers.length) out.push('');
    if (n < 3) warnings.push(`第 ${n + 1} 数据行列数 ${r.length} 与表头 ${headers.length} 不一致，已${r.length > headers.length ? '截断' : '补空'}`);
    return out;
  });
  return { kind: opts.kind || (delimiter === '\t' ? 'tsv' : 'csv'), headers, rows, delimiter, ragged, warnings };
}

/** 展平嵌套对象：`a.b.c` 点路径；数组转 JSON 字符串 */
export function flattenObject(value, prefix = '', out = {}) {
  if (value === null || value === undefined) { out[prefix || '值'] = ''; return out; }
  if (typeof value !== 'object') { out[prefix || '值'] = value; return out; }
  if (Array.isArray(value)) {
    /* 数组不展开成行（顶层数组由 parseJson 处理），此处按 JSON 字符串显示 */
    out[prefix || '值'] = JSON.stringify(value);
    return out;
  }
  const keys = Object.keys(value);
  if (!keys.length) { if (prefix) out[prefix] = ''; return out; }
  for (const k of keys) {
    const path = prefix ? `${prefix}.${k}` : k;
    const v = value[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) flattenObject(v, path, out);
    else out[path] = Array.isArray(v) ? JSON.stringify(v) : (v === null || v === undefined ? '' : v);
  }
  return out;
}

/** 单元格值 → 显示字符串 */
export function cellText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/**
 * JSON 解析：数组 / 对象数组 / 单对象都支持，统一成表。
 * @returns {{headers:string[], rows:string[][], kind:string, warnings:string[]}}
 */
export function parseJson(text, opts = {}) {
  const warnings = [];
  let data;
  try { data = JSON.parse(stripBom(text)); } catch (e) {
    return { headers: [], rows: [], kind: 'json', error: `JSON 解析失败：${e.message}`, warnings: [`JSON 解析失败：${e.message}`] };
  }
  if (Array.isArray(data)) {
    const objs = data.filter(x => x && typeof x === 'object' && !Array.isArray(x));
    if (objs.length === data.length && data.length) {
      const flat = objs.map(o => flattenObject(o));
      return tableFromObjects(flat, { kind: 'json', warnings });
    }
    /* 纯量数组（或含数组的混合数组）：单列 + 序号 */
    const headers = opts.indexed === false ? ['值'] : ['#', '值'];
    const rows = data.map((v, n) => (headers.length === 2 ? [String(n), cellText(v)] : [cellText(v)]));
    return { headers, rows, kind: 'json', warnings };
  }
  if (data && typeof data === 'object') {
    const entries = Object.entries(flattenObject(data));
    return { headers: ['字段', '值'], rows: entries.map(([k, v]) => [k, cellText(v)]), kind: 'json', warnings };
  }
  return { headers: ['值'], rows: [[cellText(data)]], kind: 'json', warnings };
}

/** NDJSON：每行一个 JSON 对象 */
export function parseNdjson(text, opts = {}) {
  const warnings = [];
  const lines = stripBom(text).split(/\r?\n/);
  const objs = [];
  let bad = 0;
  lines.forEach((line, n) => {
    if (!line.trim()) return;
    try {
      const v = JSON.parse(line);
      objs.push(v && typeof v === 'object' && !Array.isArray(v) ? flattenObject(v) : { 值: cellText(v), 行: String(n + 1) });
    } catch { bad++; if (bad <= 3) warnings.push(`第 ${n + 1} 行不是合法 JSON，已跳过`); }
  });
  if (bad) warnings.push(`共 ${bad} 行无法解析`);
  const model = tableFromObjects(objs, { kind: 'ndjson', warnings });
  return opts.strict && bad ? { ...model, error: `NDJSON 有 ${bad} 行损坏` } : model;
}

/** 对象数组 → 表（列按首次出现顺序） */
export function tableFromObjects(objs, meta = {}) {
  const headers = [];
  for (const o of objs) for (const k of Object.keys(o)) if (!headers.includes(k)) headers.push(k);
  const rows = objs.map(o => headers.map(h => cellText(o[h])));
  return { headers, rows, kind: meta.kind || 'json', warnings: meta.warnings || [] };
}

/** 按内容嗅探是否为 JSON / NDJSON */
export function sniffKind(text, name = '') {
  const ext = /\.([a-z0-9]+)$/i.exec(String(name || ''))?.[1]?.toLowerCase();
  if (ext === 'json') return 'json';
  if (ext === 'ndjson' || ext === 'jsonl') return 'ndjson';
  if (ext === 'csv') return 'csv';
  if (ext === 'tsv') return 'tsv';
  const head = stripBom(text).trimStart().slice(0, 400);
  if (/^[[{]/.test(head)) return 'json';
  if (/\t/.test(head) && !/,/.test(head)) return 'tsv';
  return 'csv';
}

/** 统一入口：自动选择解析方式 */
export function parseTable(text, opts = {}) {
  const kind = opts.kind || sniffKind(text, opts.name);
  if (kind === 'json') return parseJson(text, opts);
  if (kind === 'ndjson') return parseNdjson(text, opts);
  return parseCsv(text, { ...opts, kind, delimiter: kind === 'tsv' ? (opts.delimiter || '\t') : opts.delimiter });
}

/** 数字（含千分位、百分号、货币符号）→ number；不是数字返回 null */
export function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').trim();
  if (!s) return null;
  const cleaned = s.replace(/^[$€£¥]/, '').replace(/%$/, '').replace(/(?<=\d),(?=\d{3}\b)/g, '');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

const DATE_RE = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}([ T]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/** 尽力识别日期值 → 时间戳；不是日期返回 null */
export function toDate(v) {
  const s = String(v ?? '').trim();
  if (!DATE_RE.test(s)) return null;
  const t = Date.parse(s.replace(' ', 'T'));
  return Number.isNaN(t) ? null : t;
}

/**
 * 单元格比较：数字感知（1 < 2 < 10），其次日期，最后字符串（中文按拼音交给 localeCompare）。
 * 空值恒排在最后。
 */
export function compareCells(a, b, opts = {}) {
  const ea = a === '' || a === null || a === undefined;
  const eb = b === '' || b === null || b === undefined;
  if (ea && eb) return 0;
  if (ea) return 1;
  if (eb) return -1;
  const na = toNumber(a), nb = toNumber(b);
  if (na !== null && nb !== null) return na === nb ? cmpText(a, b) : (na < nb ? -1 : 1);
  if (opts.dates !== false) {
    const da = toDate(a), db = toDate(b);
    if (da !== null && db !== null && da !== db) return da < db ? -1 : 1;
  }
  return cmpText(a, b);
}

function cmpText(a, b) {
  const sa = String(a), sb = String(b);
  if (sa === sb) return 0;
  return sa < sb ? -1 : 1;
}

/**
 * 按列排序，返回行的**下标数组**（不改动原数组，便于 UI 保留原索引显示行号）。
 * @param {string[][]} rows
 * @param {number} col
 * @param {1|-1} dir
 */
export function sortRows(rows, col, dir = 1) {
  const idx = rows.map((_, n) => n);
  const d = dir < 0 ? -1 : 1;
  idx.sort((x, y) => {
    const r = compareCells(rows[x]?.[col], rows[y]?.[col]);
    return r === 0 ? x - y : r * d;
  });
  return idx;
}

/**
 * 过滤：全局关键字（任列包含）+ 每列独立条件。
 * 条件支持 `-关键字` 排除与 `>=3` 之类数字比较（尽力），其余按小写包含匹配。
 */
export function matchCell(cell, terms) {
  const s = String(cell ?? '').toLowerCase();
  for (const t of terms) {
    if (t.negate) { if (s.includes(t.negate)) return false; continue; }
    /* 文本条件编译结果是 { text }，num 为 undefined：用 == null 才能正确分流，
       否则 undefined !== null 成立，文本过滤会被误送进数值分支（数字格全命中、文本格全不命中） */
    if (t.num != null) {
      const n = toNumber(cell);
      if (n === null) return false;
      if (t.op === '>=' && !(n >= t.num)) return false;
      if (t.op === '<=' && !(n <= t.num)) return false;
      if (t.op === '>' && !(n > t.num)) return false;
      if (t.op === '<' && !(n < t.num)) return false;
      if (t.op === '=' && n !== t.num) return false;
      continue;
    }
    if (t.text && !s.includes(t.text)) return false;
  }
  return true;
}

/** 把过滤串编译成条件数组（空格分隔，支持 -排除 / >=n / <n） */
export function compileTerms(query) {
  const out = [];
  for (const tok of String(query ?? '').trim().split(/\s+/).filter(Boolean)) {
    if (tok.startsWith('-') && tok.length > 1) { out.push({ negate: tok.slice(1).toLowerCase() }); continue; }
    const m = /^([<>]=?|=)?(-?\d+(?:\.\d+)?)$/.exec(tok);
    if (m) { out.push({ op: m[1] || '=', num: Number(m[2]) }); continue; }
    out.push({ text: tok.toLowerCase() });
  }
  return out;
}

/**
 * 生成视图行下标。
 * @param {string[][]} rows
 * @param {{global?:string, columns?:Record<number,string>}} filters
 */
export function filterRows(rows, filters = {}) {
  const g = compileTerms(filters.global);
  const cols = filters.columns || {};
  const compiled = {};
  for (const [k, v] of Object.entries(cols)) compiled[k] = compileTerms(v);
  const out = [];
  for (let n = 0; n < rows.length; n++) {
    const r = rows[n];
    if (Object.keys(compiled).some(k => !matchCell(r[k], compiled[k]))) continue;
    if (g.length) {
      let hit = false;
      for (const cell of r) if (matchCell(cell, g)) { hit = true; break; }
      if (!hit) continue;
    }
    out.push(n);
  }
  return out;
}

/** 数值列摘要：count/min/max/sum/唯一值数 */
export function columnStats(rows, col) {
  let count = 0, numeric = 0, min = null, max = null, sum = 0;
  const uniq = new Set();
  for (const r of rows) {
    const v = r?.[col];
    const s = String(v ?? '');
    if (s !== '') { count++; uniq.add(s); }
    const n = toNumber(v);
    if (n === null) continue;
    numeric++;
    sum += n;
    if (min === null || n < min) min = n;
    if (max === null || n > max) max = n;
  }
  return {
    count, numeric, unique: uniq.size,
    min: min === null ? null : round(min),
    max: max === null ? null : round(max),
    sum: round(sum),
    avg: numeric ? round(sum / numeric) : null,
  };
}

function round(n) {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 1e6) / 1e6;
}

/** CSV 导出：含分隔符/引号/换行/首尾空白的字段加引号，内部引号翻倍 */
export function toCsv(rows, headers = [], opts = {}) {
  const d = opts.delimiter || ',';
  const esc = (v) => {
    const s = String(v ?? '');
    // eslint-disable-next-line no-useless-escape
    if (/[",\r\n]/.test(s) || (opts.quoteAll !== true && /^\s|\s$/.test(s)) || opts.quoteAll) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const lines = [];
  if (headers.length) lines.push(headers.map(esc).join(d));
  for (const r of rows) lines.push(r.map(esc).join(d));
  return lines.join('\n');
}

/** 视图导出为 JSON（对象数组，键为表头） */
export function toJson(headers, rows, opts = {}) {
  const out = rows.map(r => {
    const o = {};
    headers.forEach((h, i) => { o[h] = r[i] ?? ''; });
    return o;
  });
  return opts.pretty === false ? JSON.stringify(out) : JSON.stringify(out, null, 2);
}
