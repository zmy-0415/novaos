/* NovaOS 系统层 —— DOM 构建与通用工具（SDK 子模块）
 *
 * 分层说明：路径运算归内核（kernel/path.js）、id 生成归内核（kernel/ids.js），
 * 本文件只保留真正与 DOM 有关的构建器与格式化工具，并做一次转发。
 * 这样内核不需要 import SDK，SDK 也不会复制一份路径实现。
 */
import { uid as kernelUid } from '../../kernel/ids.js';

export { basename, dirname, joinPath, normalize, isInside } from '../../kernel/path.js';

/** DOM 构建器 el('div', {class:'x', onclick:fn, style:'...'}, child1, child2) */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}
export const h = el;

export function uid(prefix = 'n') { return kernelUid(prefix); }

export function debounce(fn, ms) {
  let t = null;
  const wrapped = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  wrapped.now = (...a) => { clearTimeout(t); fn(...a); };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}

export function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fileIconFor(node) {
  if (node.type === 'dir') return 'folder';
  if (node.mime === 'app/shortcut') return 'shortcut';
  if (node.mime?.startsWith('image/')) return 'image';
  if (node.mime === 'text/markdown' || node.name.endsWith('.md')) return 'markdown';
  if (node.mime?.startsWith('audio/')) return 'music';
  if (node.mime === 'text/html') return 'html';
  return 'file';
}
