/* 日志检视器 —— 日志页签（工具条 + 行渲染 + 跟随增量）
 *
 * 状态全部通过 ctx 注入：st（查询/级别/视图开关）、src（loader 的读取状态）、
 * loader（重建缓冲/跟随开关）；复制、状态栏、编辑器打开等动作由 app.js 提供，
 * 这样本模块只关心本页签的 DOM 与渲染，不再把 app.js 撑大。
 */
import { el, basename, dirname, joinPath, debounce } from '../../../system/sdk/dom.js';
import { openPath } from '../../../system/sdk/fileops.js';
import { vfs } from '../../../system/sdk/fs.js';
import { icon } from '../../../system/sdk/icons.js';
import { showMenu } from '../../../system/sdk/menu.js';
import { modal } from '../../../system/sdk/modal.js';
import { settings } from '../../../system/sdk/settings.js';
import { LEVEL_LABEL } from './level.js';
import { pushHistory } from './filter.js';
import { compileQuery, passRow, selectRows, linesOf, capRows, countLevels, toggleLevel, onlyLevel, clearLevels } from './query.js';
import { rowHtml, emptyText, levelChips, footText, appendFoot, pillText } from './logrender.js';
import { ROW_OPTIONS, FOLLOW_OPTIONS, RENDER_CAP, SK } from './consts.js';

/**
 * @param {object} ctx
 *   st       UI 状态（query/regex/levelOn/view/tab）
 *   src      loader.state（rows/firstNo/tail/follow/followMs/path/binary/destroyed）
 *   loader   createLoader 实例（setMaxLines/startFollow/stopFollow）
 *   load     重新打开文件（path, {reason}）
 *   setFont  调整字号
 *   copyText 写剪贴板
 *   setSummary / notify  状态栏与通知
 */
