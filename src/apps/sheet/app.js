import ai from './ai.js';
/* NovaOS 应用：轻量表格 —— 单表 + 公式（A1 引用/区域/SUM/AVG/...）+ JSON 存取 + CSV 导入导出
 * 公式引擎见 ./formula.js（递归下降，无 eval）；文件经 VFS 持久化（*.sheet.json）
 */
import { el, debounce, basename, clamp } from '../../system/sdk/dom.js';
import { modal } from '../../system/sdk/modal.js';
import { useStyle } from '../../system/sdk/style.js';





import { colName, keyOf, parseRef } from './formula.js';
import { createSheetModel } from './lib/model.js';
import { createHistory } from './lib/history.js';
import { createSheetToolbar } from './lib/toolbar.js';
import { createSheetFiles } from './lib/files.js';
import {
  normalizeColWidths, colOffset, totalColsWidth, gridTemplate,
  GRID_ROWS, MAX_ROWS, COLW_MIN, COLW_MAX,
} from './lib/document.js';

useStyle(import.meta.url);

const NCOLS = 26;               // A..Z
const ROWH = 24, HEADW = 48, HEADH = 26;
const MAXROWS = MAX_ROWS;
const DEFAULT_ROWS = GRID_ROWS;

export default {
  ai,
  id: 'sheet',
  title: '轻量表格',
  width: 860, height: 540,

  setup(ctx) {
    const { win } = ctx;
    let path = typeof ctx.args?.path === 'string' ? ctx.args.path : null;
    let dirty = false;
    let rows = DEFAULT_ROWS;
    const model = createSheetModel({ maxCols: NCOLS, getRows: () => rows });
    const { cells, computed, recomputeAll, fmtNum, displayOf } = model;
    const cellEls = new Map();     // 'A1' -> DOM
    let sel = { c: 0, r: 0 };
    let ext = { c: 0, r: 0 };      // 区域选择另一端（ext === sel 表示单格）
    let colW = normalizeColWidths([]);
    let selectedKeys = [];
    let activeKey = '';
    let dragSelect = false;
    const history = createHistory(100);
    let editing = false;
    let internalClip = '';

    /* ---------- UI 骨架 ---------- */
    const nameBox = el('span', { class: 'sh-name mono', text: 'A1' });
    const fx = el('input', { class: 'sh-fx mono', spellcheck: 'false', placeholder: '输入内容或 =公式（如 =SUM(A1:A9)）' });
    const grid = el('div', { class: 'sh-grid' });
    const scroll = el('div', { class: 'sh-scroll' }, grid);
    const statusEl = el('span', { class: 'sh-status hint', text: '' });

    const { root: toolbar, btnUndo, btnRedo } = createSheetToolbar({
      newSheet: () => newSheet(),
      openSheet: () => openSheet(),
      save: () => save(),
      saveAs: () => saveAs(),
      importCsv: () => importCsv(),
      exportCsv: () => exportCsv(),
      addRows: () => { pushUndo(); setRows(rows + 50); },
      undo: () => undo(),
      redo: () => redo(),
    });
    const fxbar = el('div', { class: 'sh-fxbar' }, nameBox, el('span', { class: 'sh-fxicon mono', text: 'fx' }), fx);

    win.body.classList.add('app-sheet');
    win.body.append(toolbar, fxbar, scroll,
      el('div', { class: 'sh-status' }, statusEl, el('span', { class: 'grow' }), el('span', { class: 'hint', text: '公式示例：=SUM(A1:A9) · =AVG(B1:B9)*2 · =ROUND(C1,2)' })));

    /* ---------- 撤销 / 重做 ---------- */
    function takeSnapshot() {
      return { cells: [...cells.entries()], rows, sel: { ...sel }, ext: { ...ext }, colW: [...colW] };
    }
    function pushUndo(snapshot = takeSnapshot()) {
      history.push(snapshot);
      updateUndoButtons();
    }
    function updateUndoButtons() {
      btnUndo.disabled = !history.canUndo;
      btnRedo.disabled = !history.canRedo;
    }
    function applySnapshot(s) {
      cells.clear();
      for (const [k, v] of s.cells) cells.set(k, v);
      rows = s.rows;
      sel = { ...s.sel };
      ext = { ...s.ext };
      colW = s.colW.slice();
      selectedKeys = [];
      activeKey = '';
      buildGrid();
      updateUndoButtons();
    }
    function undo() {
      if (editing) commitEditor(null);
      const prev = history.undo(takeSnapshot());
      if (!prev) return;
      applySnapshot(prev);
      dirty = true;
      updateStatus();
    }
    function redo() {
      if (editing) commitEditor(null);
      const next = history.redo(takeSnapshot());
      if (!next) return;
      applySnapshot(next);
      dirty = true;
      updateStatus();
    }

    /* ---------- 区域选择 ---------- */
    function rangeOf() {
      return {
        c1: Math.min(sel.c, ext.c), c2: Math.max(sel.c, ext.c),
        r1: Math.min(sel.r, ext.r), r2: Math.max(sel.r, ext.r),
      };
    }
    function rangeLabel() {
      const r = rangeOf();
      return r.c1 === r.c2 && r.r1 === r.r2 ? keyOf(r.c1, r.r1) : `${keyOf(r.c1, r.r1)}:${keyOf(r.c2, r.r2)}`;
    }

    /* ---------- 网格构建 ---------- */
    function layoutCols() {
      grid.style.gridTemplateColumns = gridTemplate(colW, HEADW);
      grid.style.width = `${HEADW + totalColsWidth(colW)}px`;
    }
    function buildGrid() {
      grid.innerHTML = '';
      cellEls.clear();
      selectedKeys = [];
      activeKey = '';
      layoutCols();
      grid.append(el('div', { class: 'sh-head sh-corner' }));
      for (let c = 0; c < NCOLS; c++) {
        grid.append(el('div', { class: 'sh-head sh-colhead' },
          el('span', { text: colName(c) }),
          el('span', { class: 'sh-col-resize', title: '拖动调整列宽', 'data-col': String(c) })));
      }
      for (let r = 0; r < rows; r++) {
        grid.append(el('div', { class: 'sh-head sh-rowhead', text: String(r + 1) }));
        for (let c = 0; c < NCOLS; c++) {
          const key = keyOf(c, r);
          const d = el('div', { class: 'sh-cell', dataset: { key } });
          cellEls.set(key, d);
          grid.append(d);
        }
      }
      grid.style.height = `${HEADH + rows * ROWH}px`;
      grid.append(editor);   // innerHTML 清空会把编辑器摘掉，这里重新挂回
      recomputeAll();
      renderValues();
      markSel();
    }

    function renderValues() {
      for (const [key, d] of cellEls) {
        const v = computed.get(key);
        d.textContent = displayOf(key);
        d.classList.toggle('num', typeof v === 'number');
        d.classList.toggle('err', !!(v && typeof v === 'object'));
        d.title = cells.get(key) && String(cells.get(key)).startsWith('=') ? `${key} = ${cells.get(key)}` : '';
      }
    }
    const renderAll = debounce(() => { recomputeAll(); renderValues(); updateStatus(); }, 0);

    function markSel() {
      for (const key of selectedKeys) cellEls.get(key)?.classList.remove('sel');
      selectedKeys = [];
      const r = rangeOf();
      for (let rr = r.r1; rr <= r.r2; rr++) {
        for (let cc = r.c1; cc <= r.c2; cc++) {
          const key = keyOf(cc, rr);
          const d = cellEls.get(key);
          if (d) { d.classList.add('sel'); selectedKeys.push(key); }
        }
      }
      if (activeKey) cellEls.get(activeKey)?.classList.remove('active');
      activeKey = keyOf(sel.c, sel.r);
      cellEls.get(activeKey)?.classList.add('active');
      nameBox.textContent = rangeLabel();
      if (!editing) fx.value = cells.get(activeKey) ?? '';
      updateStatus();
    }
    function updateStatus() {
      const r = rangeOf();
      let nums = 0, sum = 0;
      for (let rr = r.r1; rr <= r.r2; rr++) {
        for (let cc = r.c1; cc <= r.c2; cc++) {
          const v = computed.get(keyOf(cc, rr));
          if (typeof v === 'number') { nums++; sum += v; }
        }
      }
      const stat = nums > 1 ? ` · 数值 ${nums} 项 / 合计 ${fmtNum(sum)}` : '';
      statusEl.textContent = `${rangeLabel()} · 已填 ${cells.size} 格${stat} · ${rows} 行 × ${NCOLS} 列${path ? ` · ${path}` : ' · 未保存'}`;
      win.setTitle(`${dirty ? '● ' : ''}${path ? basename(path) : '未命名'} — 轻量表格`);
    }
    function setSel(c, r, extend = false) {
      if (editing) commitEditor(null);
      const cc = clamp(c, 0, NCOLS - 1), rr = clamp(r, 0, rows - 1);
      if (extend) ext = { c: cc, r: rr };
      else { sel = { c: cc, r: rr }; ext = { c: cc, r: rr }; }
      markSel();
      const target = extend ? ext : sel;
      cellEls.get(keyOf(target.c, target.r))?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    function setRows(n) {
      rows = clamp(n, 20, MAXROWS);
      buildGrid();
    }

    /* ---------- 编辑器浮层 ---------- */
    const editor = el('input', { class: 'sh-editor mono' });
    editor.style.display = 'none';
    grid.append(editor);

    function positionEditor() {
      editor.style.left = `${HEADW + colOffset(colW, sel.c)}px`;
      editor.style.top = `${HEADH + sel.r * ROWH}px`;
      editor.style.width = `${colW[sel.c] - 2}px`;
      editor.style.height = `${ROWH - 2}px`;
    }
    /** 写入单格并记录历史；返回是否真的发生了变化 */
    function writeCell(key, raw, record = true) {
      const value = String(raw ?? '').trim();
      const old = cells.get(key) ?? '';
      if (value === old) return false;
      if (record) pushUndo();
      if (value === '') cells.delete(key); else cells.set(key, value);
      dirty = true;
      return true;
    }

    function openEditor(initial) {
      const key = keyOf(sel.c, sel.r);
      editing = true;
      editor.value = initial !== undefined ? initial : (cells.get(key) ?? '');
      editor.style.display = '';
      positionEditor();
      cellEls.get(key)?.classList.add('editing');
      editor.focus?.();
      try { editor.setSelectionRange(editor.value.length, editor.value.length); } catch { /* 桩环境 */ }
    }
    function commitEditor(move) {
      if (!editing) return;
      editing = false;
      const key = keyOf(sel.c, sel.r);
      const changed = writeCell(key, editor.value);
      cellEls.get(key)?.classList.remove('editing');
      editor.style.display = 'none';
      if (changed) renderAll();
      if (move === 'down') setSel(sel.c, sel.r + 1);
      else if (move === 'right') setSel(sel.c + 1, sel.r);
      else markSel();
    }
    function cancelEditor() {
      editing = false;
      cellEls.get(keyOf(sel.c, sel.r))?.classList.remove('editing');
      editor.style.display = 'none';
      markSel();
    }
    editor.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); commitEditor('down'); }
      else if (e.key === 'Tab') { e.preventDefault(); commitEditor('right'); }
      else if (e.key === 'Escape') { e.preventDefault(); cancelEditor(); }
    });
    editor.addEventListener('blur', () => { if (editing) commitEditor(null); });

    /* ---------- 交互 ---------- */
    function startColResize(col, startX) {
      if (col < 0 || col >= NCOLS) return;
      if (editing) commitEditor(null);
      const startW = colW[col];
      const before = takeSnapshot();
      let moved = false;
      const move = ev => {
        const w = Math.round(clamp(startW + ev.clientX - startX, COLW_MIN, COLW_MAX));
        if (w === colW[col]) return;
        colW[col] = w;
        moved = true;
        layoutCols();
        if (editing) positionEditor();
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        if (!moved) return;
        pushUndo(before);
        dirty = true;
        updateStatus();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    }
    grid.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const handle = e.target?.closest?.('.sh-col-resize');
      if (handle) {
        e.preventDefault();
        e.stopPropagation();
        startColResize(Number(handle.dataset.col), e.clientX);
        return;
      }
      const cell = e.target?.closest?.('.sh-cell');
      if (!cell) return;
      const ref = parseRef(cell.dataset.key);
      if (!ref) return;
      setSel(ref.col, ref.row, !!e.shiftKey);
      dragSelect = true;
      grid.focus?.({ preventScroll: true });
    });
    grid.addEventListener('pointerover', e => {
      if (!dragSelect) return;
      const cell = e.target?.closest?.('.sh-cell');
      if (!cell) return;
      const ref = parseRef(cell.dataset.key);
      if (!ref || (ref.col === ext.c && ref.row === ext.r)) return;
      ext = { c: ref.col, r: ref.row };
      markSel();
    });
    const endDrag = () => { dragSelect = false; };
    window.addEventListener('pointerup', endDrag);
    grid.addEventListener('dblclick', e => {
      const cell = e.target?.closest?.('.sh-cell');
      if (!cell) return;
      const ref = parseRef(cell.dataset.key);
      if (ref) { setSel(ref.col, ref.row); openEditor(); }
    });
    grid.tabIndex = 0;
    function moveSel(dc, dr, extend) {
      if (extend) setSel(ext.c + dc, ext.r + dr, true);
      else setSel(sel.c + dc, sel.r + dr);
    }
    grid.addEventListener('keydown', e => {
      if (editing) return;
      const k = e.key;
      if (k === 'ArrowUp') { e.preventDefault(); moveSel(0, -1, e.shiftKey); }
      else if (k === 'ArrowDown' || k === 'Enter') { e.preventDefault(); k === 'Enter' ? openEditor() : moveSel(0, 1, e.shiftKey); }
      else if (k === 'ArrowLeft') { e.preventDefault(); moveSel(-1, 0, e.shiftKey); }
      else if (k === 'ArrowRight') { e.preventDefault(); moveSel(1, 0, e.shiftKey); }
      else if (k === 'Tab') { e.preventDefault(); setSel(sel.c + (e.shiftKey ? -1 : 1), sel.r); }
      else if (k === 'Delete' || k === 'Backspace') {
        e.preventDefault();
        clearSelection();
      }
      else if (k === 'F2') { e.preventDefault(); openEditor(); }
      else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openEditor(k); }
    });

    /* 公式栏 */
    fx.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const key = keyOf(sel.c, sel.r);
        const changed = writeCell(key, fx.value);
        if (changed) renderAll();
        setSel(sel.c, Math.min(rows - 1, sel.r + 1));
      } else if (e.key === 'Escape') {
        fx.value = cells.get(keyOf(sel.c, sel.r)) ?? '';
        setSel(sel.c, sel.r);
      }
    });

    /* 复制/粘贴（内部剪贴板优先，系统剪贴板兜底；TSV 支持块粘贴） */
    function clearSelection() {
      const r = rangeOf();
      let has = false;
      for (let rr = r.r1; rr <= r.r2 && !has; rr++) for (let cc = r.c1; cc <= r.c2; cc++) {
        if (cells.has(keyOf(cc, rr))) { has = true; break; }
      }
      if (!has) return;
      pushUndo();
      for (let rr = r.r1; rr <= r.r2; rr++) for (let cc = r.c1; cc <= r.c2; cc++) cells.delete(keyOf(cc, rr));
      dirty = true;
      renderAll();
    }
    function copySel(cut = false) {
      const r = rangeOf();
      const lines = [];
      for (let rr = r.r1; rr <= r.r2; rr++) {
        const row = [];
        for (let cc = r.c1; cc <= r.c2; cc++) row.push(cells.get(keyOf(cc, rr)) ?? '');
        lines.push(row.join('\t'));
      }
      internalClip = lines.join('\n');
      try { navigator.clipboard?.writeText?.(internalClip)?.catch?.(() => { }); } catch { /* 无权限 */ }
      if (cut) clearSelection();
    }
    async function pasteAt() {
      let text = internalClip;
      try { const t = await navigator.clipboard?.readText?.(); if (t) text = t; } catch { /* 无权限 */ }
      if (!text) return;
      const lines = String(text).replace(/\r/g, '').split('\n');
      while (lines.length && lines[lines.length - 1] === '') lines.pop();
      if (!lines.length) return;
      const base = rangeOf();
      const baseC = base.c1, baseR = base.r1;
      const maxCols = Math.max(...lines.map(l => l.split('\t').length));
      const need = baseR + lines.length;
      pushUndo();
      if (need > rows) setRows(need);
      for (let i = 0; i < lines.length; i++) {
        const parts = lines[i].split('\t');
        for (let j = 0; j < parts.length; j++) {
          const c = baseC + j;
          if (c >= NCOLS) break;
          const raw = parts[j].trim();
          const key = keyOf(c, baseR + i);
          if (raw === '') cells.delete(key); else cells.set(key, raw);
        }
      }
      dirty = true;
      renderAll();
      sel = { c: baseC, r: baseR };
      ext = { c: Math.min(NCOLS - 1, baseC + maxCols - 1), r: Math.min(rows - 1, baseR + lines.length - 1) };
      markSel();
    }
    win.el.addEventListener('keydown', e => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = String(e.key).toLowerCase();
      if (k === 's') { e.preventDefault(); save(); }
      else if (k === 'c') { copySel(false); }
      else if (k === 'x') { copySel(true); }
      else if (k === 'v') { e.preventDefault(); pasteAt(); }
      else if (k === 'z') {
        if (editing || document.activeElement === fx || document.activeElement === editor) return;
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      } else if (k === 'y') {
        if (editing || document.activeElement === fx || document.activeElement === editor) return;
        e.preventDefault();
        redo();
      }
    });

    /* ---------- 文件 ---------- */
    function afterLoad(doc) {
      colW = doc.colWidths;
      rows = doc.rows;
      history.clear(); updateUndoButtons();
      sel = { c: 0, r: 0 }; ext = { c: 0, r: 0 };
      buildGrid(); setSel(0, 0);
    }
    const { newSheet, openSheet, loadSheetFile, save, saveAs, importCsv, exportCsv } = createSheetFiles({
      cells,
      getPath: () => path,
      setPath: (p) => { path = p; },
      getDirty: () => dirty,
      setDirty: (d) => { dirty = d; },
      getColW: () => colW,
      getComputed: () => computed,
      recomputeAll, fmtNum,
      onApplyLoaded: afterLoad,
      refresh: updateStatus,
      maxRows: MAXROWS, defaultRows: DEFAULT_ROWS, maxCols: NCOLS,
    });

    /* ---------- 初始化 ---------- */
    /* 单例窗口的换文件入口（资源管理器双击 / openPath 路由） */
    const offOpen = ctx.ipc.on('sheet/open', ({ path: p } = {}) => { if (p) loadSheetFile(p); });
    if (path) loadSheetFile(path);
    buildGrid();

    return {
      destroy() { offOpen(); window.removeEventListener('pointerup', endDrag); },
      async onCloseRequest() {
        if (!dirty) return false;
        const saveIt = await modal.confirm({ title: '未保存的表格', message: '是否保存并关闭？', okText: '保存并关闭', cancelText: '取消' });
        if (!saveIt) return true;
        await save();
        return false;
      },
    };
  },
};
