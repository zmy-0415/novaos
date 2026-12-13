/* 工作台 —— 查找/替换条（Ctrl+F / Ctrl+H）
 *
 * 组件自己持有查询词与选项状态，文本读写都经 api 回调，
 * 这样命中计算可脱离 DOM 单测，也不会把 app.js 撑成上千行。
 */
import { el } from '../../../system/sdk/dom.js';
import { findMatches, replaceAt, replaceAll } from './edit.js';

const TOGGLES = [
  { key: 'caseSensitive', label: 'Aa', title: '区分大小写' },
  { key: 'wholeWord', label: 'ab|', title: '全词匹配' },
  { key: 'regex', label: '.*', title: '正则表达式（替换里可用 $1 引用分组）' },
];

/**
 * @param {HTMLElement} host 挂载点（编辑区容器）
 * @param {object} api { getText, apply(text, caret), reveal(start, end), onMark(matches, index), focusEditor }
 */
export function createFindbar(host, api) {
  const state = { caseSensitive: false, wholeWord: false, regex: false };
  let matches = [];
  let index = 0;
  let error = '';

  const qIn = el('input', { class: 'wb-fb-in', placeholder: '查找', spellcheck: 'false' });
  const rIn = el('input', { class: 'wb-fb-in', placeholder: '替换', spellcheck: 'false' });
  const count = el('span', { class: 'wb-fb-count', text: '0/0' });
  const togs = TOGGLES.map(t => el('button', {
    class: 'wb-fb-tog', title: t.title, text: t.label,
    onclick: () => { state[t.key] = !state[t.key]; refresh(); },
  }));
  const step = (d) => {
    if (!matches.length) return;
    index = (index + d + matches.length) % matches.length;
    paint();
  };
  const row2 = el('div', { class: 'wb-fb-row wb-fb-row2', hidden: true }, rIn,
    el('button', { class: 'wb-fb-btn', title: '替换当前命中', text: '替换', onclick: replaceOne }),
    el('button', { class: 'wb-fb-btn', title: '替换全部命中', text: '全部', onclick: replaceAllHits }));
  const bar = el('div', { class: 'wb-fb', hidden: true },
    el('div', { class: 'wb-fb-row' }, qIn, el('span', { class: 'wb-fb-togs' }, ...togs), count,
      el('button', { class: 'wb-fb-btn', title: '上一个 (Shift+Enter)', html: '↑', onclick: () => step(-1) }),
      el('button', { class: 'wb-fb-btn', title: '下一个 (Enter / F3)', html: '↓', onclick: () => step(1) }),
      el('button', { class: 'wb-fb-btn wb-fb-x', title: '关闭 (Esc)', html: '×', onclick: close })),
    row2);
  host.append(bar);

  togs.forEach((b, i) => { b.classList.toggle('on', !!state[TOGGLES[i].key]); });

  function refresh() {
    togs.forEach((b, i) => b.classList.toggle('on', !!state[TOGGLES[i].key]));
    const res = findMatches(api.getText() || '', qIn.value, state);
    matches = res.matches;
    error = res.error;
    index = 0;
    count.title = error ? `正则不合法，已按字面量匹配：${error}` : '';
    paint();
  }

  function paint() {
    count.textContent = matches.length ? `${index + 1}/${matches.length}${error ? ' ⚠' : ''}` : (qIn.value ? '无匹配' : '0/0');
    count.classList.toggle('wb-fb-none', !!qIn.value && !matches.length);
    api.onMark(matches, index);
    if (matches.length) { const m = matches[index]; api.reveal(m.start, m.end); }
  }

  function replaceOne() {
    const m = matches[index];
    if (!m) return;
    const r = replaceAt(api.getText(), m, rIn.value, state);
    api.apply(r.text, r.caret);
    refresh();
  }

  function replaceAllHits() {
    if (!matches.length) return;
    const r = replaceAll(api.getText(), matches, rIn.value, state);
    api.apply(r.text, null);
    refresh();
  }

  function open(mode = 'find') {
    bar.hidden = false;
    row2.hidden = mode !== 'replace';
    const sel = String(window.getSelection ? window.getSelection() : '').trim();
    const ta = document.activeElement;
    const fromEditor = ta && ta.selectionStart != null ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : '';
    if (fromEditor && fromEditor.length < 200 && !fromEditor.includes('\n')) qIn.value = fromEditor;
    else if (sel && sel.length < 200 && !sel.includes('\n')) qIn.value = sel;
    qIn.focus();
    qIn.select();
    refresh();
  }

  function close() {
    bar.hidden = true;
    api.onMark([], -1);
    api.focusEditor();
  }

  /** 返回 true 表示按键已被处理。只在焦点确实落在查找条内时才拦截——否则编辑器里的回车会被抢走 */
  function keydown(e) {
    if (bar.hidden || !bar.contains(e.target)) return false;
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); return true; }
    if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); return true; }
    if (e.key === 'F3') { e.preventDefault(); step(e.shiftKey ? -1 : 1); return true; }
    return false;
  }

  qIn.addEventListener('input', refresh);
  /* 查找条自己的按键：Enter 下一个 / Shift+Enter 上一个 / Esc 关闭 */
  bar.addEventListener('keydown', (e) => { keydown(e); });

  return {
    el: bar, open, close, refresh, keydown,
    get matches() { return matches; },
    get activeIndex() { return index; },
    get visible() { return !bar.hidden; },
  };
}

/**
 * 把命中位置换算成覆盖层方块。只在"等宽字体 + 固定行高 + 关闭软换行"下成立——
 * 这正是工作台编辑器的设定，所以可以纯算术，不必逐字符测量。
 */
export function markBoxes(text, matches, { chW, lh, max = 500 } = {}) {
  const out = [];
  let line = 0;
  let lineStart = 0;
  for (const m of matches) {
    if (out.length >= max) break;
    while (true) {
      const nl = text.indexOf('\n', lineStart);
      if (nl < 0 || nl >= m.start) break;
      line++;
      lineStart = nl + 1;
    }
    const lineEnd = text.indexOf('\n', lineStart);
    const room = (lineEnd < 0 ? text.length : lineEnd) - lineStart;
    out.push({
      top: line * lh,
      left: (m.start - lineStart) * chW,
      width: Math.min(m.end - m.start, room) * chW,
    });
  }
  return out;
}
