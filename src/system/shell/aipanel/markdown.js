/* AI 面板：轻量 Markdown 渲染（先转义再拼 HTML，代码块带复制/存为文件）
 * nova-tool 代码块不渲染成代码，交给 tools.js 变成「执行卡」（用户点「执行」才生效）。
 */
import { el } from '../../sdk/dom.js';
import { buildToolCard } from './tools.js';

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function inlineMd(s) {
  let out = esc(s);
  out = out.replace(/`([^`]+)`/g, '<code class="ai-mi">$1</code>');
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|nova:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return out;
}

/** 文本 → DOM；返回 .ai-md 容器（代码块带复制/存为文件；nova-tool 块渲染为执行卡） */
export function renderMarkdown(text, opts = {}) {
  const root = el('div', { class: 'ai-md' });
  const parts = String(text ?? '').split('```');
  let toolIdx = 0;
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {
      const seg = parts[i];
      const nl = seg.indexOf('\n');
      const lang = (nl >= 0 ? seg.slice(0, nl) : '').trim();
      const code = (nl >= 0 ? seg.slice(nl + 1) : seg).replace(/\n$/, '');
      /* 工具块：nova-tool 渲染为执行卡（需 onTool 回调）；已处理过的卡按序号回填结果，不再给按钮 */
      if (lang === 'nova-tool') {
        root.append(buildToolCard(code, opts.onTool, {
          index: toolIdx,
          prev: opts.toolResults?.[toolIdx],
          auto: Boolean(opts.autoApprove),
          running: opts.runningTool === toolIdx,
        }));
        toolIdx++;
        continue;
      }
      const copyBtn = el('button', {
        class: 'ai-code-copy', type: 'button', text: '复制',
        onclick: (ev) => {
          const btn = ev.currentTarget;
          navigator.clipboard?.writeText(code)
            .then(() => { btn.textContent = '已复制'; setTimeout(() => { btn.textContent = '复制'; }, 1200); })
            .catch(() => { });
        },
      });
      const headBtns = [copyBtn];
      if (opts.onSaveCode) {
        headBtns.unshift(el('button', {
          class: 'ai-code-copy', type: 'button', text: '存为文件',
          onclick: () => opts.onSaveCode(code, lang),
        }));
      }
      root.append(el('div', { class: 'ai-code' },
        el('div', { class: 'ai-code-head' },
          el('span', { class: 'ai-code-lang', text: lang || 'text' }),
          el('span', { class: 'ai-code-btns' }, headBtns)),
        el('pre', {}, el('code', { class: 'mono', text: code })),
      ));
    } else {
      appendBlocks(root, parts[i]);
    }
  }
  return root;
}

/* 块级渲染：标题 / 分隔线 / 列表 / 引用 / 表格 / 段落（行内交给 inlineMd） */
function appendBlocks(root, src) {
  const lines = src.split('\n');
  let i = 0;
  let list = null;
  let para = [];
  const flushPara = () => {
    if (para.length) root.append(el('p', { html: inlineMd(para.join(' ')) }));
    para = [];
  };
  const closeList = () => { list = null; };
  while (i < lines.length) {
    const line = lines[i];
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) { flushPara(); closeList(); root.append(el(`h${Math.min(4, h[1].length + 1)}`, { html: inlineMd(h[2]) })); i++; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { flushPara(); closeList(); root.append(el('hr')); i++; continue; }
    const li = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (li) {
      flushPara();
      const ordered = /^\s*\d/.test(line);
      if (!list || (list.tagName === 'OL') !== ordered) { list = el(ordered ? 'ol' : 'ul'); root.append(list); }
      list.append(el('li', { html: inlineMd(li[1]) }));
      i++; continue;
    }
    if (/^>\s?/.test(line)) {
      flushPara(); closeList();
      const buf = [line.replace(/^>\s?/, '')];
      i++;
      while (i < lines.length && /^>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, '')); i++; }
      root.append(el('blockquote', { html: inlineMd(buf.join(' ')) }));
      continue;
    }
    const row = line.match(/^\s*\|(.+)\|\s*$/);
    if (row && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      flushPara(); closeList();
      const head = row[1].split('|').map(c => c.trim());
      i += 2;
      const rows = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*\|(.+)\|\s*$/);
        if (!m) break;
        rows.push(m[1].split('|').map(c => c.trim()));
        i++;
      }
      root.append(el('table', {},
        el('thead', {}, el('tr', {}, head.map(c => el('th', { html: inlineMd(c) })))),
        el('tbody', {}, rows.map(r => el('tr', {}, r.map(c => el('td', { html: inlineMd(c) }))))),
      ));
      continue;
    }
    if (!line.trim()) { flushPara(); closeList(); i++; continue; }
    para.push(line.trim());
    i++;
  }
  flushPara();
}
