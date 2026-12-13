/* NovaOS 开发者工具箱 —— 共享 UI 组件（零依赖）
 * 所有工具模块统一从这里取部件，保证外观与行为一致。
 * 纯算法逻辑请放 lib/*.js（必须可在 node 中 import，不碰 DOM），本文件只负责 DOM。
 */
import { clipboard } from '../../system/sdk/clipboard.js';
import { el } from '../../system/sdk/dom.js';
import { notify } from '../../system/sdk/notify.js';

export { el };

/** 多行文本域 */
export function ta(placeholder = '', cls = '') {
  return el('textarea', { class: 'dev-ta ' + cls, placeholder, spellcheck: false });
}

/** 单行输入框（attrs 透传，class 自动加 dev-input） */
export function inp(attrs = {}) {
  const { class: cls, ...rest } = attrs;
  return el('input', { class: 'dev-input ' + (cls || ''), ...rest });
}

/** 下拉框：options = [[value, label], ...] */
export function sel(options, attrs = {}) {
  const { class: cls, ...rest } = attrs;
  return el('select', { class: 'dev-input ' + (cls || ''), ...rest },
    ...options.map(([v, l]) => el('option', { value: v, text: l })));
}

/** 横向工具行 */
export function row(...kids) { return el('div', { class: 'dev-row' }, ...kids); }

/** 占满剩余高度的横向工具行（输入/输出双栏） */
export function mainRow(...kids) { return el('div', { class: 'dev-row dev-main' }, ...kids); }

/** 按钮 */
export function btn(label, primary, onclick) {
  return el('button', { class: 'btn' + (primary ? ' primary' : ''), text: label, onclick });
}

/** 工具标题 + 说明 */
export function head(title, desc) {
  return el('div', { class: 'dev-head' },
    el('div', { class: 'dev-title', text: title }),
    desc ? el('div', { class: 'hint', text: desc }) : null);
}

/** 提示行 */
export function hint(text, cls = '') { return el('div', { class: 'hint ' + cls, text }); }

/** 复制并通知 */
export async function copy(text) {
  if (text == null || text === '') return;
  await clipboard.writeText(String(text));
  const s = String(text);
  notify.push({ title: '已复制', body: s.slice(0, 60) + (s.length > 60 ? '…' : ''), icon: 'copy', source: '开发者工具箱' });
}

/** 复选框 */
export function check(label, checked, onchange) {
  const box = el('input', { type: 'checkbox', checked: checked || false });
  box.addEventListener('change', () => onchange?.(box.checked));
  return el('label', { class: 'dev-check' }, box, el('span', { text: label }));
}

/** 分段按钮组：items = [[id, label], ...]，返回容器与 set(id) 方法 */
export function seg(items, initial, onchange) {
  const wrap = el('div', { class: 'dev-seg' });
  let cur = initial;
  const btns = items.map(([id, label]) => {
    const b = el('button', { class: 'btn mini' + (id === initial ? ' primary' : ''), text: label, onclick: () => set(id) });
    return [id, b];
  });
  function set(id) {
    cur = id;
    for (const [k, b] of btns) b.classList.toggle('primary', k === id);
    onchange?.(id);
  }
  wrap.append(...btns.map(b => b[1]));
  return { el: wrap, set, get value() { return cur; } };
}

/** 只读输出域 */
export function outTA(placeholder = '结果') { return ta(placeholder, 'grow out'); }

/** 转义 HTML（复用全局工具） */
export { escapeHtml as esc } from '../../system/sdk/index.js';