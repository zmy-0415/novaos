/* NovaOS 应用：Markdown 编辑器 —— 左写右看分栏 + 工具栏 + 导出 HTML
 * 渲染器见 render.js（先转义后拼装，天然防注入）；文件存取走 VFS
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

useStyle(import.meta.url);

const WELCOME = `# 欢迎使用 Markdown 编辑器

左侧输入 **Markdown**，右侧实时预览，**Ctrl+S** 保存。

## 语法速览

- **加粗** · *斜体* · ~~删除线~~ · \`行内代码\`
- [链接](https://example.com)
- 引用与任务列表：

> 好工具让人专注内容本身。

- [x] 支持表格
- [ ] 用它写点什么

| 语法 | 效果 |
| --- | --- |
| # 标题 | 一到六级标题 |
| - 文本 | 无序列表 |
`;
export default {
  id: 'markdown',
  title: 'Markdown 编辑器',
  width: 880, height: 600,

  setup(ctx) {
    const { win } = ctx;
    let path = typeof ctx.args?.path === 'string' ? ctx.args.path : null;
    let dirty = false;

    const src = el('textarea', { class: 'md-src mono', spellcheck: 'false', 'aria-label': 'Markdown 源文本' });
    const preview = el('div', { class: 'md-preview' });
    const pathEl = el('span', { class: 'md-path hint', text: '' });
    const statEl = el('span', { class: 'md-stat hint', text: '' });

    const tbtn = (title, label, fn) =>
      el('button', { class: 'btn md-tbtn', title, text: label, onclick: () => { try { fn(); } catch (e) { console.warn('[markdown]', e); } } });
    const ibtn = (title, glyph, fn) =>
      el('button', { class: 'btn md-tbtn', title, html: icon(title === '保存' ? 'save' : title === '新建' ? 'file' : title === '打开' ? 'folder' : 'download', 14), onclick: () => { try { fn(); } catch (e) { console.warn('[markdown]', e); } } });

    const toolbar = el('div', { class: 'md-bar' },
      ibtn('新建', 'file', () => newDoc()),
      ibtn('打开', 'folder', () => openDoc()),
      ibtn('保存 (Ctrl+S)', 'save', () => save()),
      ibtn('导出 HTML', 'download', () => exportHtml()),
      el('span', { class: 'paint-sep' }),
      tbtn('一级标题', 'H1', () => linePrefix('# ')),
      tbtn('二级标题', 'H2', () => linePrefix('## ')),
      tbtn('加粗', 'B', () => wrapSel('**', '**', '加粗文本')),
      tbtn('斜体', 'I', () => wrapSel('*', '*', '斜体文本')),
      tbtn('行内代码', '</>', () => wrapSel('`', '`', '代码')),
      tbtn('删除线', 'S', () => wrapSel('~~', '~~', '删除文本')),
      tbtn('引用', '❝', () => linePrefix('> ')),
      tbtn('无序列表', '• ≡', () => linePrefix('- ')),
      tbtn('有序列表', '1.', () => linePrefix('1. ')),
      tbtn('任务列表', '☑', () => linePrefix('- [ ] ')),
      tbtn('插入链接', '🔗', () => wrapSel('[', '](https://)', '链接文字')),
      tbtn('插入表格', '⊞', () => insertTable()),
      tbtn('插入代码块', '{}', () => wrapSel('\n```js\n', '\n```\n', '// 代码')),
      el('span', { class: 'grow' }),
      tbtn('切换视图（编辑/分栏/预览）', '⇔', () => cycleLayout()),
    );

    win.body.classList.add('app-markdown');
    win.body.append(toolbar, el('div', { class: 'md-split' }, src, preview),
      el('div', { class: 'md-status' }, pathEl, el('span', { class: 'grow' }), statEl));

    /* ---------- 状态与渲染 ---------- */
    function onInput() {
      dirty = true;
      refreshPreview();
      updateStatus();
    }
    src.addEventListener('input', onInput);

    const refreshPreview = debounce(() => { preview.innerHTML = renderMarkdown(src.value); }, 160);

    function updateStatus() {
      const lines = src.value ? src.value.split('\n').length : 0;
      statEl.textContent = `${lines} 行 · ${src.value.length} 字符${dirty ? ' · 未保存' : ''}`;
      pathEl.textContent = path || '（未保存的新文档）';
      win.setTitle(`${dirty ? '● ' : ''}${path ? basename(path) : '未命名'} — Markdown 编辑器`);
    }

    /* 滚动联动：编辑区按比例带动预览 */
    let syncing = false;
    src.addEventListener('scroll', () => {
      if (syncing) return;
      syncing = true;
      try {
        const ratio = src.scrollTop / Math.max(1, src.scrollHeight - src.clientHeight);
        preview.scrollTop = ratio * Math.max(0, preview.scrollHeight - preview.clientHeight);
      } catch { /* 桩环境无滚动 */ }
      syncing = false;
    });

    /* ---------- 文件操作 ---------- */
    const defaultDir = () => `${users.homeOf()}/文档`;

    async function newDoc() {
      if (dirty) {
        const go = await modal.confirm({ title: '新建文档', message: '当前内容尚未保存，确定放弃并新建吗？', okText: '放弃并新建', danger: true });
        if (!go) return;
      }
      src.value = ''; path = null; dirty = false;
      refreshPreview.now(); updateStatus();
    }

    async function openDoc() {
      const p = await pickFile({ title: '打开 Markdown', accept: ['md', 'markdown', 'txt', 'text/'], startDir: defaultDir() });
      if (!p) return;
      try {
        src.value = await vfs.read(p);
        path = p; dirty = false;
        refreshPreview.now(); updateStatus();
      } catch (e) { modal.alert({ title: '打开失败', message: String(e?.message || e) }); }
    }

    async function save() {
      let p = path;
      if (!p) {
        p = await modal.prompt({ title: '保存 Markdown', label: '保存到（VFS 路径）', value: `${defaultDir()}/未命名.md` });
        if (!p) return;
      }
      try {
        await vfs.ensureDir(dirname(p));
        await vfs.write(p, src.value, { mime: 'text/markdown' });
        await history.record(p, src.value);
        path = p; dirty = false;
        refreshPreview.now(); updateStatus();
        notify.push({ title: '已保存', body: p, icon: 'save', source: 'Markdown 编辑器' });
      } catch (e) { modal.alert({ title: '保存失败', message: String(e?.message || e) }); }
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

    /* ---------- 编辑辅助 ---------- */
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

    /* 视图循环：分栏 → 仅编辑 → 仅预览 */
    let layout = 0;
    function cycleLayout() {
      layout = (layout + 1) % 3;
      win.body.classList.remove('md-only-src', 'md-only-prev');
      if (layout === 1) win.body.classList.add('md-only-src');
      if (layout === 2) win.body.classList.add('md-only-prev');
    }

    win.el.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 's') { e.preventDefault(); save(); }
      else if (e.key === 'Tab' && document.activeElement === src) {
        e.preventDefault();
        replaceRange('  ', src.selectionStart, src.selectionEnd, 'end');
        onInput();
      }
    });

    /* 拖入 .md 文件直接载入 */
    win.body.addEventListener('dragover', e => e.preventDefault());
    win.body.addEventListener('drop', async e => {
      e.preventDefault();   // 必须先拦截：否则拖入非 .md 文件时浏览器默认行为会整页跳转，丢失当前会话
      const f = e.dataTransfer?.files?.[0];
      if (!f || !/\.md$/i.test(f.name)) return;
      src.value = await f.text();
      path = null; dirty = true;
      refreshPreview.now(); updateStatus();
    });

    /* ---------- 初始化 ---------- */
    if (path) {
      vfs.read(path).then(t => { src.value = t; dirty = false; refreshPreview.now(); updateStatus(); })
        .catch(e => notify.push({ title: 'Markdown 打开失败', body: String(e?.message || e), icon: 'alert', source: 'Markdown 编辑器' }));
    } else {
      src.value = WELCOME;
    }
    refreshPreview.now();
    updateStatus();

    return {
      destroy() { },
      async onCloseRequest() {
        if (!dirty) return false;   // false = 允许关闭
        const saveIt = await modal.confirm({ title: '未保存的更改', message: '是否保存并关闭？', okText: '保存并关闭', cancelText: '取消' });
        if (!saveIt) return true;   // 取消 → 阻止关闭
        await save();
        return false;
      },
      aiContext() {
        return { kind: 'text', title: path ? basename(path) : '未命名 Markdown', path, content: src.value };
      },
    };
  },
};