export function createLogPane({ st, src, loader, load, setFont, copyText, setSummary, notify }) {
  let paused = false;    // 用户上滚后暂停自动跟到底部
  let pending = 0;       // 暂停期间累计的新行数

  const selRows = el('select', { class: 'input lv-sel', title: '初次加载并保留的行数' },
    ...ROW_OPTIONS.map(n => el('option', { value: String(n), text: `末尾 ${n} 行` })));
  selRows.value = String(src.tail.maxLines);
  selRows.addEventListener('change', () => {
    const n = Number(selRows.value) || 500;
    settings.set(SK.lines, n);
    if (loader.setMaxLines(n)) render(); else if (src.path) load(src.path);
  });

  const swFollow = el('span', { class: 'switch lv-switch' });
  const btnFollow = el('button', { class: 'btn lv-btn lv-follow', title: '跟随模式：定时轮询增量（类似 tail -f）' }, swFollow, el('span', { text: '跟随' }));
  btnFollow.addEventListener('click', () => {
    src.follow = !src.follow;
    swFollow.classList.toggle('on', src.follow);
    btnFollow.classList.toggle('on', src.follow);
    if (src.follow) loader.startFollow(); else loader.stopFollow();
  });
  const selEvery = el('select', { class: 'input lv-sel', title: '轮询间隔' },
    ...FOLLOW_OPTIONS.map(ms => el('option', { value: String(ms), text: `${ms} ms` })));
  selEvery.value = String(src.followMs);
  selEvery.addEventListener('change', () => {
    src.followMs = Number(selEvery.value) || 1000;
    settings.set(SK.followMs, src.followMs);
    if (src.follow) loader.startFollow();
  });

  const q = el('input', { class: 'input lv-q', placeholder: '过滤：关键字  -排除  空格分隔多条件', spellcheck: 'false' });
  const btnRe = el('button', { class: 'btn lv-btn lv-mini', title: '把过滤条件当正则', text: '.*' });
  const btnHist = el('button', { class: 'btn lv-btn lv-mini', title: '过滤历史', html: icon('more-h', 13) });
  const btnClear = el('button', { class: 'btn lv-btn lv-mini', title: '清空过滤', html: icon('x', 12) });
  const commit = debounce(() => { st.query = q.value; saveHist(); render(); }, 200);
  q.addEventListener('input', commit);
  q.addEventListener('keydown', e => {
    if (e.key === 'Enter') { commit.now(); saveHist(); }
    else if (e.key === 'Escape') { q.value = ''; commit.now(); }
  });
  btnRe.addEventListener('click', () => { st.regex = !st.regex; btnRe.classList.toggle('on', st.regex); render(); });
  btnClear.addEventListener('click', () => { q.value = ''; st.levelOn = clearLevels(); commit.now(); });
  btnHist.addEventListener('click', e => {
    const hist = settings.get(SK.filterHistory, []) || [];
    if (!hist.length) return modal.alert({ title: '过滤历史', message: '还没有记录。在过滤框按 Enter 会记住条件。' });
    const r = e.currentTarget.getBoundingClientRect();
    showMenu(r.left, r.bottom + 4, hist.map(h => ({ label: h, icon: 'search', action: () => { q.value = h; commit.now(); } })));
  });
  function saveHist() {
    const v = q.value.trim();
    if (!v) return;
    settings.set(SK.filterHistory, pushHistory(settings.get(SK.filterHistory, []), v, 12));
  }

  const tgl = (label, key, store, title) => {
    const b = el('button', { class: 'btn lv-btn lv-mini', text: label, title });
    b.classList.toggle('on', !!st.view[key]);
    b.addEventListener('click', () => {
      st.view[key] = !st.view[key];
      b.classList.toggle('on', st.view[key]);
      settings.set(store, st.view[key]);
      syncView();
      render();
    });
    return b;
  };
  const btnNo = tgl('行号', 'lineNo', SK.lineNo, '显示行号');
  const btnDelta = tgl('时间增量', 'delta', SK.timeDelta, '显示与上一行的时间间隔');
  const btnWrap = tgl('自动换行', 'wrap', SK.wrap, '长行是否折行');
  const btnFontDn = el('button', { class: 'btn lv-btn lv-mini', title: '缩小字号', text: 'A−', onclick: () => setFont(st.view.font - 1) });
  const btnFontUp = el('button', { class: 'btn lv-btn lv-mini', title: '放大字号', text: 'A+', onclick: () => setFont(st.view.font + 1) });
  const btnCopy = el('button', { class: 'btn lv-btn', title: '复制当前视图全部行', html: `${icon('copy', 13)}<span>复制</span>`, onclick: () => copyText(viewLines().join('\n')) });
  const btnExport = el('button', { class: 'btn lv-btn', title: '把当前过滤结果写到同目录 <原名>-filtered.log', html: `${icon('save', 13)}<span>导出</span>`, onclick: () => exportLog() });
  const btnEdit = el('button', { class: 'btn lv-btn', title: '在文本编辑器中打开', html: icon('external', 13) });
  btnEdit.addEventListener('click', () => { if (src.path) openPath(src.path); });

  const stats = el('div', { class: 'lv-stats row' });
  const rowsEl = el('div', { class: 'lv-log-rows' });
  const pill = el('button', { class: 'lv-pill', text: '↓ 回到底部', style: { display: 'none' } });
  pill.addEventListener('click', () => { paused = false; pending = 0; render(); });
  const bodyEl = el('div', { class: 'lv-log-scroll' }, rowsEl, pill);
  const foot = el('div', { class: 'lv-foot hint' });
  const root = el('div', { class: 'lv-pane lv-pane-log' },
    el('div', { class: 'lv-tools row' }, selRows, btnFollow, selEvery, el('span', { class: 'lv-sep' }), q, btnRe, btnHist, btnClear,
      el('span', { class: 'grow' }), btnNo, btnDelta, btnWrap, btnFontDn, btnFontUp),
    el('div', { class: 'lv-tools row lv-tools-2' }, stats, el('span', { class: 'grow' }), btnCopy, btnExport, btnEdit),
    bodyEl, foot);

  syncView();
  bodyEl.addEventListener('scroll', () => {
    const atBottom = bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 24;
    if (atBottom) {
      if (paused || pending) { paused = false; pending = 0; render(); }
      return;
    }
    paused = true;
    pill.style.display = pending ? '' : 'none';
  });
  /* 右键：复制单行 / 按该行内容过滤 / 按级别过滤 */
  rowsEl.addEventListener('contextmenu', e => {
    const row = e.target.closest?.('.lv-row');
    if (!row) return;
    e.preventDefault();
    const text = row.querySelector('.lv-text')?.textContent ?? '';
    showMenu(e.clientX, e.clientY, [
      { label: '复制该行', icon: 'copy', action: () => copyText(text) },
      { label: '以该行内容过滤', icon: 'search', action: () => { q.value = text.trim().slice(0, 120); commit.now(); } },
      { sep: true },
      ...(row.dataset.lv && row.dataset.lv !== 'none'
        ? [{ label: `只看 ${LEVEL_LABEL[row.dataset.lv] || row.dataset.lv}`, icon: 'sort', action: () => { st.levelOn = onlyLevel(row.dataset.lv); render(); } }]
        : []),
      { label: '复制当前视图', icon: 'clipboard', action: () => copyText(viewLines().join('\n')) },
    ]);
  });

  /** 当前过滤后的行（含原始行号），只在已加载行上计算 */
  function viewRows() { return selectRows(src.rows, src.firstNo, compileQuery(st.query, st.regex), st.levelOn); }
  function viewLines() { return linesOf(viewRows()); }

  function renderStats(counts) {
    stats.innerHTML = '';
    for (const c of levelChips(counts, st.levelOn)) {
      stats.append(el('button', {
        class: `lv-chip lv-chip-${c.cls} ${c.on ? 'on' : ''}`,
        text: `${c.label} ${c.n}`,
        title: c.title,
        onclick: () => { st.levelOn = toggleLevel(st.levelOn, c.id); render(); },
      }));
    }
  }

  function render() {
    if (src.destroyed) return;
    const hit = compileQuery(st.query, st.regex);
    const all = selectRows(src.rows, src.firstNo, hit, st.levelOn);
    const drawn = capRows(all, RENDER_CAP);
    renderStats(countLevels(src.rows));
    rowsEl.innerHTML = drawn.length
      ? drawn.map(v => rowHtml(v, hit, st.view)).join('')
      : `<div class="lv-empty hint">${emptyText(src.path, st.query)}</div>`;
    foot.textContent = footText({
      buffered: src.rows.length, hits: all.length, drawn: drawn.length,
      dropped: src.tail.dropped, followMs: src.follow ? src.followMs : 0, error: hit.error,
    });
    pill.style.display = pending ? '' : 'none';
    pill.textContent = pillText(pending);
    if (!paused) bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  /** 跟随增量：只追加新行 DOM，用户上滚时改为计数提示 */
  function onAppend(count) {
    if (st.tab !== 'log') { pending += count; return; }
    const atBottom = bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 24;
    if (paused || !atBottom) { paused = true; pending += count; pill.style.display = ''; pill.textContent = pillText(pending); return; }
    const hit = compileQuery(st.query, st.regex);
    const fresh = src.rows.slice(-count);
    const startNo = src.firstNo + src.rows.length - count;
    let html = '';
    let drawnCount = 0;
    fresh.forEach((r, i) => {
      if (!passRow(r, hit, st.levelOn)) return;
      html += rowHtml({ no: startNo + i, row: r }, hit, st.view);
      drawnCount++;
    });
    if (drawnCount) {
      if (rowsEl.querySelector('.lv-empty')) rowsEl.innerHTML = '';
      rowsEl.insertAdjacentHTML('beforeend', html);
      while (rowsEl.childElementCount > RENDER_CAP) rowsEl.firstElementChild.remove();
      bodyEl.scrollTop = bodyEl.scrollHeight;
    }
    const all = viewRows();
    renderStats(countLevels(src.rows));
    foot.textContent = appendFoot({
      buffered: src.rows.length, hits: all.length, drawn: rowsEl.childElementCount,
      dropped: src.tail.dropped, followMs: src.followMs,
    });
  }

  async function exportLog() {
    if (!src.path) return modal.alert({ title: '导出', message: '请先打开文件。' });
    const lines = viewLines();
    if (!lines.length) return modal.alert({ title: '导出', message: '当前视图没有行可导出。' });
    const ext = (/\.([a-z0-9]+)$/i.exec(src.path) || [])[1] || 'log';
    const target = joinPath(dirname(src.path), `${basename(src.path).replace(/\.[^.]+$/, '')}-filtered.${ext}`);
    try {
      await vfs.write(target, `${lines.join('\n')}\n`, { mime: 'text/plain' });
      setSummary(`已导出 ${lines.length} 行 → ${target}`);
      notify?.push({ title: '已导出过滤结果', body: target, icon: 'save' });
    } catch (e) { modal.alert({ title: '导出失败', message: e.message }); }
  }

  function syncView() {
    root.classList.toggle('lv-wrap', st.view.wrap);
    root.classList.toggle('lv-nonl', !st.view.lineNo);
    root.classList.toggle('lv-ndelta', !st.view.delta);
  }

  function reset() { rowsEl.innerHTML = ''; foot.textContent = ''; stats.innerHTML = ''; }

  return { root, render, onAppend, reset, syncView, focusQuery: () => q.focus() };
}
