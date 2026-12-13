/* NovaOS 编辑器 —— 轻量语法高亮（零依赖）
 * 思路：每种语言一组 sticky 正则按优先级在当前位置试匹配，命中则包一个 span，
 * 未命中字符原样 escape 输出。规则少而准，够用即可。
 */

const esc = (s) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

/* token 类：tok-cmt 注释 tok-str 字符串 tok-kw 关键字 tok-num 数字 tok-fn 函数 tok-key 键名 tok-op 符号 tok-tag 标签 */
const RULES = {
  js: [
    [/\/\*[\s\S]*?\*\/|\/\/[^\n]*/, 'tok-cmt'],
    [/`(?:\\.|\$\{[^`]*\}|[^`\\])*`?/, 'tok-str'],
    [/"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/, 'tok-str'],
    [/\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|super|import|export|from|default|try|catch|finally|throw|async|await|yield|typeof|instanceof|in|of|delete|void|this|null|undefined|true|false|static|get|set)\b/, 'tok-kw'],
    [/\b0[xX][0-9a-fA-F]+\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/, 'tok-num'],
    [/[A-Za-z_$][\w$]*(?=\s*\()/, 'tok-fn'],
    [/[A-Za-z_$][\w$]*/, ''],
    [/[{}()[\].,;:?!<>+\-*/%&|^~=]+/, 'tok-op'],
  ],
  json: [
    [/"(?:\\.|[^"\\])*"(?=\s*:)/, 'tok-key'],
    [/"(?:\\.|[^"\\])*"/, 'tok-str'],
    [/\b-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/, 'tok-num'],
    [/\b(?:true|false|null)\b/, 'tok-kw'],
    [/[{}[\]:,]/, 'tok-op'],
  ],
  css: [
    [/\/\*[\s\S]*?\*\//, 'tok-cmt'],
    [/"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/, 'tok-str'],
    [/@[\w-]+/, 'tok-kw'],
    [/--[\w-]+/, 'tok-var'],
    [/#(?:[0-9a-fA-F]{3,8})\b/, 'tok-num'],
    [/\b\d+(?:\.\d+)?(?:px|em|rem|vh|vw|vmin|vmax|%|s|ms|fr|deg)?\b/, 'tok-num'],
    [/\.[-\w]+|#[-\w]+|&|::?[-\w]+/, 'tok-fn'],
    [/\b[a-z-]+(?=\s*:)/, 'tok-key'],
    [/[{}();:,>+~*]/, 'tok-op'],
  ],
  html: [
    [/<!--[\s\S]*?-->/, 'tok-cmt'],
    [/<!DOCTYPE[^>]*>/i, 'tok-kw'],
    [/<\/?[a-zA-Z][\w-]*/, 'tok-tag'],
    [/"(?:[^"\\])*"|'(?:[^'\\])*'/, 'tok-str'],
    [/[a-zA-Z-]+(?==)/, 'tok-key'],
    [/\/?>/, 'tok-tag'],
    [/\b\d+\b/, 'tok-num'],
  ],
  md: [
    /* 行首锚的三条规则必须带 m 标志：sticky 模式下没有 m 时 ^ 只能匹配整串开头，
       第 2 行起的标题/引用/列表都不会被高亮 */
    [/^#{1,6} [^\n]*/m, 'tok-key'],
    [/```[\s\S]*?```|`[^`\n]+`/, 'tok-str'],
    [/\*\*[^*\n]+\*\*/, 'tok-strong'],
    [/\*[^*\n]+\*|_[^_\n]+_/, ''],
    [/\[[^\]\n]*\]\([^)\n]*\)/, 'tok-fn'],
    [/^>[^\n]*/m, 'tok-cmt'],
    [/^\s*[-*+] |^\s*\d+\. /m, 'tok-op'],
    [/^\s*\|.*\|\s*$/m, ''],
  ],
};

/* 扩展名 → 语言 */
export function langOf(path = '') {
  const ext = (String(path).match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();
  if (['js', 'mjs', 'jsx', 'ts'].includes(ext)) return 'js';
  if (ext === 'json') return 'json';
  if (ext === 'css') return 'css';
  if (['html', 'htm', 'xml', 'svg'].includes(ext)) return 'html';
  if (ext === 'md' || ext === 'markdown') return 'md';
  return null;
}

export function langLabel(lang) {
  return { js: 'JavaScript', json: 'JSON', css: 'CSS', html: 'HTML', md: 'Markdown' }[lang] || '纯文本';
}

const MAX_HL = 300 * 1024;   // 超大文本跳过高亮，保证输入流畅

/**
 * 语法高亮：返回 HTML（已转义）。
 * 实现：位置指针 + sticky 正则逐类尝试；命中则输出 span 并跳过该长度。
 */
export function highlight(code, lang) {
  const rules = RULES[lang];
  if (!rules || !code || code.length > MAX_HL) return esc(code ?? '');
  let pos = 0, out = '';
  const n = code.length;
  /* 统一补 sticky（y）标志；原规则自带的 m 等标志原样保留 */
  const reCache = rules.map(([re]) =>
    new RegExp(re.source, re.flags.includes('y') ? re.flags : re.flags + 'y'));
  while (pos < n) {
    let matched = false;
    for (let i = 0; i < rules.length; i++) {
      const re = reCache[i];
      re.lastIndex = pos;
      const m = re.exec(code);
      if (m && m.index === pos && m[0].length > 0) {
        const cls = rules[i][1];
        out += cls ? `<span class="${cls}">${esc(m[0])}</span>` : esc(m[0]);
        pos += m[0].length;
        matched = true;
        break;
      }
    }
    if (!matched) { out += esc(code[pos]); pos++; }
  }
  return out;
}
