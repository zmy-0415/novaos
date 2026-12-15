/* 代码工作台 —— 编辑视图层
 *
 * 职责只有"把当前文档 + 标签会话画成 DOM"：标签栏、面包屑、行号、当前行高亮、命中方块、状态栏。
 * 文档模型、文件 IO、按键都在 lib/session.js 与 app.js 里；这里不碰 vfs，也不持有标签数组。
 * 拆出来的动机：覆盖层定位与行号增量重建细节最多，独立成文件后 app.js 只做布局装配。
 */
import { registry } from '../../../system/sdk/apps.js';
import { basename, dirname, el, escapeHtml, fileIconFor } from '../../../system/sdk/dom.js';
import { icon } from '../../../system/sdk/icons.js';
import { showMenu } from '../../../system/sdk/menu.js';
import { highlight, langLabel } from '../../editor/highlight.js';
import { caretPos, lineStart, scrollForLine } from './model.js';
import { markBoxes } from './findbar.js';

const INDENT_LABEL = { '  ': '2 空格', '    ': '4 空格', '\t': 'Tab' };

/**
 * @param {object} opts
 * @param {() => boolean} [opts.hasTabs] 是否还有打开的标签（当前行高亮的显示条件）
 */
export function createView({ hasTabs = () => true } = {}) {
  const tabsEl = el('div', { class: 'wb-tabs' });
  const crumbsEl = el('div', { class: 'wb-crumbs', hidden: true });
  const gutterEl = el('div', { class: 'wb-gutter' });
  const hlEl = el('pre', { class: 'wb-hl' });
  const marksEl = el('div', { class: 'wb-marks' });
  const curLineEl = el('div', { class: 'wb-curline' });
  const taEl = el('textarea', { class: 'wb-ta', spellcheck: 'false', wrap: 'off' });
  const emptyEl = el('div', { class: 'wb-empty-edit' },
    el('div', { class: 'wb-empty-glow' }),
    el('div', { class: 'wb-empty-ic', html: icon('terminal-sm', 40) }),
    el('div', { class: 'wb-empty-t', text: '开始编码' }),
    el('div', { class: 'wb-empty-sub', text: '从左侧目录树选择文件，或快速打开项目中的文件' }),
    el('div', { class: 'wb-empty-actions' },
      el('button', { class: 'wb-empty-btn wb-empty-primary', dataset: { welcome: 'open' }, text: '快速打开文件' }),
      el('button', { class: 'wb-empty-btn', dataset: { welcome: 'cmd' }, text: '命令面板' }),
      el('button', { class: 'wb-empty-btn', dataset: { welcome: 'dir' }, text: '选择项目目录' })),
    el('div', { class: 'wb-empty-d hint' },
      el('span', { class: 'kbd', text: 'Ctrl+P' }), el('span', { text: '找文件' }),
      el('span', { class: 'kbd', text: 'Ctrl+Shift+P' }), el('span', { text: '命令面板' }),
      el('span', { class: 'kbd', text: 'Ctrl+`' }), el('span', { text: '终端' })),
  );
  const codeEl = el('div', { class: 'wb-code' }, curLineEl, marksEl, hlEl, taEl);
  /* 首次打开还没有标签：编辑区必须先隐藏，否则空状态和空编辑区会各占半屏 */
  const editWrap = el('div', { class: 'wb-editwrap', hidden: true }, gutterEl, codeEl);
  const statusEl = el('div', { class: 'wb-status' });

  /* 覆盖层定位靠"等宽 + 固定行高"算，字体变化时重新量一次字符宽 */
  const metrics = { chW: 7.8, lh: 20 };
  let wrapOn = false;
  let hlLines = 0;

  function measure() {
    const probe = el('span', { class: 'wb-probe', text: '0'.repeat(50) });
    codeEl.append(probe);
    const w = probe.getBoundingClientRect().width / 50;
    const h = el('span', { class: 'wb-probe', html: 'a<br>b' }).getBoundingClientRect?.().height || 0;
    probe.remove();
    if (w > 0) metrics.chW = w;
    if (h > 0) metrics.lh = h / 2;
  }

  /* ---------------- 覆盖层：当前行 + 查找命中 ---------------- */
  function caretLine() {
    return caretPos(taEl.value, taEl.selectionStart).line - 1;
  }

  function paintCurLine() {
    const line = caretLine();
    /* 软换行后行号与像素不再是一一对应，覆盖层直接停用（避免错位） */
    if (wrapOn) { curLineEl.classList.add('off'); return; }
    const top = line * metrics.lh - taEl.scrollTop;
    curLineEl.style.transform = `translateY(${top}px)`;
    curLineEl.classList.toggle('off', !hasTabs() || document.activeElement !== taEl);
    const prev = gutterEl.querySelector('.cur');
    if (prev) prev.classList.remove('cur');
    const cell = gutterEl.children[line];
    if (cell) cell.classList.add('cur');
  }

  function paintMarks(matches, visible) {
    if (wrapOn || !visible || !matches?.length) { marksEl.innerHTML = ''; return; }
    const boxes = markBoxes(taEl.value, matches, metrics);
    marksEl.innerHTML = boxes.map(b =>
      `<div class="wb-mark" style="top:${b.top}px;left:${b.left}px;width:${b.width}px;height:${metrics.lh}px"></div>`).join('');
  }

  /** 软换行开关（只动显示，不动文本） */
  function setWrap(on) {
    wrapOn = !!on;
    taEl.wrap = wrapOn ? 'soft' : 'off';
    codeEl.classList.toggle('wrap', wrapOn);
    paintCurLine();
  }

  /* ---------------- 标签栏 ---------------- */
  function renderTabs(tabs, activeIndex, act = {}) {
    tabsEl.innerHTML = '';
    tabs.forEach((t, i) => {
      const dirty = t.text !== t.saved;
      const gitMark = t.gitLabel ? t.gitLabel[0] : '';
      const tab = el('div', {
        class: 'wb-tab' + (i === activeIndex ? ' on' : '') + (dirty ? ' dirty' : '') + (t.external ? ' stale' : ''),
        title: `${t.path}${dirty ? ' · 未保存' : ''}${t.gitLabel ? ' · git: ' + t.gitLabel : ''}`,
      },
        el('span', { class: 'wb-tab-ic', html: icon(fileIconFor({ name: basename(t.path), type: 'file' }) || 'file', 13) }),
        el('span', { class: 'wb-tab-name', text: basename(t.path) }),
        el('span', { class: 'wb-tab-dirty', text: dirty ? '●' : gitMark }),
        el('button', { class: 'wb-tab-x', html: '×', title: '关闭 (Ctrl+W)', onclick: (e) => { e.stopPropagation(); act.close?.(i); } }));
      tab.addEventListener('click', () => act.select?.(i));
      tab.addEventListener('mousedown', (e) => { if (e.button === 1) { e.preventDefault(); act.close?.(i); } });
      tab.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showMenu(e.clientX, e.clientY, [
          { label: '关闭', icon: 'chrome-close', action: () => act.close?.(i) },
          { label: '关闭其他', icon: 'x', action: () => act.closeOthers?.(i) },
          { label: '关闭全部', icon: 'trash', action: () => act.closeAll?.() },
          { sep: true },
          { label: '复制绝对路径', icon: 'copy', action: () => navigator.clipboard?.writeText?.(t.path) },
          { label: '在资源管理器显示', icon: 'external', action: () => registry.launch('explorer', { path: dirname(t.path) }) },
        ]);
      });
      tabsEl.append(tab);
    });
  }

  /** 输入时仅更新当前标签的脏点/标题，避免每次按键重建整条标签栏。 */
  function updateTabState(i, tab) {
    const node = tabsEl.children[i];
    if (!node || !tab) return;
    const dirty = tab.text !== tab.saved;
    node.classList.toggle('dirty', dirty);
    node.classList.toggle('stale', !!tab.external);
    const dot = node.querySelector('.wb-tab-dirty');
    if (dot) dot.textContent = dirty ? '●' : (tab.gitLabel ? tab.gitLabel[0] : '');
    node.title = `${tab.path}${dirty ? ' · 未保存' : ''}${tab.gitLabel ? ' · git: ' + tab.gitLabel : ''}`;
  }

  /* ---------------- 面包屑：项目 / 目录段 / 文件 ---------------- */
  function renderCrumbs(tab, rootPath) {
    crumbsEl.innerHTML = '';
    if (!tab) { crumbsEl.hidden = true; return; }
    crumbsEl.hidden = false;
    const rel = tab.path.startsWith(rootPath) ? tab.path.slice(rootPath.length).replace(/^\/+/, '') : tab.path.replace(/^\/+/, '');
    const parts = [rootPath, ...rel.split('/')].filter(p => p !== '' && p !== '/');
    parts.forEach((p, i) => {
      const last = i === parts.length - 1;
      const seg = el('button', { class: 'wb-crumb' + (last ? ' last' : ''), text: p.endsWith('/') ? p : basename(p) || p });
      if (!last) {
        const dir = parts.slice(0, i + 1).join('/').replace(/\/+/g, '/');
        seg.addEventListener('click', () => registry.launch('explorer', { path: dir.includes('/') ? dir : rootPath }));
      } else {
        seg.addEventListener('click', () => { taEl.focus(); taEl.setSelectionRange(0, 0); });
      }
      crumbsEl.append(seg);
      if (!last) crumbsEl.append(el('span', { class: 'wb-crumb-sep', html: '›' }));
    });
  }

  /* ---------------- 高亮与行号（行号只在行数变化时重建） ---------------- */
  function reHighlight(text = '', lang = null) {
    hlEl.innerHTML = highlight(text, lang) + '\n';
    codeEl.classList.remove('typing');
    const lines = text.split('\n').length;
    if (lines !== hlLines) {
      hlLines = lines;
      gutterEl.innerHTML = Array.from({ length: lines }, (_, i) => `<div>${i + 1}</div>`).join('');
    }
    hlEl.scrollTop = taEl.scrollTop;
    hlEl.scrollLeft = taEl.scrollLeft;
  }

  function syncOverlayScroll() {
    hlEl.scrollTop = taEl.scrollTop; hlEl.scrollLeft = taEl.scrollLeft;
    gutterEl.scrollTop = taEl.scrollTop;
    marksEl.style.transform = `translate(${-taEl.scrollLeft}px, ${-taEl.scrollTop}px)`;
    paintCurLine();
  }
  let overlayRaf = 0;
  /** 输入后延到下一帧再读滚动位置，避免刚改完文本就强制同步布局。 */
  function scheduleOverlayScroll() {
    if (overlayRaf) return;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb) => setTimeout(cb, 16);
    overlayRaf = raf(() => { overlayRaf = 0; syncOverlayScroll(); });
  }
  /** 输入期间直接用 textarea 的纯文本显示，避免等待高亮完成才看到输入的字符。 */
  function setTyping(on) { codeEl.classList.toggle('typing', !!on); }

  /** 把光标放到第 line 行（1 起）并滚动到视口中部；状态栏由调用方刷新 */
  function gotoLine(text = '', line = 1) {
    const pos = lineStart(text, line);
    taEl.focus();
    taEl.setSelectionRange(pos, pos);
    taEl.scrollTop = scrollForLine(line, taEl.clientHeight);
    syncOverlayScroll();
  }

  /* ---------------- 状态栏 ---------------- */
  function updateStatus({ tab, tabsCount = 0, indentUnit, git, hostHint = '' } = {}, forceLine) {
    if (!tab) {
      statusEl.innerHTML = `<span class="wb-st">标签 ${tabsCount}</span><span class="wb-sep">·</span>` +
        `<span class="wb-st wb-dim">${hostHint}</span>`;
      return;
    }
    const { line, col } = caretPos(taEl.value, taEl.selectionStart);
    const dirty = tab.text !== tab.saved;
    const selected = Math.abs((taEl.selectionEnd || 0) - (taEl.selectionStart || 0));
    statusEl.innerHTML = [
      `<span class="${dirty ? 'wb-dirty' : 'wb-ok'}">${dirty ? '● 未保存' : '✓ 已保存'}</span>`,
      `<span class="wb-st" data-act="line">行 ${forceLine || line}, 列 ${col}</span>`,
      selected ? `<span class="wb-st wb-sel">已选 ${selected} 字符</span>` : '',
      `<span class="wb-st" data-act="indent" title="点击切换缩进（当前 ${INDENT_LABEL[indentUnit] || indentUnit}）">缩进 ${INDENT_LABEL[indentUnit] || indentUnit}</span>`,
      `<span class="wb-st" data-act="wrap" title="点击切换软换行">换行 ${wrapOn ? '开' : '关'}</span>`,
      `<span class="wb-st" data-act="lang">${tab.lang ? langLabel(tab.lang) : '纯文本'}</span>`,
      `<span class="wb-st">${tab.text.length} 字符</span>`,
      tab.external ? '<span class="wb-st wb-warn">磁盘已变（点重载）</span>' : '',
      `<span class="wb-st wb-path" title="${escapeHtml(tab.path)}">${escapeHtml(basename(tab.path))}</span>`,
      git && git.branch ? `<span class="wb-st wb-git" data-act="git" title="当前分支（点击看 Git 工作台）">⎇ ${escapeHtml(git.branch)}${git.ahead ? ' ↑' + git.ahead : ''}${git.behind ? ' ↓' + git.behind : ''}</span>` : '',
    ].filter(Boolean).join('<span class="wb-sep">·</span>');
  }

  return {
    tabsEl, crumbsEl, emptyEl, editWrap, codeEl, gutterEl, hlEl, marksEl, curLineEl, taEl, statusEl,
    metrics, measure, setWrap, get wrapOn() { return wrapOn; },
    paintCurLine, paintMarks, reHighlight, setTyping, syncOverlayScroll, scheduleOverlayScroll, gotoLine,
    renderTabs, renderCrumbs, updateStatus, updateTabState,
  };
}
