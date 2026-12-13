/* 文本处理算法（纯函数，node 可测，无 DOM） */

/** 计数：字符 / 不含空白 / 词 / 行 */
export function counts(text) {
  const s = String(text == null ? '' : text);
  const chars = Array.from(s).length;
  const charsNoWs = Array.from(s.replace(/\s/g, '')).length;
  const words = s.trim() === '' ? 0 : s.split(/\s+/).length;
  const lines = s === '' ? 0 : s.split('\n').length;
  return { chars, charsNoWs, words, lines };
}

/** 行去重（保留首次出现顺序） */
export function dedupeLines(text) {
  const seen = new Set();
  const out = [];
  for (const l of String(text).split('\n')) {
    if (!seen.has(l)) { seen.add(l); out.push(l); }
  }
  return out.join('\n');
}

/** 行排序：asc | desc | len | lenDesc */
export function sortLines(text, mode = 'asc') {
  const ls = String(text).split('\n');
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  if (mode === 'asc') ls.sort(cmp);
  else if (mode === 'desc') ls.sort((a, b) => cmp(b, a));
  else if (mode === 'len') ls.sort((a, b) => a.length - b.length || cmp(a, b));
  else if (mode === 'lenDesc') ls.sort((a, b) => b.length - a.length || cmp(a, b));
  return ls.join('\n');
}

/** 大小写转换：upper | lower | title */
export function toCase(text, mode = 'lower') {
  const s = String(text);
  if (mode === 'upper') return s.toUpperCase();
  if (mode === 'lower') return s.toLowerCase();
  if (mode === 'title') return s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  return s;
}

/** 每行去首尾空白 */
export function trimLines(text) {
  return String(text).split('\n').map(l => l.trim()).join('\n');
}

/** 删除空白行 */
export function removeEmpty(text) {
  return String(text).split('\n').filter(l => l.trim() !== '').join('\n');
}

/** 加行号（默认从 1 开始，宽度自适应） */
export function addLineNumbers(text, start = 1) {
  const ls = String(text).split('\n');
  const width = String(start + ls.length - 1).length;
  return ls.map((l, i) => String(i + start).padStart(width, ' ') + ': ' + l).join('\n');
}

/** 行逆序 */
export function reverse(text) {
  return String(text).split('\n').reverse().join('\n');
}