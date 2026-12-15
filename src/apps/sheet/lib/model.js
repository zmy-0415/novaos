/* 轻量表格计算模型：单元格原始值、公式求值、区域取值与错误传播
 * 与 DOM / 撤销栈解耦，界面层只负责渲染与交互。
 */
import { evaluateFormula, FormulaError, keyOf, parseRef } from '../formula.js';

const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const ferr = code => new FormulaError(code);

export function createSheetModel({ maxCols = 26, getRows = () => 0 } = {}) {
  const cells = new Map();       // 'A1' -> 原始内容（公式带 =）
  const computed = new Map();    // 'A1' -> number | string | {err}
  const visiting = new Set();

  function clampRangeKeys(a, b) {
    const A = parseRef(a), B = parseRef(b);
    if (!A || !B) throw ferr('#REF!');
    const rows = getRows();
    const c1 = Math.min(A.col, B.col), c2 = Math.min(Math.max(A.col, B.col), maxCols - 1);
    const r1 = Math.min(A.row, B.row), r2 = Math.min(Math.max(A.row, B.row), rows - 1);
    const keys = [];
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) keys.push(keyOf(c, r));
    return keys;
  }

  /** 带记忆化与环检测的单元格取值 */
  function cellValue(key) {
    if (computed.has(key)) return computed.get(key);
    if (visiting.has(key)) throw ferr('#CYCLE!');
    const raw = cells.get(key);
    if (raw == null || String(raw).trim() === '') { computed.set(key, null); return null; }
    visiting.add(key);
    try {
      const t = String(raw).trim();
      let out;
      if (t.startsWith('=')) out = evaluateFormula(t.slice(1), env);
      else if (NUM_RE.test(t)) out = Number(t);
      else out = t;
      computed.set(key, out);
      return out;
    } catch (e) {
      const err = { err: e?.code || (e instanceof FormulaError ? e.code : '#ERR') };
      computed.set(key, err);
      return err;
    } finally {
      visiting.delete(key);
    }
  }

  const env = {
    getNumber(ref) {
      const v = cellValue(ref);
      if (v && typeof v === 'object') throw ferr(v.err || '#ERR');
      if (v == null || v === '') return 0;
      if (typeof v === 'number') return v;
      if (typeof v === 'boolean') return v ? 1 : 0;
      const n = Number(String(v).replace(/,/g, ''));
      if (Number.isNaN(n)) throw ferr('#VALUE!');
      return n;
    },
    getRangeValues(a, b) {
      /* 区域内任一格出错 → 整个公式报错（与 Excel 一致）；cellValue 在环检测时抛 #CYCLE! */
      return clampRangeKeys(a, b).map(k => {
        const v = cellValue(k);
        if (v && typeof v === 'object') throw ferr(v.err || '#ERR');
        return v;
      });
    },
  };

  function recomputeAll() {
    computed.clear();
    visiting.clear();
    for (const key of cells.keys()) { try { cellValue(key); } catch { /* 已标记为错误 */ } }
  }

  const fmtNum = v => {
    if (!isFinite(v)) return '#NUM!';
    if (Number.isInteger(v)) return String(v);
    return String(Math.round(v * 1e10) / 1e10);
  };

  function displayOf(key) {
    const v = computed.get(key);
    if (v == null) return '';
    if (typeof v === 'object') return v.err || '#ERR';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'number') return fmtNum(v);
    return String(v);
  }

  return { cells, computed, env, cellValue, recomputeAll, fmtNum, displayOf };
}
