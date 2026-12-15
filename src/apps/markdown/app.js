import ai from './ai.js';
/* NovaOS 应用：Markdown 编辑器
 * 左写右看分栏 + 大纲 + 查找替换 + 任务复选框联动 + 统计与导出
 * 渲染器见 render.js（先转义后拼装，天然防注入）；文档辅助见 outline.js。
 */
import { el, debounce, basename, dirname } from '../../system/sdk/dom.js';
import { pickFile } from '../../system/sdk/filepicker.js';
import { vfs } from '../../system/sdk/fs.js';
import { history } from '../../system/sdk/history.js';
import { icon } from '../../system/sdk/icons.js';
import { modal } from '../../system/sdk/modal.js';
import { notify } from '../../system/sdk/notify.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';
import { renderMarkdown, escapeHtml } from './render.js';
import { outlineOf, statsOf, toggleTaskAt } from './outline.js';

useStyle(import.meta.url);

const WELCOME = `# 欢迎使用 Markdown 编辑器

左侧输入 **Markdown**，右侧实时预览，**Ctrl+S** 保存。左侧大纲可点击跳转，Ctrl+F 查找替换。

## 语法速览

- **加粗** · *斜体* · ~~删除线~~ · \`行内代码\`
- [链接](https://example.com)
- 引用与任务列表（预览区的复选框可直接点）：

> 好工具让人专注内容本身。

- [x] 支持表格
- [ ] 用它写点什么

| 语法 | 效果 |
| --- | --- |
| # 标题 | 一到六级标题 |
| - 文本 | 无序列表 |
`;

const escRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export default {
  ai,
  id: 'markdown',
  title: 'Markdown 编辑器',
  width: 980, height: 620,

  setup(ctx) {
    const { win } = ctx;
    let path = typeof ctx.args?.path === 'string' ? ctx.args.path : null;
    let dirty = false;
    let layout = 0;             // 0 分栏 · 1 编辑 · 2 预览
    let outlineOpen = true;
    let layoutBtns = [];

    /* ---------------- 界面骨架 ---------------- */
    const src = el('textarea', { class: 'md-src mono', spellcheck: 'false', 'aria-label': 'Markdown 源文本' });
    const preview = el('div', { class: 'md-preview' });
    const pathEl = el('span', { class: 'md-path hint', text: '' });
    const statEl = el('span', { class: 'md-stat hint', text: '' });

    const findInput = el('input', { class: 'input md-find-input', placeholder: '查找', spellcheck: 'false' });
    const repInput = el('input', { class: 'input md-find-input', placeholder: '替换为', spellcheck: 'false' });
    const findCount = el('span', { class: 'hint md-find-count', text: '' });
    const findBar = el('div', { class: 'md-find', hidden: true },
      el('span', { class: 'md-find-label', html: icon('search', 13) + ' 查找' }),
      findInput, findCount,
      el('button', { class: 'btn md-find-btn', title: '上一个（Shift+Enter）', html: icon('chev-u', 13), onclick: () => findNext(-1) }),
      el('button', { class: 'btn md-find-btn', title: '下一个（Enter）', html: icon('chev-d', 13), onclick: () => findNext(1) }),
      el('span', { class: 'md-find-sep' }),
      repInput,
      el('button', { class: 'btn md-find-btn', text: '替换', onclick: replaceOne }),
      el('button', { class: 'btn md-find-btn', text: '全部替换', onclick: replaceAll }),
      el('button', { class: 'btn md-find-btn', title: '关闭（Esc）', html: icon('chrome-close', 10), onclick: closeFind }),
    );

    const tbtn = (title, label, fn) =>
      el('button', { class: 'btn md-tbtn', type: 'button', title, text: label, onclick: () => run(fn) });
    const ibtn = (title, ic, fn) =>
      el('button', { class: 'btn md-tbtn md-iconbtn', type: 'button', title, html: icon(ic, 14), onclick: () => run(fn) });
    const run = fn => { try { fn(); } catch (e) { console.warn('[markdown]', e); } };

    const btnOutline = tbtn('显示/隐藏大纲', '大纲', () => toggleOutline());
    btnOutline.classList.add('md-outline-toggle', 'on');
    const layoutBar = el('div', { class: 'md-views' });
    for (const [label, value] of [['编辑', 1], ['分栏', 0], ['预览', 2]]) {
      const b = el('button', {
        class: 'md-viewbtn', type: 'button', text: label, title: `${label}视图`,
        onclick: () => setLayout(value),
      });
      b.dataset.layout = String(value);
      layoutBtns.push(b);
      layoutBar.append(b);
    }

    const toolbar = el('div', { class: 'md-bar' },
      ibtn('新建', 'file', () => newDoc()),
      ibtn('打开', 'folder', () => openDoc()),
      ibtn('保存 (Ctrl+S)', 'save', () => save()),
      ibtn('另存为 (Ctrl+Shift+S)', 'copy', () => saveAs()),
      ibtn('导出 HTML', 'download', () => exportHtml()),
      ibtn('查找替换 (Ctrl+F)', 'search', () => openFind()),
      el('span', { class: 'paint-sep' }),
      tbtn('一级标题', 'H1', () => linePrefix('# ')),
      tbtn('二级标题', 'H2', () => linePrefix('## ')),
      tbtn('三级标题', 'H3', () => linePrefix('### ')),
      tbtn('加粗 (Ctrl+B)', 'B', () => wrapSel('**', '**', '加粗文本')),
      tbtn('斜体 (Ctrl+I)', 'I', () => wrapSel('*', '*', '斜体文本')),
      tbtn('行内代码', '</>', () => wrapSel('`', '`', '代码')),
      tbtn('删除线', 'S', () => wrapSel('~~', '~~', '删除文本')),
      el('span', { class: 'paint-sep' }),
      tbtn('引用', '❝', () => linePrefix('> ')),
      tbtn('无序列表', '• ≡', () => linePrefix('- ')),
      tbtn('有序列表', '1.', () => linePrefix('1. ')),
      tbtn('任务列表', '☑', () => linePrefix('- [ ] ')),
      tbtn('插入链接 (Ctrl+K)', '🔗', () => wrapSel('[', '](https://)', '链接文字')),
      tbtn('插入表格', '⊞', () => insertTable()),
      tbtn('插入代码块', '{}', () => wrapSel('\n```js\n', '\n```\n', '// 代码')),
      el('span', { class: 'grow' }),
      btnOutline, layoutBar,
    );

    const outlineEl = el('div', { class: 'md-outline-list' });
    const outlineCount = el('span', { class: 'md-outline-count' });
    const outlinePane = el('aside', { class: 'md-outline' },
      el('div', { class: 'md-outline-head' }, el('span', { text: '大纲' }), el('span', { class: 'grow' }), outlineCount),
      outlineEl);
    const split = el('div', { class: 'md-split' }, src, preview);
    const body = el('div', { class: 'md-body' }, outlinePane, split);

    win.body.classList.add('app-markdown');
    win.body.append(toolbar, findBar, body,
      el('div', { class: 'md-status' }, pathEl, el('span', { class: 'grow' }), statEl));

    /* ---------------- 渲染与状态 ---------------- */
    function onInput() {
      dirty = true;
      refreshPreview();
      scheduleStatus();
      if (!findBar.hidden) refreshFindMatches();
    }
    src.addEventListener('input', onInput);
    let statusTimer = 0;
    function scheduleStatus() {
      if (statusTimer) return;
      statusTimer = setTimeout(() => { statusTimer = 0; updateStatus(); }, 80);
    }

    const refreshPreview = debounce(() => {
      preview.innerHTML = renderMarkdown(src.value);
      renderOutline();
    }, 120);

    function updateStatus() {
      const st = statsOf(src.value);
      statEl.textContent = `${st.lines} 行 · ${st.words} 词 · ${st.chars} 字符 · 约 ${st.minutes} 分钟${dirty ? ' · 未保存' : ''}`;
      pathEl.textContent = path || '（未保存的新文档）';
      win.setTitle(`${dirty ? '● ' : ''}${path ? basename(path) : '未命名'} — Markdown 编辑器`);
    }

    function renderOutline() {
      const items = outlineOf(src.value);
      outlineEl.innerHTML = '';
      outlineCount.textContent = items.length ? String(items.length) : '';
      if (!items.length) {
        outlineEl.append(el('div', { class: 'hint md-outline-empty', text: '暂无标题\n用 # 开始写标题' }));
        return;
      }
      items.forEach((h, i) => {
        outlineEl.append(el('button', {
          class: `md-outline-item lv-${h.level}`, type: 'button', title: `第 ${h.line} 行 · ${h.text}`,
          onclick: () => gotoHeading(i, h),
        },
        el('span', { class: 'md-outline-lv', text: 'H' + h.level }),
        el('span', { class: 'md-outline-text', text: h.text })));
      });
    }

    function lineOffset(text, line) {
      let pos = 0;
      for (let i = 1; i < line; i++) {
        const nl = text.indexOf('\n', pos);
        if (nl < 0) return text.length;
        pos = nl + 1;
      }
      return pos;
    }

    function gotoHeading(i, h) {
      const pos = lineOffset(src.value, h.line);
      try {
        const lh = parseFloat(getComputedStyle(src).lineHeight) || 22;
        src.focus();
        src.setSelectionRange(pos, pos);
        src.scrollTop = Math.max(0, (h.line - 1) * lh - src.clientHeight / 3);
      } catch { /* 桩环境 */ }
      const heads = preview.querySelectorAll('h1,h2,h3,h4,h5,h6');
      let target = heads[i];
      if (!target || Number(target.tagName[1]) !== h.level || target.textContent.trim() !== h.text) {
        target = [...heads].find(x => Number(x.tagName[1]) === h.level && x.textContent.trim() === h.text) || target;
      }
      if (target) {
        try {
          const top = target.getBoundingClientRect().top - preview.getBoundingClientRect().top + preview.scrollTop - 8;
          preview.scrollTop = Math.max(0, top);
        } catch { /* 桩环境 */ }
      }
      updateStatus();
    }

    function toggleOutline() {
      outlineOpen = !outlineOpen;
      outlinePane.hidden = !outlineOpen;
      btnOutline.classList.toggle('on', outlineOpen);
    }

    function setLayout(next) {
      layout = next;
      win.body.classList.toggle('md-only-src', layout === 1);
      win.body.classList.toggle('md-only-prev', layout === 2);
      for (const b of layoutBtns) b.classList.toggle('on', Number(b.dataset.layout) === layout);
    }

    /* ---------------- 任务复选框联动 ---------------- */
    preview.addEventListener('click', e => {
      const box = e.target?.closest?.('input.md-task');
      if (!box) return;
      const boxes = [...preview.querySelectorAll('input.md-task')];
      const next = toggleTaskAt(src.value, boxes.indexOf(box));
      if (next === null) return;
      e.preventDefault();
      src.value = next;
      onInput();
    });

    /* ---------------- 滚动联动 ---------------- */
    src.addEventListener('scroll', () => {
      try {
        const ratio = src.scrollTop / Math.max(1, src.scrollHeight - src.clientHeight);
        preview.scrollTop = ratio * Math.max(0, preview.scrollHeight - preview.clientHeight);
      } catch { /* 桩环境无滚动 */ }
    });

    /* ---------------- 查找替换 ---------------- */
    let findMatches = [];
    function refreshFindMatches() {
      const q = findInput.value;
      findMatches = [];
      if (!q) { findCount.textContent = ''; return; }
      const re = new RegExp(escRe(q), 'gi');
      for (const m of src.value.matchAll(re)) findMatches.push({ start: m.index, end: m.index + m[0].length });
      findCount.textContent = findMatches.length ? `0/${findMatches.length}` : '无匹配';
    }
    function selectMatch(m, at) {
      src.setSelectionRange(m.start, m.end);
      try {
        const line = src.value.slice(0, m.start).split('\n').length;
        const lh = parseFloat(getComputedStyle(src).lineHeight) || 22;
        src.scrollTop = Math.max(0, (line - 1) * lh - src.clientHeight / 3);
      } catch { /* 桩环境 */ }
      findCount.textContent = `${at + 1}/${findMatches.length}`;
    }
    function findNext(dir = 1) {
      refreshFindMatches();
      if (!findMatches.length) return;
      let at = -1;
      if (dir > 0) at = findMatches.findIndex(m => m.start >= src.selectionEnd);
      else for (let i = findMatches.length - 1; i >= 0; i--) if (findMatches[i].end <= src.selectionStart) { at = i; break; }
      if (at < 0) at = dir > 0 ? 0 : findMatches.length - 1;
      selectMatch(findMatches[at], at);
    }
    function replaceOne() {
      const q = findInput.value;
      if (!q) return;
      const selected = src.value.slice(src.selectionStart, src.selectionEnd);
      if (selected.toLowerCase() !== q.toLowerCase()) { findNext(1); return; }
      src.setRangeText(repInput.value, src.selectionStart, src.selectionEnd, 'end');
      onInput();
      findNext(1);
    }
    function replaceAll() {
      const q = findInput.value;
      if (!q) return;
      const re = new RegExp(escRe(q), 'gi');
      const count = (src.value.match(re) || []).length;
      if (!count) { findCount.textContent = '无匹配'; return; }
      src.value = src.value.replace(re, () => repInput.value);
      onInput();
      findCount.textContent = `已替换 ${count} 处`;
    }
    function openFind() {
      findBar.hidden = false;
      refreshFindMatches();
      findInput.focus();
      findInput.select();
    }
    function closeFind() {
      findBar.hidden = true;
      src.focus();
    }
    findInput.addEventListener('input', refreshFindMatches);
    findInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); findNext(e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    });
    repInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); replaceOne(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    });

    /* ---------------- 文件操作 ---------------- */
    const defaultDir = () => `${users.homeOf()}/文档`;
    const defaultFile = () => path || `${defaultDir()}/未命名.md`;

    async function newDoc() {
      if (dirty) {
        const go = await modal.confirm({ title: '新建文档', message: '当前内容尚未保存，确定放弃并新建吗？', okText: '放弃并新建', danger: true });
        if (!go) return;
      }
      src.value = ''; path = null; dirty = false;
      refreshPreview.now(); renderOutline(); updateStatus();
      if (!findBar.hidden) refreshFindMatches();
    }

    async function openDoc() {
      const p = await pickFile({ title: '打开 Markdown', accept: ['md', 'markdown', 'txt', 'text/'], startDir: defaultDir() });
      if (!p) return;
      try {
        src.value = await vfs.read(p);
        path = p; dirty = false;
        refreshPreview.now(); renderOutline(); updateStatus();
        if (!findBar.hidden) refreshFindMatches();
      } catch (e) { modal.alert({ title: '打开失败', message: String(e?.message || e) }); }
    }

    async function writeDoc(target) {
      try {
        await vfs.ensureDir(dirname(target));
        await vfs.write(target, src.value, { mime: 'text/markdown' });
        await history.record(target, src.value);
        path = target; dirty = false;
        refreshPreview.now(); renderOutline(); updateStatus();
        notify.push({ title: '已保存', body: target, icon: 'save', source: 'Markdown 编辑器' });
        return true;
      } catch (e) { modal.alert({ title: '保存失败', message: String(e?.message || e) }); return false; }
    }

    async function save() {
      if (path) return writeDoc(path);
      return saveAs();
    }

    async function saveAs() {
      const value = path || defaultFile();
      const p = await modal.prompt({ title: '另存为', label: '保存到（VFS 路径）', value, okText: '保存' });
      if (!p) return false;
      return writeDoc(p);
    }

    function exportHtml() {
      const css = `body{font-family:system-ui,'Segoe UI',sans-serif;max-width:760px;margin:32px auto;padding:0 20px;line-height:1.65;color:#24292f}
h1,h2,h3{border-bottom:1px solid #eaecef;padding-bottom:.3em}code{background:#f6f8fa;padding:2px 5px;border-radius:4px;font-family:Consolas,monospace}
pre{background:#f6f8fa;padding:12px;border-radius:8px;overflow:auto}pre code{padding:0;background:none}
blockquote{border-left:4px solid #d0d7de;margin:0;padding:2px 14px;color:#57606a}
table{border-collapse:collapse}th,td{border:1px solid #d0d7de;padding:6px 12px}img{max-width:100%}a{color:#0969da}`;
      const doc = `<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8"><title>${escapeHtml(basename(path || '未命名'))}</title><style>${css}</style></head><body>${renderMarkdown(src.value)}</body></html>`;
      const a = document.createElement('a');
      a.href = 'data:text/html;charset=utf-8,' + encodeURIComponent(doc);
      a.download = (path ? basename(path).replace(/\.md$/i, '') : '未命名') + '.html';
      document.body.append(a); a.click(); a.remove();
    }

    /* ---------------- 编辑辅助 ---------------- */
    function replaceRange(text, selStart = src.selectionStart, selEnd = src.selectionEnd, mode = 'end') {
      src.setRangeText(text, selStart, selEnd, mode);
    }
    function wrapSel(before, after = before, placeholder = '文本') {
      const s = src.selectionStart ?? 0, e = src.selectionEnd ?? 0;
      const sel = src.value.slice(s, e) || placeholder;
      replaceRange(before + sel + after, s, e, 'end');
      src.focus();
      onInput();
    }
    function linePrefix(prefix) {
      const lineStart = src.value.lastIndexOf('\n', Math.max(0, src.selectionStart - 1)) + 1;
      src.setSelectionRange(lineStart, lineStart);
      replaceRange(prefix, lineStart, lineStart, 'end');
      src.focus();
      onInput();
    }
    function insertTable() {
      const at = src.selectionStart ?? src.value.length;
      replaceRange('\n| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |\n', at, at, 'end');
      src.focus();
      onInput();
    }

    /* ---------------- 快捷键 ---------------- */
    win.el.addEventListener('keydown', e => {
      const mod = e.ctrlKey || e.metaKey;
      const key = String(e.key).toLowerCase();
      if (mod && key === 's') {
        e.preventDefault();
        if (e.shiftKey) saveAs(); else save();
      } else if (mod && key === 'f') {
        e.preventDefault();
        openFind();
      } else if (mod && key === 'b' && document.activeElement === src) {
        e.preventDefault(); wrapSel('**', '**', '加粗文本');
      } else if (mod && key === 'i' && document.activeElement === src) {
        e.preventDefault(); wrapSel('*', '*', '斜体文本');
      } else if (mod && key === 'k' && document.activeElement === src) {
        e.preventDefault(); wrapSel('[', '](https://)', '链接文字');
      } else if (e.key === 'Tab' && document.activeElement === src) {
        e.preventDefault();
        replaceRange('  ', src.selectionStart, src.selectionEnd, 'end');
        onInput();
      }
    });

    /* ---------------- 拖入 .md 文件 ---------------- */
    win.body.addEventListener('dragover', e => e.preventDefault());
    win.body.addEventListener('drop', async e => {
      e.preventDefault();
      const f = e.dataTransfer?.files?.[0];
      if (!f || !/\.md$/i.test(f.name)) return;
      src.value = await f.text();
      path = null; dirty = true;
      refreshPreview.now(); renderOutline(); updateStatus();
    });

    /* ---------------- 初始化 ---------------- */
    if (path) {
      vfs.read(path).then(t => {
        src.value = t; dirty = false;
        refreshPreview.now(); renderOutline(); updateStatus();
      }).catch(e => notify.push({ title: 'Markdown 打开失败', body: String(e?.message || e), icon: 'alert', source: 'Markdown 编辑器' }));
    } else {
      src.value = WELCOME;
      refreshPreview.now(); renderOutline(); updateStatus();
    }
    refreshPreview.now();
    if (!src.value) { renderOutline(); updateStatus(); }
    setLayout(0);

    return {
      destroy() { clearTimeout(statusTimer); },
      async onCloseRequest() {
        if (!dirty) return false;
        const saveIt = await modal.confirm({ title: '未保存的更改', message: '是否保存并关闭？', okText: '保存并关闭', cancelText: '取消' });
        if (!saveIt) return true;
        await save();
        return false;
      },
      aiContext() {
        return { kind: 'text', title: path ? basename(path) : '未命名 Markdown', path, content: src.value };
      },
    };
  },
};
