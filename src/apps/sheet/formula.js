/* NovaOS 应用：轻量表格 —— 公式引擎（递归下降解析，无 eval）
 * 支持：+ - * / % ^、比较（= <> < > <= >=）、单元格引用 A1、区域 A1:B3、
 *      函数 SUM / AVG(AVERAGE) / MIN / MAX / COUNT / ROUND / ABS / SQRT / POWER
 * 错误以 FormulaError 抛出，code 为 '#SYNTAX!' '#NAME?' '#REF!' '#VALUE!' '#DIV/0!' '#NUM!'
 * （#CYCLE! 由宿主在依赖检测时抛出）
 */

export class FormulaError extends Error {
  constructor(code) { super(code); this.name = 'FormulaError'; this.code = code; }
}
const ferr = code => new FormulaError(code);

/* ---------- A1 引用工具（列 0 基、行 0 基） ---------- */
export function colName(c) {
  let n = Math.floor(Number(c)) + 1, s = '';
  while (n > 0) { n--; s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26); }
  return s || 'A';
}
export function colIndex(name) {
  let n = 0;
  for (const ch of String(name).toUpperCase()) {
    const v = ch.charCodeAt(0) - 64;
    if (v < 1 || v > 26) return -1;
    n = n * 26 + v;
  }
  return n - 1;
}
export function keyOf(col, row) { return `${colName(col)}${row + 1}`; }
export function parseRef(ref) {
  const m = /^\$?([A-Za-z]{1,3})\$?([0-9]+)$/.exec(String(ref).trim());
  if (!m) return null;
  const col = colIndex(m[1]), row = Number(m[2]) - 1;
  if (col < 0 || row < 0) return null;
  return { col, row };
}
/** 闭合矩形区域的所有键：rangeKeys('A1','C2') → [A1,B1,C1,A2,...] */
export function rangeKeys(a, b) {
  const A = parseRef(a), B = parseRef(b);
  if (!A || !B) throw ferr('#REF!');
  const c1 = Math.min(A.col, B.col), c2 = Math.max(A.col, B.col);
  const r1 = Math.min(A.row, B.row), r2 = Math.max(A.row, B.row);
  if ((c2 - c1 + 1) * (r2 - r1 + 1) > 100000) throw ferr('#REF!');
  const keys = [];
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) keys.push(keyOf(c, r));
  return keys;
}

