/* NovaOS 批量查找替换 —— 代码统计与卫生检查（纯函数，无 DOM，node 可测）
 * 注释判定为启发式（不建词法分析器）：按"整行开头 / 块注释状态机"分类，
 * 行内混排（代码 + 行尾注释）整行计入代码，误差可接受，规则集中在下表便于维护。
 */

export const COMMENT_RULES = {
  js: { line: '//', block: ['/*', '*/'] },
  mjs: { line: '//', block: ['/*', '*/'] },
  cjs: { line: '//', block: ['/*', '*/'] },
  ts: { line: '//', block: ['/*', '*/'] },
  tsx: { line: '//', block: ['/*', '*/'] },
  jsx: { line: '//', block: ['/*', '*/'] },
  java: { line: '//', block: ['/*', '*/'] },
  kt: { line: '//', block: ['/*', '*/'] },
  go: { line: '//', block: ['/*', '*/'] },
  rs: { line: '//', block: ['/*', '*/'] },
  c: { line: '//', block: ['/*', '*/'] },
  h: { line: '//', block: ['/*', '*/'] },
  cpp: { line: '//', block: ['/*', '*/'] },
  cc: { line: '//', block: ['/*', '*/'] },
  hpp: { line: '//', block: ['/*', '*/'] },
  cs: { line: '//', block: ['/*', '*/'] },
  swift: { line: '//', block: ['/*', '*/'] },
  php: { line: '//', block: ['/*', '*/'] },
  css: { line: null, block: ['/*', '*/'] },
  scss: { line: '//', block: ['/*', '*/'] },
  less: { line: '//', block: ['/*', '*/'] },
  py: { line: '#', block: null },
  sh: { line: '#', block: null },
  bash: { line: '#', block: null },
  yml: { line: '#', block: null },
  yaml: { line: '#', block: null },
  toml: { line: '#', block: null },
  rb: { line: '#', block: null },
  ini: { line: '#', block: null },
  conf: { line: '#', block: null },
  groovy: { line: '//', block: ['/*', '*/'] },
  sql: { line: '--', block: ['/*', '*/'] },
  html: { line: null, block: ['<!--', '-->'] },
  htm: { line: null, block: ['<!--', '-->'] },
  xml: { line: null, block: ['<!--', '-->'] },
  md: { line: null, block: ['<!--', '-->'] },
  // vue：script 用 // 与 /* */，template 用 <!-- -->，两套规则都生效
  vue: { line: '//', block: ['/*', '*/'], block2: ['<!--', '-->'] },
  json: { line: null, block: null },
  jsonl: { line: null, block: null },
};

/** 文件名 → 归一化扩展名（无扩展名返回 '(无扩展名)'；'a.test.js' 取 'js'） */
export function extOf(name) {
  const m = String(name || '').match(/\.([A-Za-z0-9]+)$/);
  return m ? m[1].toLowerCase() : '(无扩展名)';
}

export function countLines(text) {
  const s = String(text ?? '');
  return s === '' ? 0 : s.split('\n').length;
}

/**
 * 单文件行分类：→ { total, code, comment, blank }
 * 状态机：进入块注释后直到出现结束符的行都算注释（结束行即使带代码也算注释，启发式）。
 * 支持一个规则带两套块注释（vue）。
 */
export function classifyLines(text, ext) {
  const rule = COMMENT_RULES[ext] || { line: null, block: null };
  const blocks = [rule.block, rule.block2].filter(Boolean);
  let total = 0, code = 0, comment = 0, blank = 0;
  let inBlockClose = null;   // 当前块注释的结束符
  for (const raw of String(text ?? '').split('\n')) {
    total++;
    const line = raw.trim();
    if (!line) { blank++; continue; }
    if (inBlockClose) {
      comment++;
      if (line.includes(inBlockClose)) inBlockClose = null;
      continue;
    }
    let isComment = !!(rule.line && line.startsWith(rule.line));
    if (!isComment) {
      for (const [open, close] of blocks) {
        if (line.startsWith(open)) {
          isComment = true;
          if (!line.slice(open.length).includes(close)) inBlockClose = close;
          break;
        }
      }
    }
    if (isComment) comment++;
    else code++;
  }
  return { total, code, comment, blank };
}

/** 按扩展名聚合：files[{path,ext?,bytes,size?,lines?}] → [{ext, files, bytes, lines}]（bytes 降序） */
export function aggregateByExt(files) {
  const map = new Map();
  for (const f of files || []) {
    const ext = f.ext || extOf(f.path || f.name || '');
    const e = map.get(ext) || { ext, files: 0, bytes: 0, lines: 0 };
    e.files++;
    e.bytes += f.bytes ?? f.size ?? 0;
    e.lines += f.lines ?? 0;
    map.set(ext, e);
  }
  return [...map.values()].sort((a, b) => b.bytes - a.bytes || b.files - a.files);
}

