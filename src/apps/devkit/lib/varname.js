/* 变量命名风格转换纯函数（node 可测） */

/** 把任意风格的名字拆成单词数组 */
export function splitWords(name) {
  const s = String(name == null ? '' : name).trim();
  if (!s) return [];
  const words = [];
  /* 按非字母数字切分 */
  const chunks = s.split(/[^A-Za-z0-9]+/).filter(Boolean);
  for (const chunk of chunks) {
    /* camelCase/PascalCase 边界 + 数字边界 */
    const parts = chunk
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .split(/\s+/);
    for (const p of parts) if (p) words.push(p);
  }
  return words;
}

const lower = (w) => w.toLowerCase();
const upper = (w) => w.toUpperCase();
const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

/** 各种风格的连接函数 */
export const STYLES = {
  camel: (ws) => ws.map((w, i) => (i === 0 ? lower(w) : cap(w))).join(''),
  pascal: (ws) => ws.map(cap).join(''),
  snake: (ws) => ws.map(lower).join('_'),
  constant: (ws) => ws.map(upper).join('_'),
  kebab: (ws) => ws.map(lower).join('-'),
  path: (ws) => ws.map(lower).join('/'),
  dot: (ws) => ws.map(lower).join('.'),
  title: (ws) => ws.map(cap).join(' '),
};

export const STYLE_NAMES = Object.keys(STYLES);

/** 转换；未知风格抛错 */
export function convert(name, style) {
  const words = splitWords(name);
  const fn = STYLES[style];
  if (!fn) throw new Error('未知风格: ' + style);
  return fn(words);
}

/** 简单猜测输入风格（用于提示） */
export function guessStyle(name) {
  const s = String(name || '');
  if (/^[A-Z0-9]+(_[A-Z0-9]+)*$/.test(s)) return 'constant';
  if (s.includes('_')) return 'snake';
  if (s.includes('-')) return 'kebab';
  if (s.includes('.')) return 'dot';
  if (/^[a-z]/.test(s) && /[A-Z]/.test(s)) return 'camel';
  if (/^[A-Z]/.test(s) && /[a-z]/.test(s)) return 'pascal';
  return 'plain';
}