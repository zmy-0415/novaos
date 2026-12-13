/* 工作台 —— 命令面板（Ctrl+Shift+P）
 *
 * 对标 VSCode 的 "命令…" 输入框：列出全部动作 + 快捷键提示，模糊匹配，回车执行。
 * 有了它，工具栏按钮就不再是唯一入口，也能把新加的编辑动作直接暴露出来。
 */
import { el, escapeHtml } from '../../../system/sdk/dom.js';
import { fuzzyFilter } from './model.js';

/**
 * @param {HTMLElement} root 挂载点（.wb-root）
 * @param {object} opts { commands: () => Array<{title, hint?, run}>, placeholder }
 */
export function createPalette(root, opts) {
  const inp = el('input', { class: 'input wb-pal-in', placeholder: opts.placeholder || '输入命令名称', spellcheck: 'false' });
  const listEl = el('div', { class: 'wb-pal-list' });
  const box = el('div', { class: 'wb-pal', hidden: true }, inp, listEl);
  root.append(box);
  let rows = [];
  let picked = 0;
  let escHandler = null;

  const all = () => (typeof opts.commands === 'function' ? opts.commands() : opts.commands || []).filter(c => c && c.title);

  function render() {
    const q = inp.value.trim();
    const src = all();
    rows = q ? fuzzyFilter(q, src, c => c.title) : src;
    picked = 0;
    listEl.innerHTML = '';
    if (!rows.length) {
      listEl.append(el('div', { class: 'wb-pal-empty', text: `无匹配命令（共 ${src.length} 项）` }));
      return;
    }
    rows.forEach((c, i) => {
      const row = el('div', { class: 'wb-pal-row' + (i === picked ? ' on' : '') },
        el('span', { class: 'wb-pal-title', html: escapeHtml(c.title) }),
        el('span', { class: 'wb-pal-hint', text: c.hint || '' }));
      row.addEventListener('click', () => run(i));
      listEl.append(row);
    });
  }

  function move(d) {
    if (!rows.length) return;
    picked = (picked + d + rows.length) % rows.length;
    [...listEl.children].forEach((el2, i) => el2.classList.toggle('on', i === picked));
    const act = listEl.children[picked];
    if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
  }

  function run(i = picked) {
    const c = rows[i];
    close();
    if (c && typeof c.run === 'function') { try { c.run(); } catch (e) { console.warn('[palette]', c.title, e); } }
  }

  function close() {
    box.hidden = true;
    if (escHandler) { document.removeEventListener('keydown', escHandler, true); escHandler = null; }
  }

  function open(prefix = '>') {
    box.hidden = false;
    inp.value = prefix;
    render();
    inp.focus();
    if (prefix) { inp.setSelectionRange(inp.value.length, inp.value.length); }
    if (!escHandler) {
      escHandler = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); }
      };
      document.addEventListener('keydown', escHandler, true);
    }
  }

  inp.addEventListener('input', render);
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); run(); }
  });

  return { el: box, open, close, render };
}