/** Top N 最大文件 */
export function topFiles(files, n = 10) {
  return [...(files || [])]
    .map(f => ({ path: f.path, bytes: f.bytes ?? f.size ?? 0, lines: f.lines ?? 0 }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, n);
}

/** Top N 目录体积（按直接父目录聚合，避免祖先链重复计数） */
export function topDirs(files, n = 10) {
  const map = new Map();
  for (const f of files || []) {
    const p = String(f.path || '');
    const dir = p.slice(0, p.lastIndexOf('/')) || '/';
    const e = map.get(dir) || { dir, files: 0, bytes: 0 };
    e.files++;
    e.bytes += f.bytes ?? f.size ?? 0;
    map.set(dir, e);
  }
  return [...map.values()].sort((a, b) => b.bytes - a.bytes).slice(0, n);
}

/* ---------------- 代码卫生检查 ---------------- */

export const HYGIENE_LABELS = {
  'crlf-mixed': 'CRLF/LF 行尾混用',
  'trailing-ws': '行尾空白',
  'no-eof-nl': '文件末尾缺换行',
  'long-line': '超长行（>200 字符）',
  'mixed-indent': 'Tab 与空格缩进混用',
  'dup-json-key': 'JSON 疑似重复键',
};

/** 超长行阈值（检查与标签共用，便于测试引用） */
export const LONG_LINE_LIMIT = 200;

/**
 * JSON 重复键启发式检测 → 重复出现的键名数组（去重）。
 * 手写字符扫描：跟踪字符串转义；'{' 压入对象层（带 keys 集合），'[' 压入数组层（不查重）；
 * 对象层里 '"key":' 的 key 第二次出现即记为重复。不做 JSON.parse（parse 会静默丢弃重复键）。
 */
export function findDuplicateJsonKeys(text) {
  const s = String(text ?? '');
  const stack = [];   // { obj: boolean, keys?: Set }
  const dups = new Set();
  let inStr = false, esc = false, strStart = -1, curKey = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') { curKey = s.slice(strStart + 1, i); inStr = false; }
      continue;
    }
    if (c === '"') { inStr = true; strStart = i; continue; }
    if (c === '{') { stack.push({ obj: true, keys: new Set() }); curKey = null; continue; }
    if (c === '[') { stack.push({ obj: false }); curKey = null; continue; }
    if (c === '}' || c === ']') { stack.pop(); curKey = null; continue; }
    if (c === ':' && curKey != null) {
      const top = stack[stack.length - 1];
      if (top && top.obj) {
        if (top.keys.has(curKey)) dups.add(curKey);
        else top.keys.add(curKey);
      }
      curKey = null;
      continue;
    }
    if (!/\s/.test(c)) curKey = null;   // 其他 token（值、逗号等）清掉键候选
  }
  return [...dups];
}

/** 单文件卫生问题列表 → [{ key, n, sample }]（key 取自 HYGIENE_LABELS） */
export function checkFileHygiene(path, text, { maxLineLen = LONG_LINE_LIMIT } = {}) {
  const s = String(text ?? '');
  const issues = [];
  const hasCrlf = s.includes('\r\n');
  const hasBareLf = /(?<!\r)\n/.test(s);
  if (hasCrlf && hasBareLf) issues.push({ key: 'crlf-mixed', n: (s.match(/\r\n/g) || []).length, sample: '' });
  const tws = s.match(/[ \t]+(?=\r?\n|$)/g);
  if (tws && tws.length) issues.push({ key: 'trailing-ws', n: tws.length, sample: '' });
  if (s.length && !s.endsWith('\n')) issues.push({ key: 'no-eof-nl', n: 1, sample: '' });
  const lines = s.split('\n');
  let longCount = 0;
  let tabIndent = false, spaceIndent = false;
  for (const line of lines) {
    const stripped = line.replace(/\r$/, '');
    if (stripped.length > maxLineLen) longCount++;
    if (/^\t+/.test(stripped)) tabIndent = true;
    else if (/^ {2,}\S/.test(stripped)) spaceIndent = true;
  }
  if (longCount) issues.push({ key: 'long-line', n: longCount, sample: '' });
  if (tabIndent && spaceIndent) issues.push({ key: 'mixed-indent', n: 1, sample: '' });
  if (/\.jsonl?$/i.test(String(path || '')) || /\.json$/i.test(path || '')) {
    const dups = findDuplicateJsonKeys(s);
    if (dups.length) issues.push({ key: 'dup-json-key', n: dups.length, sample: dups.slice(0, 3).join(', ') });
  }
  return issues;
}

/**
 * 批量卫生检查。files: [{ path, content|text }]
 * → [{ key, label, count(文件数), files: [{ path, n, sample }] }]（按命中数降序，空项省略）
 */
export function checkHygiene(files, opts = {}) {
  const groups = new Map(Object.keys(HYGIENE_LABELS).map(k => [k, []]));
  for (const f of files || []) {
    const text = f.content ?? f.text ?? '';
    for (const issue of checkFileHygiene(f.path, text, opts)) {
      groups.get(issue.key).push({ path: f.path, n: issue.n, sample: issue.sample });
    }
  }
  return [...groups.entries()]
    .filter(([, list]) => list.length)
    .map(([key, list]) => ({ key, label: HYGIENE_LABELS[key], count: list.length, files: list }))
    .sort((a, b) => b.count - a.count);
}
