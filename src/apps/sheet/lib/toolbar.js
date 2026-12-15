/* 轻量表格工具栏：只做按钮与布局，业务动作由 app.js 注入 */
import { el } from '../../../system/sdk/dom.js';

export function createSheetToolbar(actions) {
  const tbtn = (label, title, fn) => el('button', {
    class: 'btn sh-tbtn', text: label, title, tabindex: '-1',
    onclick: () => { try { fn(); } catch (e) { console.warn('[sheet]', e); } },
  });
  const btnUndo = tbtn('撤销', '撤销 (Ctrl+Z)', () => actions.undo());
  const btnRedo = tbtn('重做', '重做 (Ctrl+Y)', () => actions.redo());
  btnUndo.disabled = true; btnRedo.disabled = true;
  const root = el('div', { class: 'sh-bar' },
    tbtn('新建', '新建空白表格', () => actions.newSheet()),
    tbtn('打开', '打开 .sheet.json / .csv', () => actions.openSheet()),
    tbtn('保存', '保存 (Ctrl+S)', () => actions.save()),
    tbtn('另存为', '另存为…', () => actions.saveAs()),
    el('span', { class: 'paint-sep' }),
    btnUndo, btnRedo,
    el('span', { class: 'paint-sep' }),
    tbtn('导入CSV', '把 CSV 内容装入表格', () => actions.importCsv()),
    tbtn('导出CSV', '按当前计算结果导出', () => actions.exportCsv()),
    el('span', { class: 'paint-sep' }),
    tbtn('＋50 行', '增加行数', () => actions.addRows()),
    el('span', { class: 'grow' }),
    el('span', { class: 'hint', text: '拖选区域 · 双击编辑 · Ctrl+Z/Y 撤销重做 · 拖动列头右缘调列宽' }),
  );
  return { root, btnUndo, btnRedo };
}
