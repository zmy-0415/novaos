/* 日志检视器 —— 表格页签（工具条 + 分页渲染 + 导出）
 *
 * 解析与统计在 table.js（纯函数），HTML/摘要文案在 tablerender.js，
 * 本模块只管本页签的 DOM、事件与分页状态。换文件时 tbl 由 app.js 整体重置。
 */
import { el, escapeHtml, basename, dirname, joinPath, debounce } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';
import { icon } from '../../../system/sdk/icons.js';
import { modal } from '../../../system/sdk/modal.js';
import { toCsv, toJson, parseTable, guessDelimiter } from './table.js';
import { viewIndices, autoWidths, tableHtml, emptyText, infoText, footText } from './tablerender.js';
import { TABLE_PAGE } from './consts.js';

/**
 * @param {{tbl:object, src:object, loader:object, copyText:Function, setSummary:Function, notify:object}} ctx
 *   tbl   分页/排序/列过滤状态
 *   src   loader.state（path/binary）
 */
export function createTablePane({ tbl, src, loader, copyText, setSummary, notify }) {
  const g = el('input', { class: 'input lv-q', placeholder: '全局搜索（任一列包含）', spellcheck: 'false' });
  const selDelim = el('select', { class: 'input lv-sel', title: '分隔符（仅 CSV/TSV 有效）' },
    el('option', { value: '', text: '分隔符：自动' }),
    el('option', { value: ',', text: '逗号 ,' }),
    el('option', { value: ';', text: '分号 ;' }),
    el('option', { value: '\t', text: '制表符 Tab' }));
  const btnCsv = el('button', { class: 'btn lv-btn', html: `${icon('save', 13)}<span>导出 CSV</span>` });
  const btnJson = el('button', { class: 'btn lv-btn', html: `${icon('save', 13)}<span>导出 JSON</span>` });
  const btnCopy = el('button', { class: 'btn lv-btn', html: `${icon('clipboard', 13)}<span>复制为 CSV</span>` });
  const info = el('span', { class: 'hint lv-tinfo' });
  const btnMore = el('button', { class: 'btn lv-btn lv-more', text: '加载更多', style: { display: 'none' } });
  const scroll = el('div', { class: 'lv-table-scroll' });
  const foot = el('div', { class: 'lv-foot hint' });
  const root = el('div', { class: 'lv-pane lv-pane-table', style: { display: 'none' } },
    el('div', { class: 'lv-tools row' }, g, selDelim, el('span', { class: 'grow' }), btnCopy, btnCsv, btnJson),
    el('div', { class: 'lv-tools row lv-tools-2' }, info, el('span', { class: 'grow' }), btnMore),
    scroll, foot);

  const commit = debounce(() => { tbl.global = g.value; tbl.shown = TABLE_PAGE; render(); }, 220);
  g.addEventListener('input', commit);
  g.addEventListener('keydown', e => { if (e.key === 'Enter') commit.now(); });
  selDelim.addEventListener('change', () => { tbl.loaded = false; tbl.model = null; ensure(); });
  btnMore.addEventListener('click', () => { tbl.shown += TABLE_PAGE; render(true); });
  btnCsv.addEventListener('click', () => exportAs('csv'));
  btnJson.addEventListener('click', () => exportAs('json'));
  btnCopy.addEventListener('click', () => {
    const m = tbl.model;
    if (!m?.headers?.length) return;
    copyText(toCsv(view().map(i => m.rows[i]), m.headers));
  });

  /** 过滤 + 排序后的行下标 */
  function view() { return viewIndices(tbl.model, { global: tbl.global, columns: tbl.colQ, sort: tbl.sort }); }

  function render(keepTop) {
    const m = tbl.model;
    if (!m) { scroll.innerHTML = `<div class="lv-empty hint">${emptyText(src.binary, src.path)}</div>`; foot.textContent = ''; return; }
    if (m.error) { scroll.innerHTML = `<div class="lv-empty hint err">${escapeHtml(m.error)}</div>`; foot.textContent = ''; return; }
    const idx = view();
    const limit = Math.min(idx.length, tbl.shown);
    const slice = idx.slice(0, limit);
    const widths = autoWidths(m.headers, slice.map(i => m.rows[i]));
    const prev = scroll.scrollTop;
    scroll.innerHTML = tableHtml({ model: m, slice, widths, sort: tbl.sort, colQ: tbl.colQ });
    if (keepTop) scroll.scrollTop = prev;
    for (const th of scroll.querySelectorAll('.lv-th')) {
      if (!th.dataset.c) continue;
      th.addEventListener('click', () => {
        const c = Number(th.dataset.c);
        if (tbl.sort.col === c) tbl.sort.dir = -tbl.sort.dir;
        else { tbl.sort.col = c; tbl.sort.dir = 1; }
        render();
      });
    }
    for (const inp of scroll.querySelectorAll('.lv-tfin')) {
      inp.addEventListener('change', () => setCol(inp));
      inp.addEventListener('input', debounce(() => setCol(inp), 260));
    }
    btnMore.style.display = idx.length > limit ? '' : 'none';
    btnMore.textContent = `加载更多（还有 ${(idx.length - limit).toLocaleString()} 行）`;
    info.textContent = infoText(m, limit, idx.length);
    renderFoot(idx);
  }

  function setCol(inp) {
    const c = Number(inp.dataset.c);
    const v = inp.value.trim();
    if (v) tbl.colQ[c] = v; else delete tbl.colQ[c];
    tbl.shown = TABLE_PAGE;
    render();
  }

  function renderFoot(idx) {
    const m = tbl.model;
    if (!m) return;
    foot.textContent = footText(m, idx);
  }

  async function exportAs(kind) {
    const m = tbl.model;
    if (!m?.headers?.length) return modal.alert({ title: '导出', message: '当前没有可导出的表格数据。' });
    const idx = view();
    const rows = idx.map(i => m.rows[i]);
    const base = basename(src.path).replace(/\.[^.]+$/, '');
    const target = joinPath(dirname(src.path), `${base}-export.${kind}`);
    const body = kind === 'csv' ? `${toCsv(rows, m.headers)}\n` : `${toJson(m.headers, rows)}\n`;
    try {
      await vfs.write(target, body, { mime: kind === 'csv' ? 'text/csv' : 'application/json' });
      setSummary(`已导出 ${rows.length} 行 → ${target}`);
      notify?.push({ title: '表格已导出', body: `${basename(target)}（${rows.length} 行）`, icon: 'save' });
    } catch (e) { modal.alert({ title: '导出失败', message: e.message }); }
  }

  async function ensure() {
    if (tbl.loaded || !src.path) return render();
    tbl.loaded = true;
    if (src.binary) { tbl.model = null; return render(); }
    try {
      const body = await loader.readBody(src.path);
      const picked = selDelim.value || (guessDelimiter(body.text));
      const kind = /^(ndjson|jsonl)$/i.test((/\.([a-z0-9]+)$/i.exec(src.path) || [])[1] || '') ? 'ndjson' : undefined;
      tbl.model = parseTable(body.text, { name: src.path, kind, delimiter: picked });
      if (tbl.model.error) notify?.push({ title: '表格解析失败', body: tbl.model.error, icon: 'alert' });
    } catch (e) {
      tbl.model = { headers: [], rows: [], kind: 'csv', warnings: [], error: e.message };
    }
    render();
  }

  return { root, ensure, render: () => render() };
}
