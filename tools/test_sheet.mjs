/* 轻量表格专项：撤销栈 / 文档读写 / 列宽 / 计算模型 */
import { createHistory } from '../src/apps/sheet/lib/history.js';
import { createSheetModel } from '../src/apps/sheet/lib/model.js';
import {
  normalizeColWidths, parseSheetDocument, serializeSheetDocument, parseCsvDocument,
  fillSheetFromJson, fillSheetFromCsv, colOffset, totalColsWidth, gridTemplate,
  COLW_DEFAULT, COLW_MIN, COLW_MAX, GRID_ROWS,
} from '../src/apps/sheet/lib/document.js';

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { fail++; process.exitCode = 1; }
}

/* ---------- 撤销栈 ---------- */
const h = createHistory(3);
h.push('a'); h.push('b'); h.push('c'); h.push('d');
check('撤销栈：超限丢弃最旧快照', h.size === 3 && h.undo('cur') === 'd' && h.undo('cur2') === 'c');
check('撤销栈：撤销后可重做', h.redo('x') === 'cur2' && h.redo('y') === 'cur');
h.push('e');
check('撤销栈：新操作清空重做栈', h.canRedo === false && h.canUndo === true);
h.clear();
check('撤销栈：清空后为空', !h.canUndo && !h.canRedo && h.undo('x') === null);

/* ---------- 列宽 ---------- */
const w = normalizeColWidths([100, 10, 9999, 'x', 0]);
check('列宽：非法值回退默认值', w[0] === 100 && w[1] === COLW_MIN && w[2] === COLW_MAX && w[3] === COLW_DEFAULT && w[4] === COLW_MIN);
check('列宽：始终补齐 26 列', w.length === 26);
check('列坐标：colOffset 累加前缀', colOffset(w, 0) === 0 && colOffset(w, 2) === 100 + COLW_MIN);
check('列坐标：总宽与模板', totalColsWidth(w) === w.reduce((a, b) => a + b, 0) && gridTemplate(w, 48).startsWith('48px 100px '));

/* ---------- 文档读入 ---------- */
const old = parseSheetDocument('{"cells":{"A1":"1","B2":"=SUM(A1:A2)","C3":""}}');
check('文档：兼容旧版 {cells} 格式', old.cells.get('A1') === '1' && old.cells.get('B2') === '=SUM(A1:A2)' && !old.cells.has('C3'));
check('文档：缺省列宽为 26 列默认值', old.colWidths.length === 26 && old.colWidths[0] === COLW_DEFAULT);
const serialized = serializeSheetDocument(new Map([['A1', '1']]), [120]);
const parsed = JSON.parse(serialized);
check('文档：新版序列化包含列宽且 version=2', parsed.version === 2 && parsed.colWidths[0] === 120 && parsed.cells.A1 === '1');

const cells = new Map();
const loaded = fillSheetFromJson(cells, '{"cells":{"A90":"900"}}', { maxRows: 500, defaultRows: GRID_ROWS, minRows: 20 });
check('读入 JSON：根据内容扩展行数', loaded.rows === 100 && cells.get('A90') === '900');
const cells2 = new Map();
const csv = parseCsvDocument('a,b\n"x,y",2');
check('CSV：解析引号内逗号', csv.rows === 2 && csv.cells.get('A2') === 'x,y' && csv.cells.get('B2') === '2');
const loadedCsv = fillSheetFromCsv(cells2, 'a,b\n1,2', { maxRows: 500, maxCols: 26, defaultRows: GRID_ROWS, minRows: 20 });
check('读入 CSV：写入单元格并保持默认行数', loadedCsv.rows === GRID_ROWS && cells2.get('A1') === 'a' && cells2.get('B2') === '2');

/* ---------- 计算模型 ---------- */
const model = createSheetModel({ maxCols: 26, getRows: () => 60 });
model.cells.set('A1', '1'); model.cells.set('A2', '2'); model.cells.set('B1', '=SUM(A1:A2)');
model.recomputeAll();
check('模型：SUM 公式求值', model.cellValue('B1') === 3 && model.displayOf('B1') === '3');
model.cells.set('C1', '=A1/0'); model.recomputeAll();
check('模型：除零显示错误', model.displayOf('C1') === '#DIV/0!');
const cyc = createSheetModel({ maxCols: 26, getRows: () => 20 });
cyc.cells.set('A1', '=A2'); cyc.cells.set('A2', '=A1'); cyc.recomputeAll();
check('模型：循环引用被检测', cyc.displayOf('A1') === '#CYCLE!' || cyc.displayOf('A2') === '#CYCLE!');
const m2 = createSheetModel({ maxCols: 26, getRows: () => 20 });
check('模型：空单元格为空', m2.cellValue('A1') === null && m2.displayOf('A1') === '');

console.log(fail === 0 ? '\nSHEET 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
