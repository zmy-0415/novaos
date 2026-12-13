/* NovaOS 应用：轻量表格 —— 单表 + 公式（A1 引用/区域/SUM/AVG/...）+ JSON 存取 + CSV 导入导出
 * 公式引擎见 ./formula.js（递归下降，无 eval）；文件经 VFS 持久化（*.sheet.json）
 */
import { el, debounce, basename, dirname, clamp } from '../../system/sdk/dom.js';
import { pickFile } from '../../system/sdk/filepicker.js';
import { vfs } from '../../system/sdk/fs.js';
import { modal } from '../../system/sdk/modal.js';
import { notify } from '../../system/sdk/notify.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';





import { evaluateFormula, FormulaError, colName, keyOf, parseRef, toCsv, parseCsv } from './formula.js';

useStyle(import.meta.url);

const NCOLS = 26;               // A..Z
const COLW = 88, ROWH = 24, HEADW = 48, HEADH = 26;
const MAXROWS = 500;
const DEFAULT_ROWS = 60;
const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

const ferr = code => new FormulaError(code);

export default {
  id: 'sheet',
  title: '轻量表格',
  width: 860, height: 540,

  setup(ctx) {
    const { win } = ctx;
    let path = typeof ctx.args?.path === 'string' ? ctx.args.path : null;
    let dirty = false;
    let rows = DEFAULT_ROWS;
    const cells = new Map();       // 'A1' -> 原始内容（公式带 =）
    const computed = new Map();    // 'A1' -> number | string | {err}
    const cellEls = new Map();     // 'A1' -> DOM
    let sel = { c: 0, r: 0 };
    let editing = false;
    const visiting = new Set();
    let internalClip = '';

    /* ---------- UI 骨架 ---------- */
    const nameBox = el('span', { class: 'sh-name mono', text: 'A1' });
    const fx = el('input', { class: 'sh-fx mono', spellcheck: 'false', placeholder: '输入内容或 =公式（如 =SUM(A1:A9)）' });
    const grid = el('div', { class: 'sh-grid' });
    const scroll = el('div', { class: 'sh-scroll' }, grid);
    const statusEl = el('span', { class: 'sh-status hint', text: '' });

    const tbtn = (label, title, fn) => el('button', {
      class: 'btn sh-tbtn', text: label, title, tabindex: '-1',
      onclick: () => { try { fn(); } catch (e) { console.warn('[sheet]', e); } },
    });
    const toolbar = el('div', { class: 'sh-bar' },
      tbtn('新建', '新建空白表格', () => newSheet()),
      tbtn('打开', '打开 .sheet.json / .csv', () => openSheet()),
      tbtn('保存', '保存 (Ctrl+S)', () => save()),
      tbtn('另存为', '另存为…', () => saveAs()),
      el('span', { class: 'paint-sep' }),
      tbtn('导入CSV', '把 CSV 内容装入表格', () => importCsv()),
      tbtn('导出CSV', '按当前计算结果导出', () => exportCsv()),
      el('span', { class: 'paint-sep' }),
      tbtn('＋50 行', '增加行数', () => { setRows(rows + 50); }),
      el('span', { class: 'grow' }),
      el('span', { class: 'hint', text: '双击或直接输入编辑 · Enter 确认 · F2 编辑 · Ctrl+C/V 复制粘贴' }),
    );
    const fxbar = el('div', { class: 'sh-fxbar' }, nameBox, el('span', { class: 'sh-fxicon mono', text: 'fx' }), fx);

    win.body.classList.add('app-sheet');
    win.body.append(toolbar, fxbar, scroll,
      el('div', { class: 'sh-status' }, statusEl, el('span', { class: 'grow' }), el('span', { class: 'hint', text: '公式示例：=SUM(A1:A9) · =AVG(B1:B9)*2 · =IF 不支持' })));

    /* ---------- 求值 ---------- */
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

    function clampRangeKeys(a, b) {
      const A = parseRef(a), B = parseRef(b);
      if (!A || !B) throw ferr('#REF!');
      const c1 = Math.min(A.col, B.col), c2 = Math.min(Math.max(A.col, B.col), NCOLS - 1);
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

    /* ---------- 网格构建 ---------- */
    function buildGrid() {
      grid.innerHTML = '';
      cellEls.clear();
      grid.style.gridTemplateColumns = `${HEADW}px repeat(${NCOLS}, ${COLW}px)`;
      grid.style.width = `${HEADW + NCOLS * COLW}px`;
      grid.append(el('div', { class: 'sh-head sh-corner' }));
      for (let c = 0; c < NCOLS; c++) grid.append(el('div', { class: 'sh-head sh-colhead', text: colName(c) }));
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
      for (const d of cellEls.values()) d.classList.remove('sel', 'editing');
      cellEls.get(keyOf(sel.c, sel.r))?.classList.add('sel');
      nameBox.textContent = keyOf(sel.c, sel.r);
      if (!editing) fx.value = cells.get(keyOf(sel.c, sel.r)) ?? '';
      updateStatus();
    }
    function updateStatus() {
      statusEl.textContent = `${keyOf(sel.c, sel.r)} · 已填 ${cells.size} 格 · ${rows} 行 × ${NCOLS} 列${path ? ` · ${path}` : ' · 未保存'}`;
      win.setTitle(`${dirty ? '● ' : ''}${path ? basename(path) : '未命名'} — 轻量表格`);
    }
    function setSel(c, r) {
      if (editing) commitEditor(null);
      sel = { c: clamp(c, 0, NCOLS - 1), r: clamp(r, 0, rows - 1) };
      markSel();
      cellEls.get(keyOf(sel.c, sel.r))?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    function setRows(n) {
      rows = clamp(n, 20, MAXROWS);
      buildGrid();
    }

    /* ---------- 编辑器浮层 ---------- */
    const editor = el('input', { class: 'sh-editor mono' });
    editor.style.display = 'none';
    grid.append(editor);

    function openEditor(initial) {
      const key = keyOf(sel.c, sel.r);
      editing = true;
      editor.value = initial !== undefined ? initial : (cells.get(key) ?? '');
      editor.style.display = '';
      editor.style.left = `${HEADW + sel.c * COLW}px`;
      editor.style.top = `${HEADH + sel.r * ROWH}px`;
      editor.style.width = `${COLW - 2}px`;
      editor.style.height = `${ROWH - 2}px`;
      cellEls.get(key)?.classList.add('editing');
      editor.focus?.();
      try { editor.setSelectionRange(editor.value.length, editor.value.length); } catch { /* 桩环境 */ }
    }
    function commitEditor(move) {
      if (!editing) return;
      editing = false;
      const key = keyOf(sel.c, sel.r);
      const raw = String(editor.value).trim();
      if (raw === '') cells.delete(key); else cells.set(key, raw);
      editor.style.display = 'none';
      dirty = true;
      renderAll();
      if (move === 'down') setSel(sel.c, sel.r + 1);
      else if (move === 'right') setSel(sel.c + 1, sel.r);
      else markSel();
    }
    function cancelEditor() {
      editing = false;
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
    grid.addEventListener('click', e => {
      const cell = e.target?.closest?.('.sh-cell');
      if (!cell) return;
      const ref = parseRef(cell.dataset.key);
      if (ref) setSel(ref.col, ref.row);
    });
    grid.addEventListener('dblclick', e => {
      const cell = e.target?.closest?.('.sh-cell');
      if (!cell) return;
      const ref = parseRef(cell.dataset.key);
      if (ref) { sel = { c: ref.col, r: ref.row }; markSel(); openEditor(); }
    });
    grid.tabIndex = 0;
    grid.addEventListener('keydown', e => {
      if (editing) return;
      const k = e.key;
      if (k === 'ArrowUp') { e.preventDefault(); setSel(sel.c, sel.r - 1); }
      else if (k === 'ArrowDown' || k === 'Enter') { e.preventDefault(); k === 'Enter' ? openEditor() : setSel(sel.c, sel.r + 1); }
      else if (k === 'ArrowLeft') { e.preventDefault(); setSel(sel.c - 1, sel.r); }
      else if (k === 'ArrowRight') { e.preventDefault(); setSel(sel.c + 1, sel.r); }
      else if (k === 'Tab') { e.preventDefault(); setSel(sel.c + (e.shiftKey ? -1 : 1), sel.r); }
      else if (k === 'Delete' || k === 'Backspace') {
        e.preventDefault();
        cells.delete(keyOf(sel.c, sel.r));
        dirty = true;
        renderAll();
      }
      else if (k === 'F2') { e.preventDefault(); openEditor(); }
      else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openEditor(k); }
    });

    /* 公式栏 */
    fx.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const key = keyOf(sel.c, sel.r);
        const raw = String(fx.value).trim();
        if (raw === '') cells.delete(key); else cells.set(key, raw);
        dirty = true;
        renderAll();
        setSel(sel.c, Math.min(rows - 1, sel.r + 1));
      } else if (e.key === 'Escape') {
        fx.value = cells.get(keyOf(sel.c, sel.r)) ?? '';
        setSel(sel.c, sel.r);
      }
    });

    /* 复制/粘贴（内部剪贴板优先，系统剪贴板兜底；TSV 支持块粘贴） */
    function copySel(cut = false) {
      const key = keyOf(sel.c, sel.r);
      internalClip = cells.get(key) ?? '';
      try { navigator.clipboard?.writeText?.(internalClip)?.catch?.(() => { }); } catch { /* 无权限 */ }
      if (cut) { cells.delete(key); dirty = true; renderAll(); }
    }
    async function pasteAt() {
      let text = internalClip;
      try { const t = await navigator.clipboard?.readText?.(); if (t) text = t; } catch { /* 无权限 */ }
      if (!text) return;
      const lines = String(text).replace(/\r/g, '').split('\n');
      while (lines.length && lines[lines.length - 1] === '') lines.pop();
      const need = sel.r + lines.length;
      if (need > rows) setRows(need);
      for (let i = 0; i < lines.length; i++) {
        const parts = lines[i].split('\t');
        for (let j = 0; j < parts.length; j++) {
          const c = sel.c + j;
          if (c >= NCOLS) break;
          const raw = parts[j].trim();
          const key = keyOf(c, sel.r + i);
          if (raw === '') cells.delete(key); else cells.set(key, raw);
        }
      }
      dirty = true;
      renderAll();
    }
    win.el.addEventListener('keydown', e => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = String(e.key).toLowerCase();
      if (k === 's') { e.preventDefault(); save(); }
      else if (k === 'c') { copySel(false); }
      else if (k === 'x') { copySel(true); }
      else if (k === 'v') { e.preventDefault(); pasteAt(); }
    });

    /* ---------- 文件 ---------- */
    const defaultFile = () => path || `${users.homeOf()}/文档/未命名.sheet.json`;

    async function newSheet() {
      if (dirty) {
        const go = await modal.confirm({ title: '新建表格', message: '当前表格尚未保存，确定放弃吗？', okText: '放弃', danger: true });
        if (!go) return;
      }
      cells.clear(); path = null; dirty = false;
      setRows(DEFAULT_ROWS); setSel(0, 0);
    }
    async function openSheet() {
      const p = await pickFile({ title: '打开表格', accept: ['.sheet.json', '.csv', 'json'], startDir: dirname(defaultFile()) });
      if (!p) return;
      await loadSheetFile(p);
    }
    /** 从路径载入（「打开」与资源管理器双击共用） */
    async function loadSheetFile(p) {
      try {
        const text = await vfs.read(p);
        if (/\.csv$/i.test(p)) { loadCsvText(text); path = null; }
        else { loadJsonText(text); path = p; }
        dirty = false;
        updateStatus();
      } catch (e) { modal.alert({ title: '打开失败', message: String(e?.message || e) }); }
    }
    function loadJsonText(text) {
      const data = JSON.parse(text);
      const src = data?.cells && typeof data.cells === 'object' ? data.cells : data;
      cells.clear();
      for (const [k, v] of Object.entries(src || {})) {
        if (parseRef(k) && v != null && String(v).trim() !== '') cells.set(k, String(v));
      }
      const maxRow = [...cells.keys()].reduce((m, k) => Math.max(m, parseRef(k).row + 1), 0);
      rows = clamp(Math.max(DEFAULT_ROWS, maxRow + 10), 20, MAXROWS);
      buildGrid(); setSel(0, 0);
    }
    function loadCsvText(text) {
      const rowsCsv = parseCsv(text);
      cells.clear();
      rowsCsv.forEach((row, r) => row.forEach((v, c) => {
        if (c >= NCOLS || r >= MAXROWS) return;
        if (v == null || String(v).trim() === '') return;
        cells.set(keyOf(c, r), String(v).trim());
      }));
      const maxRow = Math.min(MAXROWS, rowsCsv.length + 10);
      rows = clamp(Math.max(DEFAULT_ROWS, maxRow), 20, MAXROWS);
      buildGrid(); setSel(0, 0);
    }
    async function save() {
      let p = path;
      if (!p) {
        p = await modal.prompt({ title: '保存表格', label: '保存到（VFS 路径）', value: `${users.homeOf()}/文档/未命名.sheet.json` });
        if (!p) return;
      }
      try {
        await vfs.ensureDir(dirname(p));
        await vfs.write(p, JSON.stringify({ kind: 'nova-sheet', version: 1, cells: Object.fromEntries([...cells.entries()].sort()) }), { mime: 'application/json' });
        path = p; dirty = false;
        updateStatus();
        notify.push({ title: '已保存', body: p, icon: 'save', source: '轻量表格' });
      } catch (e) { modal.alert({ title: '保存失败', message: String(e?.message || e) }); }
    }
    async function saveAs() {
      const p = await modal.prompt({ title: '另存为', label: '新路径', value: defaultFile() });
      if (!p) return;
      path = p;
      await save();
    }
    async function importCsv() {
      const p = await modal.prompt({ title: '导入 CSV', label: 'CSV 文件路径', value: `${users.homeOf()}/下载/数据.csv`, required: false });
      if (!p) return;
      try { loadCsvText(await vfs.read(p)); dirty = true; }
      catch (e) { modal.alert({ title: '导入失败', message: String(e?.message || e) }); }
    }
    function exportCsv() {
      recomputeAll();
      let maxR = 0, maxC = 0;
      for (const k of cells.keys()) { const r = parseRef(k); maxR = Math.max(maxR, r.row); maxC = Math.max(maxC, r.col); }
      const table = [];
      for (let r = 0; r <= maxR; r++) {
        const row = [];
        for (let c = 0; c <= maxC; c++) {
          const v = computed.get(keyOf(c, r));
          row.push(v == null ? '' : typeof v === 'object' ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(typeof v === 'number' ? fmtNum(v) : v));
        }
        table.push(row);
      }
      const csv = toCsv(table);
      const a = document.createElement('a');
      a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent('\ufeff' + csv);
      a.download = (path ? basename(path).replace(/\.sheet\.json$/i, '') : '未命名') + '.csv';
      document.body.append(a); a.click(); a.remove();
    }

    /* ---------- 初始化 ---------- */
    /* 单例窗口的换文件入口（资源管理器双击 / openPath 路由） */
    const offOpen = ctx.ipc.on('sheet/open', ({ path: p } = {}) => { if (p) loadSheetFile(p); });
    if (path) loadSheetFile(path);
    buildGrid();

    return {
      destroy() { offOpen(); },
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
