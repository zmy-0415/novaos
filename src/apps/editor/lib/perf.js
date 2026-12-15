/* 编辑器输入性能辅助：合并状态刷新 / 延迟整篇高亮 / 只更新活动标签脏点。 */
import { el } from '../../../system/sdk/dom.js';

/** 输入时只更新活动标签的脏点，不重建整个标签栏。 */
export function updateTabIndicator({ tabsEl, tabs, tab, isDirty, nameOf }) {
  if (!tab) return;
  const idx = tabs.findIndex(x => x.id === tab.id);
  const node = idx >= 0 ? tabsEl.children[idx] : null;
  if (!node) return;
  const dot = node.querySelector('.ed-tab-dot');
  const dirty = isDirty(tab);
  if (dirty && !dot) {
    const span = el('span', { class: 'ed-tab-dot', text: '●', title: '未保存' });
    const close = node.querySelector('.ed-tab-x');
    if (close) node.insertBefore(span, close); else node.append(span);
  } else if (!dirty && dot) dot.remove();
  node.title = tab.path || nameOf(tab);
}

/**
 * 行号/状态栏/标题合并到一帧；语法高亮合并输入停顿后再重算（大文件更久）。
 * 输入期间给 body 加 ed-typing，让 textarea 直接显示纯文本，避免等待 overlay 高亮。
 */
export function createTypingScheduler({ body, getLength, onPaint, onHighlight }) {
  let hlTimer = 0, paintRaf = 0;
  function schedulePaint() {
    if (paintRaf) return;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb) => setTimeout(cb, 16);
    paintRaf = raf(() => { paintRaf = 0; onPaint(); });
  }
  function scheduleHighlight() {
    if (body) body.classList.add('ed-typing');
    clearTimeout(hlTimer);
    const delay = getLength() > 160000 ? 320 : 90;
    hlTimer = setTimeout(() => { hlTimer = 0; onHighlight(); }, delay);
  }
  function cancel() {
    clearTimeout(hlTimer); hlTimer = 0;
    if (paintRaf) {
      try { (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout)(paintRaf); } catch { /* ignore */ }
      paintRaf = 0;
    }
  }
  return { schedulePaint, scheduleHighlight, cancel };
}
