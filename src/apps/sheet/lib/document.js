/* 轻量表格文档与网格工具
 * 负责 .sheet.json / CSV 的读取、列宽归一化与列坐标换算；不碰 DOM。
 */
import { parseCsv, parseRef, keyOf, toCsv } from '../formula.js';

export const COLW_DEFAULT = 88;
export const COLW_MIN = 48;
export const COLW_MAX = 320;
export const GRID_ROWS = 60;
export const MAX_ROWS = 500;
const clampNum = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export function normalizeColWidths(input, count = 26) {
  const arr = Array.isArray(input) ? input : [];
  return Array.from({ length: count }, (_, i) => {
    const n = Number(arr[i]);
    if (!Number.isFinite(n)) return COLW_DEFAULT;
    return Math.round(Math.min(COLW_MAX, Math.max(COLW_MIN, n)));
  });
}

/** 从 .sheet.json 文本恢复：兼容旧版纯 { cells } 与新版带列宽的文档 */
export function parseSheetDocument(text, { maxRows = MAX_ROWS } = {}) {
  const data = JSON.parse(text);
  const src = data?.cells && typeof data.cells === 'object' ? data.cells : (data && typeof data === 'object' ? data : {});
  const cells = new Map();
  for (const [k, v] of Object.entries(src)) {
    if (v == null || String(v).trim() === '') continue;
    const ref = parseRef(k);
    if (!ref || ref.row >= maxRows) continue;
    cells.set(k, String(v));
  }
  return { cells, colWidths: normalizeColWidths(data?.colWidths) };
}

/** CSV → 单元格 Map（行列上限由表格界面约束） */
export function parseCsvDocument(text, { maxRows = MAX_ROWS, maxCols = 26 } = {}) {
  const rows = parseCsv(text);
  const cells = new Map();
  rows.forEach((row, r) => {
    if (r >= maxRows) return;
    row.forEach((v, c) => {
      if (c >= maxCols) return;
      if (v == null || String(v).trim() === '') return;
      cells.set(keyOf(c, r), String(v).trim());
    });
  });
  return { cells, rows: rows.length };
}

/** 序列化表格：列宽用新版 version 2 保存；旧读取器会忽略多余字段 */
export function serializeSheetDocument(cells, colWidths) {
  return JSON.stringify({
    kind: 'nova-sheet',
    version: 2,
    cells: Object.fromEntries([...cells.entries()].sort()),
    colWidths: normalizeColWidths(colWidths),
  });
}

export function colOffset(colWidths, col) {
  let x = 0;
  for (let i = 0; i < col; i++) x += colWidths[i] ?? COLW_DEFAULT;
  return x;
}

export function totalColsWidth(colWidths) {
  return colWidths.reduce((sum, w) => sum + w, 0);
}

export function gridTemplate(colWidths, headW) {
  return `${headW}px ${colWidths.map(w => `${w}px`).join(' ')}`;
}

/** 把 JSON 文档读入 cells，返回界面需要的行数与列宽 */
export function fillSheetFromJson(cells, text, { maxRows = MAX_ROWS, defaultRows = GRID_ROWS, minRows = 20 } = {}) {
  const doc = parseSheetDocument(text, { maxRows });
  cells.clear();
  let maxRow = 0;
  for (const [k, v] of doc.cells) {
    cells.set(k, v);
    const ref = parseRef(k);
    if (ref) maxRow = Math.max(maxRow, ref.row + 1);
  }
  return {
    rows: clampNum(Math.max(defaultRows, maxRow + 10), minRows, maxRows),
    colWidths: doc.colWidths,
  };
}

/** 把 CSV 读入 cells（不含表头推断；用于「打开 CSV / 导入 CSV」） */
export function fillSheetFromCsv(cells, text, { maxRows = MAX_ROWS, maxCols = 26, defaultRows = GRID_ROWS, minRows = 20 } = {}) {
  const doc = parseCsvDocument(text, { maxRows, maxCols });
  cells.clear();
  for (const [k, v] of doc.cells) cells.set(k, v);
  return {
    rows: clampNum(Math.max(defaultRows, doc.rows + 10), minRows, maxRows),
    colWidths: normalizeColWidths([]),
  };
}

/** 按计算结果生成 CSV 并触发浏览器下载 */
export function downloadCsv({ cells, computed, fmtNum, path = '' }) {
  let maxR = 0, maxC = 0;
  for (const k of cells.keys()) {
    const r = parseRef(k);
    if (!r) continue;
    maxR = Math.max(maxR, r.row);
    maxC = Math.max(maxC, r.col);
  }
  const table = [];
  for (let r = 0; r <= maxR; r++) {
    const row = [];
    for (let c = 0; c <= maxC; c++) {
      const v = computed.get(keyOf(c, r));
      row.push(v == null ? '' : typeof v === 'object' ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(typeof v === 'number' ? fmtNum(v) : v));
    }
    table.push(row);
  }
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent('\ufeff' + toCsv(table));
  a.download = (path ? String(path).split('/').pop().replace(/\.sheet\.json$/i, '') : '未命名') + '.csv';
  document.body.append(a);
  a.click();
  a.remove();
}
