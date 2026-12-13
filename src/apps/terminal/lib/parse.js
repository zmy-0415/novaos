/* 终端命令行解析 —— 纯函数，不依赖 DOM / VFS */

/** 顶层管道切分（不切开引号内的 |） */
export function splitPipe(raw) {
  const segs = [];
  let cur = '', q = null;
  for (const ch of raw) {
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === '|') { segs.push(cur); cur = ''; continue; }
    cur += ch;
  }
  segs.push(cur);
  return segs.map(s => s.trim()).filter(Boolean);
}

/** 拆出命令名与参数；key 用于查表（忽略大小写），name 保留用户输入的写法（报错用） */
export function parseCommand(segment) {
  const parts = String(segment).trim().split(/\s+/);
  const name = parts[0] || '';
  return { name, key: name.toLowerCase(), args: parts.slice(1) };
}

/** 管道捕获：把打印用的 HTML 行还原成纯文本，作为下一条命令的 stdin */
export const htmlToText = (s) => String(s)
  .replace(/<[^>]*>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