/* ---------- CSV（导出用计算值，导入按文本/数字落格） ---------- */
export function toCsv(rows) {
  return rows.map(row => row.map(cell => {
    const s = String(cell ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\n');
}
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', inQ = false;
  const s = String(text ?? '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQ) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
      else cell += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/* ---------- 求值：递归下降，零 eval ----------
 * env = { getNumber(refKey) → number, getRangeValues(aKey, bKey) → any[] }
 */
export function evaluateFormula(src, env) {
  const s = String(src ?? '');
  let i = 0;
  const skip = () => { while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++; };

  function toNum(v) {
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v == null || v === '') return 0;
    if (typeof v === 'string') { const n = Number(v); if (!Number.isNaN(n)) return n; }
    throw ferr('#VALUE!');
  }

  function parseAtom() {
    skip();
    if (s[i] === '(') {
      i++;
      const v = parseExpr();
      skip();
      if (s[i] !== ')') throw ferr('#SYNTAX!');
      i++;
      return v;
    }
    /* 函数调用 */
    const fn = /^([A-Za-z][A-Za-z0-9_]*)\s*\(/.exec(s.slice(i));
    if (fn) {
      const name = fn[1].toUpperCase();
      i += fn[0].length;
      const args = [];
      skip();
      if (s[i] !== ')') {
        for (;;) {
          skip();
          const r1 = tryRef();
          if (r1 && s[i] === ':') {
            i++;
            const r2 = needRef();
            args.push({ range: [r1, r2] });
          } else if (r1) {
            args.push({ ref: r1 });
          } else {
            args.push({ value: parseExpr() });
          }
          skip();
          if (s[i] === ',') { i++; continue; }
          break;
        }
      }
      if (s[i] !== ')') throw ferr('#SYNTAX!');
      i++;
      return callFn(name, args);
    }
    /* 引用 / 区域 */
    const r1 = tryRef();
    if (r1) {
      skip();
      if (s[i] === ':') {
        i++;
        const r2 = tryRef();
        if (!r2) throw ferr('#REF!');
        /* 裸区域：取第一个数值（推荐放函数内使用） */
        const vals = env.getRangeValues(keyOf(r1.col, r1.row), keyOf(r2.col, r2.row));
        const first = vals.find(v => typeof v === 'number');
        if (first === undefined) throw ferr('#VALUE!');
        return first;
      }
      return env.getNumber(keyOf(r1.col, r1.row));
    }
    /* 数字 */
    const m = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/.exec(s.slice(i));
    if (!m) throw ferr('#SYNTAX!');
    i += m[0].length;
    return parseFloat(m[0]);
  }
  function tryRef() {
    const m = /^\$?([A-Za-z]{1,3})\$?([0-9]+)/.exec(s.slice(i));
    if (!m) return null;
    const col = colIndex(m[1]);
    if (col < 0) throw ferr('#REF!');
    i += m[0].length;
    return { col, row: Number(m[2]) - 1 };
  }
  function needRef() {
    const r = tryRef();
    if (!r) throw ferr('#REF!');
    return r;
  }

  function parseUnary() {
    skip();
    if (s[i] === '-') { i++; return -toNum(parseUnary()); }
    if (s[i] === '+') { i++; return toNum(parseUnary()); }
    return parseAtom();
  }
  function parsePow() {
    let v = parseUnary();
    for (;;) {
      skip();
      if (s[i] !== '^') return v;
      i++;
      v = Math.pow(toNum(v), toNum(parseUnary()));
    }
  }
  function parseTerm() {
    let v = parsePow();
    for (;;) {
      skip();
      const op = s[i];
      if (op !== '*' && op !== '/' && op !== '%') return v;
      i++;
      const r = toNum(parsePow());
      if ((op === '/' || op === '%') && r === 0) throw ferr('#DIV/0!');
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
  }
  function parseAdd() {
    let v = parseTerm();
    for (;;) {
      skip();
      const op = s[i];
      if (op !== '+' && op !== '-') return v;
      i++;
      const r = toNum(parseTerm());
      v = op === '+' ? v + r : v - r;
    }
  }
  function parseCompare() {
    let v = parseAdd();
    for (;;) {
      skip();
      let op = null;
      if (s.startsWith('<>', i)) op = '<>';
      else if (s.startsWith('<=', i)) op = '<=';
      else if (s.startsWith('>=', i)) op = '>=';
      else if (s[i] === '<') op = '<';
      else if (s[i] === '>') op = '>';
      else if (s[i] === '=') op = '=';
      if (!op) return v;
      i += op.length;
      v = compare(op, v, parseAdd());
    }
  }
  function compare(op, a, b) {
    const an = typeof a === 'number' || typeof a === 'boolean';
    const bn = typeof b === 'number' || typeof b === 'boolean';
    if (an && bn) {
      const x = typeof a === 'boolean' ? (a ? 1 : 0) : a;
      const y = typeof b === 'boolean' ? (b ? 1 : 0) : b;
      switch (op) {
        case '=': return x === y; case '<>': return x !== y;
        case '<': return x < y; case '>': return x > y;
        case '<=': return x <= y; case '>=': return x >= y;
      }
    }
    const sa = String(a ?? ''), sb = String(b ?? '');
    switch (op) {
      case '=': return sa === sb; case '<>': return sa !== sb;
      case '<': return sa < sb; case '>': return sa > sb;
      case '<=': return sa <= sb; case '>=': return sa >= sb;
    }
    throw ferr('#SYNTAX!');
  }
  function parseExpr() { return parseCompare(); }

  function callFn(name, args) {
    const nums = [];
    for (const a of args) {
      if (a.range) {
        for (const v of env.getRangeValues(keyOf(a.range[0].col, a.range[0].row), keyOf(a.range[1].col, a.range[1].row))) {
          if (typeof v === 'number') nums.push(v);
        }
      } else if (a.ref) {
        nums.push(toNum(env.getNumber(keyOf(a.ref.col, a.ref.row))));
      } else if ('value' in a) {
        nums.push(toNum(a.value));
      }
    }
    switch (name) {
      case 'SUM': return nums.reduce((x, y) => x + y, 0);
      case 'AVG':
      case 'AVERAGE': if (!nums.length) throw ferr('#DIV/0!'); return nums.reduce((x, y) => x + y, 0) / nums.length;
      case 'MIN': if (!nums.length) throw ferr('#VALUE!'); return Math.min(...nums);
      case 'MAX': if (!nums.length) throw ferr('#VALUE!'); return Math.max(...nums);
      case 'COUNT': return nums.length;
      case 'ABS': if (!args.length) throw ferr('#SYNTAX!'); return Math.abs(numArg(args[0]));
      case 'SQRT': { if (!args.length) throw ferr('#SYNTAX!'); const x = numArg(args[0]); if (x < 0) throw ferr('#NUM!'); return Math.sqrt(x); }
      case 'POWER': { if (args.length < 2) throw ferr('#SYNTAX!'); return Math.pow(numArg(args[0]), numArg(args[1])); }
      case 'ROUND': {
        if (!args.length) throw ferr('#SYNTAX!');
        const x = numArg(args[0]);
        const d = args.length > 1 ? Math.trunc(numArg(args[1])) : 0;
        const f = Math.pow(10, d);
        return Math.sign(x) * Math.round(Math.abs(x) * f) / f;
      }
      default: throw ferr('#NAME?');
    }
  }
  function numArg(a) {
    if (a.range) throw ferr('#VALUE!');
    if (a.ref) return toNum(env.getNumber(keyOf(a.ref.col, a.ref.row)));
    return toNum(a.value);
  }

  const v = parseExpr();
  skip();
  if (i < s.length) throw ferr('#SYNTAX!');
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number' && !isFinite(v)) throw ferr('#NUM!');
  return v;
}
