/* NovaOS 应用：Markdown 渲染器 —— 零依赖、先转义后拼装（天然防 HTML/JS 注入）
 * 支持：标题 / 段落 / 粗斜删 / 行内代码 / 围栏代码 / 引用（可嵌套）/ 列表（可嵌套+任务列表）
 *      / 表格（含对齐）/ 分隔线 / 链接 / 图片（http(s)、data:image、相对路径白名单）
 */

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** URL 白名单：http(s)/mailto/data:image 或无协议相对路径；其余（javascript: 等）拒绝 */
export function safeUrl(u) {
  const s = String(u ?? '').trim();
  if (!s) return null;
  if (/^(https?:|mailto:|data:image\/)/i.test(s)) return s;
  if (!s.includes(':')) return s;   // 无协议 → 相对路径
  return null;
}

const PLACE = '\u0000';
let codeStash = [];

/** 行内格式：入参为原始文本，内部先整体转义再拼标签 */
export function inline(raw) {
  let s = escapeHtml(raw);
  /* 1. 行内代码占位（内容已转义，直接入 stash） */
  s = s.replace(/`([^`]+)`/g, (_, c) => {
    codeStash.push(`<code class="md-code">${c}</code>`);
    return `${PLACE}${codeStash.length - 1}${PLACE}`;
  });
  /* 2. 图片（先于链接，避免 ![a](b) 被 []() 吞掉） */
  s = s.replace(/!\[([^\]]*)\]\(([^()\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (m, alt, src) => {
    const u = safeUrl(src);
    return u ? `<img class="md-img" src="${u}" alt="${alt}" loading="lazy">` : m;
  });
  /* 3. 链接 */
  s = s.replace(/\[([^\]]+)\]\(([^()\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (m, text, href) => {
    const u = safeUrl(href);
    return u ? `<a class="md-a" href="${u}" target="_blank" rel="noopener noreferrer">${text}</a>` : m;
  });
  /* 4. 强调 */
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong class="md-strong">$1</strong>')
    .replace(/__(.+?)__/g, '<strong class="md-strong">$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?![*\w])/g, '$1<em class="md-em">$2</em>')
    .replace(/~~([^~]+)~~/g, '<del class="md-del">$1</del>');
  /* 5. 还原行内代码 */
  s = s.replace(new RegExp(`${PLACE}(\\d+)${PLACE}`, 'g'), (_, i) => codeStash[Number(i)] ?? '');
  return s;
}

const isFence = line => /^```/.test(line);
const isHr = line => /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line);
const isQuote = line => /^\s*>/.test(line);
const isListItem = line => /^(\s*)(?:([-*+])|(\d+)[.)])\s+/.test(line);
const isHeading = line => /^#{1,6}\s+/.test(line);

function isTableSep(line) {
  return line.includes('-') && /^\s*\|? *:?-+:? *\|( *:?-+:? *\|?)* *$/.test(line);
}
function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map(c => c.trim());
}

/** 块级解析（lines 为原始行；输出 HTML） */
export function blocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (isFence(line)) {
      const lang = (/^```([\w+#.-]*)/.exec(line)?.[1] || '').toLowerCase().replace(/[^a-z0-9+#.-]/g, '');
      const buf = [];
      i++;
      while (i < lines.length && !isFence(lines[i])) { buf.push(lines[i]); i++; }
      i++;   // 跳过收尾 ```（无收尾则吃到底）
      out.push(`<pre class="md-pre"><code${lang ? ` class="lang-${lang}"` : ''}>${escapeHtml(buf.join('\n'))}</code></pre>`);
      continue;
    }
    if (isHeading(line)) {
      const m = /^(#{1,6})\s+(.*?)\s*$/.exec(line);
      const lv = m[1].length;
      out.push(`<h${lv} class="md-h md-h${lv}">${inline(m[2].replace(/#+\s*$/, ''))}</h${lv}>`);
      i++; continue;
    }
    if (isHr(line)) { out.push('<hr class="md-hr">'); i++; continue; }
    if (isQuote(line)) {
      const buf = [];
      while (i < lines.length && isQuote(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      out.push(`<blockquote class="md-quote">${blocks(buf)}</blockquote>`);
      continue;
    }
    /* 表格：当前行含 | 且下一行是分隔行 */
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const aligns = splitRow(lines[i + 1]).map(c => {
        const l = c.startsWith(':'), r = c.endsWith(':');
        return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
      });
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { rows.push(splitRow(lines[i])); i++; }
      const cell = (tag, c, k) => `<${tag}${aligns[k] ? ` style="text-align:${aligns[k]}"` : ''}>${inline(c ?? '')}</${tag}>`;
      out.push(`<table class="md-table"><thead><tr>${head.map((c, k) => cell('th', c, k)).join('')}</tr></thead>` +
        `<tbody>${rows.map(r => `<tr>${head.map((_, k) => cell('td', r[k], k)).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (isListItem(line)) {
      const items = [];
      while (i < lines.length && isListItem(lines[i])) {
        const m = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(lines[i]);
        items.push({ indent: m[1].replace(/\t/g, '  ').length, ordered: !m[2], text: m[4] });
        i++;
      }
      out.push(listHtml(items));
      continue;
    }
    /* 普通段落：吃掉连续非空、非块级起始行 */
    const buf = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !isFence(lines[i]) && !isHeading(lines[i]) &&
      !isHr(lines[i]) && !isQuote(lines[i]) && !isListItem(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))) {
      buf.push(lines[i]); i++;
    }
    out.push(`<p class="md-p">${inline(buf.join('\n')).replace(/\n/g, '<br>')}</p>`);
  }
  return out.join('\n');
}

/** 列表 → 嵌套 HTML（按缩进分层；支持 - [ ] / - [x] 任务列表） */
export function listHtml(items) {
  const ordered = items[0].ordered;
  const out = [];
  let k = 0;
  while (k < items.length) {
    const it = items[k];
    const kids = [];
    let j = k + 1, childIndent = null;
    while (j < items.length && items[j].indent > it.indent) {
      if (childIndent === null) childIndent = items[j].indent;
      kids.push({ ...items[j], indent: childIndent });
      j++;
    }
    const tm = /^\[( |x|X)\]\s+(.*)$/.exec(it.text);
    const box = tm ? `<input type="checkbox" class="md-task"${/x/i.test(tm[1]) ? ' checked' : ''} disabled> ` : '';
    out.push(`<li>${box}${inline(tm ? tm[2] : it.text)}${kids.length ? listHtml(kids) : ''}</li>`);
    k = j;
  }
  return `<${ordered ? 'ol' : 'ul'} class="md-list">${out.join('')}</${ordered ? 'ol' : 'ul'}>`;
}

/** 顶层入口：markdown 文本 → HTML 片段（已转义，可安全 innerHTML） */
export function renderMarkdown(src) {
  codeStash = [];
  const html = blocks(String(src ?? '').replace(/\r\n?/g, '\n').split('\n'));
  codeStash = [];
  return html;
}
