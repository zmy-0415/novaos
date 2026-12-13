/* 工作台编辑内核 —— 纯文本操作（无 DOM），全部可在 Node 单测
 *
 * 约定：每个函数接收 (text, selStart, selEnd, opts)，返回新的文本与选区，
 * 由 app.js 负责写回 textarea 并恢复光标。之所以做成纯函数：
 * 这些行为（缩进/配对/移动行/正则替换）最容易在边界上出错，必须能脱离浏览器验证。
 *
 * 为什么不用 contenteditable：textarea + 透明 overlay 的取舍是"原生撤销栈 + 输入法可靠"，
 * 代价是拿不到装饰层（错误波浪线、多光标）。这里在 textarea 能力范围内尽量贴近 VSCode 手感。
 */

const PAIRS = { '(': ')', '[': ']', '{': '}', "'": "'", '"': '"', '`': '`' };
const CLOSERS = new Set(Object.values(PAIRS));
const MAX_MATCHES = 5000;

export const indentOf = (line) => (line.match(/^[ \t]*/) || [''])[0];

/** Enter：继承上一行缩进；行尾是 { [ ( : 时再进一层；光标在成对括号中间时撑开成三行 */
export function onEnter(text, selStart, selEnd, { indent = '  ' } = {}) {
  const ls = lineStartAt(text, selStart);
  const line = text.slice(ls, selStart);
  const base = indentOf(line);
  const trimmed = line.trimEnd();
  /* 只看行尾那一个字符：'function f() {' 要进层，'if (a)' 不要 */
  const opens = /[{[(]$/.test(trimmed) || (/:$/.test(trimmed) && !/^\s*(?:case\b|default\s*:)/.test(line));
  const nextChar = text[selEnd] || '';
  if (selStart === selEnd && opens && CLOSERS.has(nextChar)) {
    const insert = '\n' + base + indent + '\n' + base + nextChar;
    return { insert, caret: 1 + base.length + indent.length, replaceEnd: selEnd + 1 };
  }
  return { insert: '\n' + (opens ? base + indent : base), caret: 1 + (opens ? base + indent : base).length, replaceEnd: selEnd };
}

/** 输入括号/引号：自动补对；选中一段文本时把它包起来；光标正对着闭合符则跳过 */
export function onPair(text, selStart, selEnd, ch) {
  if (selStart === selEnd && CLOSERS.has(ch) && text[selStart] === ch) return { skip: 1 };
  const close = PAIRS[ch];
  if (!close) return null;
  if (selStart !== selEnd) {
    const picked = text.slice(selStart, selEnd);
    return { insert: ch + picked + close, caret: 1 + picked.length + 1, replaceEnd: selEnd };
  }
  return { insert: ch + close, caret: 1, replaceEnd: selEnd };
}

/** 退格时若光标夹在成对符号中间，一次删掉两个 */
export function onBackspace(text, selStart, selEnd) {
  if (selStart !== selEnd || selStart === 0) return null;
  const close = PAIRS[text[selStart - 1]];
  return close && text[selStart] === close ? { from: selStart - 1, to: selStart + 1 } : null;
}

/** Tab / Shift+Tab：对跨越的行整体缩进或反缩进；无选区时插入一个缩进单位 */
export function indentLines(text, selStart, selEnd, { indent = '  ', outdent = false } = {}) {
  const from = lineStartAt(text, selStart);
  const toLineEnd = text.indexOf('\n', Math.max(selEnd - 1, from));
  const to = toLineEnd < 0 ? text.length : toLineEnd;
  const block = text.slice(from, to);
  const lines = block.split('\n');
  let delta = 0;
  const next = lines.map((l, i) => {
    if (outdent) {
      if (indent === '\t') { if (l.startsWith('\t')) { if (!i) delta -= 1; return l.slice(1); } }
      const cut = Math.min(indent.length, indentOf(l).length);
      if (cut) { if (!i) delta -= cut; return l.slice(cut); }
      return l;
    }
    if (!l.length && lines.length === 1) return l;
    if (!i) delta += indent.length;
    return indent + l;
  }).join('\n');
  if (!outdent && lines.length === 1 && !text.slice(from, selStart).trim()) {
    /* 单行且光标前无内容：直接给一个缩进单位即可 */
    return { text, start: selStart + indent.length, end: selEnd + indent.length, insert: indent, replaceFrom: selStart, replaceTo: selEnd };
  }
  return { text: text.slice(0, from) + next + text.slice(to), start: selStart + delta, end: selEnd + delta };
}

/** Ctrl+/：整行注释开关（全部已注释 → 取消；否则只给未注释的行加，不产生 ////） */
export function toggleComment(text, selStart, selEnd, prefix) {
  if (!prefix) return null;
  const from = lineStartAt(text, selStart);
  const toLineEnd = text.indexOf('\n', Math.max(selEnd - 1, from));
  const to = toLineEnd < 0 ? text.length : toLineEnd;
  const lines = text.slice(from, to).split('\n');
  const real = lines.filter(l => l.trim());
  if (!real.length) return null;
  const marked = (l) => l.trimStart().startsWith(prefix);
  const allCommented = real.every(marked);
  let delta = 0;
  let counted = false;
  const next = lines.map(l => {
    if (!l.trim()) return l;
    let out;
    if (allCommented) {
      const idx = l.indexOf(prefix);
      const cut = l[idx + prefix.length] === ' ' ? prefix.length + 1 : prefix.length;
      out = l.slice(0, idx) + l.slice(idx + cut);
    } else {
      out = marked(l) ? l : prefix + l;
    }
    if (!counted) { delta = out.length - l.length; counted = true; }
    return out;
  }).join('\n');
  return { text: text.slice(0, from) + next + text.slice(to), start: selStart + delta, end: selEnd + delta };
}

/** Ctrl+Shift+K：删除整行（含换行符） */
export function deleteLine(text, selStart, selEnd) {
  const from = lineStartAt(text, selStart);
  let to = text.indexOf('\n', Math.max(selEnd - 1, from));
  to = to < 0 ? text.length : to + 1;
  if (to > text.length) to = text.length;
  return { text: text.slice(0, from) + text.slice(to), caret: Math.min(from, text.length) };
}

/** Alt+↓（也支持 Shift+Alt+↓ 的 VSCode 复制语义）：复制当前/选中行 */
export function duplicateLine(text, selStart, selEnd) {
  const from = lineStartAt(text, selStart);
  let to = text.indexOf('\n', Math.max(selEnd - 1, from));
  const lastLine = to < 0;
  to = lastLine ? text.length : to + 1;
  const block = text.slice(from, to);
  /* 文件末行没有换行符时，复制要自己补一个 */
  const add = lastLine ? '\n' + block : block;
  return { text: text.slice(0, to) + add + text.slice(to), start: selStart + add.length, end: selEnd + add.length };
}

/** Alt+↑/↓：把选中的整块行与相邻行交换 */
export function moveLines(text, selStart, selEnd, dir) {
  const from = lineStartAt(text, selStart);
  const toLineEnd = text.indexOf('\n', Math.max(selEnd - 1, from));
  const to = toLineEnd < 0 ? text.length : toLineEnd;
  if (dir < 0) {
    if (from === 0) return null;
    const prevStart = text.lastIndexOf('\n', from - 2) + 1;
    const block = text.slice(from, to + 1);
    const prev = text.slice(prevStart, from);
    return { text: text.slice(0, prevStart) + block + prev + text.slice(to + 1), start: selStart - (from - prevStart), end: selEnd - (from - prevStart) };
  }
  if (to >= text.length) return null;
  let nextEnd = text.indexOf('\n', to + 1);
  if (nextEnd < 0) nextEnd = text.length;
  const block = text.slice(to + 1, nextEnd + 1);
  const mine = text.slice(from, to + 1);
  return { text: text.slice(0, from) + block + mine + text.slice(nextEnd + 1), start: selStart + block.length, end: selEnd + block.length };
}

/** Ctrl+D：无选区时选中光标处的单词，有选区时选中下一处相同文本 */
export function selectWordOrNext(text, selStart, selEnd) {
  if (selStart === selEnd) {
    const b = wordBounds(text, selStart);
    return b && b.end > b.start ? { start: b.start, end: b.end } : null;
  }
  const picked = text.slice(selStart, selEnd);
  if (!picked) return null;
  const at = text.indexOf(picked, selEnd);
  return at < 0 ? null : { start: at, end: at + picked.length };
}

export function wordBounds(text, pos) {
  const before = text.slice(0, pos).match(/[\w$@]+$/);
  const after = text.slice(pos).match(/^[\w$@]+/);
  const start = before ? pos - before[0].length : pos;
  const end = after ? pos + after[0].length : pos;
  return { start, end };
}

export function lineStartAt(text, pos) { return text.lastIndexOf('\n', pos - 1) + 1; }

/**
 * 查找：支持大小写、全词、正则。非法正则不抛错而是退回字面量匹配（用户边打字边搜是常态）。
 * 命中项带 exec 的 groups，供替换里的 $1 引用。
 * @returns {{matches: Array<{start:number,end:number,groups:Array}>, error: string}}
 */
export function findMatches(text, query, { caseSensitive = false, wholeWord = false, regex = false } = {}) {
  if (!query) return { matches: [], error: '' };
  let re;
  let error = '';
  try {
    /* 只转义查询本身：把整段（含 (?<!…) 包装）一起 escapeRe 会让全词永远搜不到 */
    const core = regex ? query : escapeRe(query);
    const body = wholeWord ? `(?<![\\w$])${core}(?![\\w$])` : core;
    re = new RegExp(body, caseSensitive ? 'g' : 'gi');
  } catch (e) {
    /* 正则非法（或环境不支持 lookbehind）：退回字面量 */
    error = String((e && e.message) || e);
    try { re = new RegExp(escapeRe(query), caseSensitive ? 'g' : 'gi'); }
    catch { return { matches: [], error }; }
  }
  const matches = [];
  let m;
  while ((m = re.exec(text))) {
    if (m[0].length === 0) { re.lastIndex++; continue; }   // 空匹配会死循环
    matches.push({ start: m.index, end: m.index + m[0].length, groups: m });
    if (matches.length >= MAX_MATCHES) break;
  }
  return { matches, error };
}

/** 替换单个命中 */
export function replaceAt(text, match, replacement, { regex = false } = {}) {
  const value = regex && match.groups ? expandTemplate(match.groups, replacement) : replacement;
  return { text: text.slice(0, match.start) + value + text.slice(match.end), caret: match.start + value.length };
}

/** 全部替换：从后往前，避免命中位置失效；正则命中支持 $1 分组引用 */
export function replaceAll(text, matches, replacement, { regex = false } = {}) {
  let out = text;
  for (let i = matches.length - 1; i >= 0; i--) {
    const mt = matches[i];
    const value = regex && mt.groups ? expandTemplate(mt.groups, replacement) : replacement;
    out = out.slice(0, mt.start) + value + out.slice(mt.end);
  }
  return { text: out, count: matches.length };
}

function expandTemplate(groups, replacement) {
  return String(replacement).replace(/\$(\d|&)/g, (_, g) => {
    if (g === '&') return groups[0] ?? '';
    return groups[Number(g)] ?? '';
  });
}

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 语言 → 行注释前缀（Ctrl+/ 用） */
export function commentPrefix(lang) {
  switch (lang) {
    case 'js': case 'ts': case 'css': case 'json5': return '//';
    case 'py': case 'sh': case 'yaml': case 'yml': return '#';
    case 'html': case 'xml': case 'md': return null;   // 块注释或无意义，交给不做处理
    default: return '//';
  }
}
