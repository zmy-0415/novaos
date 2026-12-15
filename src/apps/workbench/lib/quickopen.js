/* Ctrl+P quick open — project file index + @ symbols + keyboard navigation. */
import { basename, dirname, el, escapeHtml } from '../../../system/sdk/dom.js';
import { icon } from '../../../system/sdk/icons.js';
import { collectSymbols, SYMBOL_MARK } from '../../../system/sdk/symbols.js';
import { fuzzyFilter } from './model.js';

/**
 * @param {object} deps
 * @param {HTMLElement} deps.root
 * @param {() => string} deps.getRoot
 * @param {{ensure:(force?:boolean)=>Promise<any>}} deps.index project index
 * @param {() => string[]} deps.getOpenPaths
 * @param {(path:string, opts?:{line?:number})=>void} deps.openFile
 */
export function createQuickOpen({ root, getRoot, index, getOpenPaths, openFile }) {
  let openUi = null;

  function open(prefix = '') {
    if (openUi) { openUi.focus(); return; }
    const inp = el('input', { class: 'input wb-qo-inp', placeholder: '按文件名跳转；输入 @ 搜索项目符号；↑↓ 选择，Enter 打开', spellcheck: 'false' });
    inp.value = prefix || '';
    const listBox = el('div', { class: 'wb-qo-list' });
    const foot = el('div', { class: 'wb-qo-foot' });
    const pop = el('div', { class: 'wb-qo' }, inp, listBox, foot);
    let rows = [];
    let selected = 0;
    let token = 0;
    const close = () => {
      pop.remove();
      document.removeEventListener('keydown', esc, true);
      if (openUi) openUi = null;
    };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } };
    const choose = (i = selected) => {
      const r = rows[i];
      if (!r) return;
      const line = r.line || 0;
      close();
      openFile(r.path, { line });
    };
    const paintSelection = () => {
      [...listBox.children].forEach((n, i) => n.classList.toggle('on', i === selected));
      const node = listBox.children[selected];
      if (node && node.scrollIntoView) node.scrollIntoView({ block: 'nearest' });
    };
    const move = (d) => {
      if (!rows.length) return;
      selected = (selected + d + rows.length) % rows.length;
      paintSelection();
    };
    const addRow = (content, opts = {}) => {
      const row = el('div', { class: 'wb-qo-row' }, ...content);
      if (opts.title) row.title = opts.title;
      row.addEventListener('click', () => choose(rows.indexOf(opts.item)));
      listBox.append(row);
    };
    const render = async () => {
      const my = ++token;
      const raw = inp.value.trim();
      const symbolMode = raw.startsWith('@');
      const q = (symbolMode ? raw.slice(1) : raw).trim();
      rows = []; selected = 0;
      listBox.innerHTML = '';
      if (symbolMode) {
        if (!q) { foot.textContent = '输入 @ 符号名，例如 @main 或 @App'; return; }
        listBox.append(el('div', { class: 'wb-qo-empty', text: '正在检索项目符号…' }));
        const all = await collectSymbols(getRoot(), { limit: 1500 });
        if (my !== token) return;
        listBox.innerHTML = '';
        rows = fuzzyFilter(q, all, r => r.name).slice(0, 16);
        if (!rows.length) { listBox.append(el('div', { class: 'wb-qo-empty', text: '没有匹配的符号。' })); foot.textContent = `已扫描 ${all.length} 个符号`; return; }
        rows.forEach((r) => addRow([
          el('span', { class: 'wb-qo-kind', text: SYMBOL_MARK[r.kind] || r.kind }),
          el('span', { class: 'wb-qo-name', text: r.name }),
          el('span', { class: 'wb-qo-dir', text: `${dirname(r.path)}:${r.line}` }),
        ], { item: r, title: r.sig }));
        foot.textContent = `${rows.length} 个匹配 · 共扫描 ${all.length} 个符号 · ↑↓ 选择 · Enter 打开`;
        paintSelection();
        return;
      }
      if (!q) {
        const seen = new Set();
        rows = getOpenPaths().filter(p => { if (seen.has(p)) return false; seen.add(p); return true; }).slice(0, 10).map(p => ({ path: p, name: basename(p), line: 0 }));
        if (rows.length) {
          rows.forEach((r) => addRow([
            el('span', { class: 'wb-qo-kind', html: icon('file', 13) }),
            el('span', { class: 'wb-qo-name', text: r.name }),
            el('span', { class: 'wb-qo-dir', text: dirname(r.path) }),
          ], { item: r, title: r.path }));
          paintSelection();
          foot.textContent = '已打开的文件 · 继续输入以检索整个项目 · @ 搜索符号 · Ctrl+P 打开';
        } else {
          listBox.append(el('div', { class: 'wb-qo-empty', text: '输入文件名开始检索整个项目；输入 @ 搜索符号。' }));
          foot.textContent = '项目文件索引用作 Ctrl+P 的数据源';
        }
        void index.ensure().then(() => { if (my === token && !inp.value.trim()) foot.textContent = `项目索引就绪 · ${index.files.length} 个文件 · 输入文件名，@ 搜索符号`; });
        return;
      }
      listBox.append(el('div', { class: 'wb-qo-empty', text: '正在索引项目文件…' }));
      foot.textContent = '首次打开会扫描项目目录（跳过 node_modules、.git、构建目录）';
      const st = await index.ensure();
      if (my !== token) return;
      listBox.innerHTML = '';
      if (st.error) { listBox.append(el('div', { class: 'wb-qo-empty', text: '索引失败：' + st.error })); return; }
      rows = fuzzyFilter(q, st.files, f => f.rel).slice(0, 16);
      if (!rows.length) { listBox.append(el('div', { class: 'wb-qo-empty', text: `没有匹配文件（索引了 ${st.files.length} 个文件）。` })); }
      rows.forEach((r) => { const relDir = dirname(r.rel); addRow([
        el('span', { class: 'wb-qo-kind', html: icon('file', 13) }),
        el('span', { class: 'wb-qo-name', text: r.name }),
        el('span', { class: 'wb-qo-dir', text: relDir === '/' || relDir === '.' ? r.rel : relDir }),
      ], { item: r, title: r.rel }); });
      foot.textContent = `${st.files.length} 个项目文件${st.truncated ? '（已达上限，可先筛选）' : ''} · ${rows.length} 个匹配 · ↑↓ 选择 · Enter 打开`;
      paintSelection();
    };
    inp.addEventListener('input', render);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(); }
    });
    document.addEventListener('keydown', esc, true);
    root.append(pop);
    openUi = { focus: () => inp.focus(), close };
    inp.focus();
    if (inp.value) inp.setSelectionRange(inp.value.length, inp.value.length);
    void render();
  }

  return { open };
}
