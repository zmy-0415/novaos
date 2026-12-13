/* NovaOS 开发者工具箱：轻量代码美化纯算法（JS / HTML / CSS）
 * 目标：保留字符串/注释/正则完整性的同时按深度重排缩进。非完美格式化器。
 */

/* ---------- JS ---------- */
export function beautifyJs(src) {
  const s = String(src == null ? '' : src);
  /* 第一遍：保护字符串/模板串/注释/正则 → 占位符 */
  const parts = [];           /* 结构片段（会被重排） */
  const store = [];           /* 保护起来的字面量 */
  let i = 0;
  let buf = '';
  const flush = () => { if (buf) { parts.push({ t: 'code', v: buf }); buf = ''; } };
  const prevMeaningful = () => {
    for (let k = parts.length - 1; k >= 0; k--) {
      const p = parts[k];
      if (p.t === 'code') {
        const v = p.v.replace(/\s+$/, '');
        if (v) return v[v.length - 1];
      }
    }
    return '';
  };
  while (i < s.length) {
    const c = s[i];
    /* 注释 */
    if (c === '/' && s[i + 1] === '/') {
      let j = s.indexOf('\n', i);
      if (j < 0) j = s.length;
      flush();
      parts.push({ t: 'lit', v: s.slice(i, j) });
      i = j;
      continue;
    }
    if (c === '/' && s[i + 1] === '*') {
      let j = s.indexOf('*/', i + 2);
      j = j < 0 ? s.length : j + 2;
      flush();
      parts.push({ t: 'lit', v: s.slice(i, j) });
      i = j;
      continue;
    }
    /* 字符串 / 模板串 */
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < s.length) {
        if (s[j] === '\\') { j += 2; continue; }
        if (s[j] === c) { j++; break; }
        if (c !== '`' && s[j] === '\n') break;
        j++;
      }
      flush();
      parts.push({ t: 'lit', v: s.slice(i, j) });
      i = j;
      continue;
    }
    /* 正则字面量（启发式：前一个有意义字符决定） */
    if (c === '/') {
      const pm = prevMeaningful();
      const regexAllowed = pm === '' || '(,=:[!&|?{};+-*%~^<>'.includes(pm);
      if (regexAllowed) {
        let j = i + 1;
        let inClass = false;
        while (j < s.length) {
          if (s[j] === '\\') { j += 2; continue; }
          if (s[j] === '[') inClass = true;
          else if (s[j] === ']') inClass = false;
          else if (s[j] === '/' && !inClass) { j++; break; }
          else if (s[j] === '\n') break;
          j++;
        }
        while (j < s.length && /[gimsuy]/.test(s[j])) j++;
        flush();
        parts.push({ t: 'lit', v: s.slice(i, j) });
        i = j;
        continue;
      }
    }
    /* 结构字符 */
    if ('{}();'.includes(c) || c === ',' ) {
      flush();
      parts.push({ t: 'code', v: c });
      i++;
      continue;
    }
    buf += c;
    i++;
  }
  flush();

  /* 第二遍：重排 */
  const out = [];
  let depth = 0;
  let line = '';
  const indent = () => '  '.repeat(Math.max(0, depth));
  const pushLine = () => { if (line.trim() || out.length === 0) out.push(indent() + line.trim()); line = ''; };
  for (const p of parts) {
    if (p.t === 'lit') {
      line += (line && !line.endsWith(' ') ? ' ' : '') + p.v;
      continue;
    }
    const v = p.v;
    if (v === '{' || v === '(' || v === '[') {
      line += v;
      if (v === '{') { pushLine(); depth++; }
      else line += ' ';
    } else if (v === '}' || v === ')' || v === ']') {
      if (v === '}') { pushLine(); depth = Math.max(0, depth - 1); }
      line += v;
      pushLine();
    } else if (v === ';') {
      line += v;
      pushLine();
    } else if (v === ',') {
      line += v + ' ';
    } else {
      if (line && !line.endsWith(' ') && !line.endsWith('(') && !line.endsWith('[') && !/[\s([{}]/.test(line[line.length - 1])) line += ' ';
      line += v;
    }
  }
  pushLine();
  return out.join('\n');
}

/* ---------- CSS ---------- */
export function beautifyCss(src) {
  const s = String(src == null ? '' : src);
  const out = [];
  let depth = 0;
  let line = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '{') {
      line += ' {';
      out.push('  '.repeat(depth) + line.trim());
      line = '';
      depth++;
    } else if (c === '}') {
      if (line.trim()) out.push('  '.repeat(depth) + line.trim() + (line.trim().endsWith(';') ? '' : ''));
      line = '';
      depth = Math.max(0, depth - 1);
      out.push('  '.repeat(depth) + '}');
    } else if (c === ';') {
      line += ';';
      out.push('  '.repeat(depth) + line.trim());
      line = '';
    } else if (c === '\n' || c === '\r') {
      if (line.trim()) out.push('  '.repeat(depth) + line.trim());
      line = '';
    } else {
      line += c;
    }
  }
  if (line.trim()) out.push('  '.repeat(depth) + line.trim());
  return out.join('\n');
}

/* ---------- HTML ---------- */
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

export function beautifyHtml(src) {
  const s = String(src == null ? '' : src);
  const tokens = s.replace(/>\s*</g, '>\n<').split('\n');
  const out = [];
  let depth = 0;
  for (const raw of tokens) {
    const tok = raw.trim();
    if (!tok) continue;
    const close = /^<\//.test(tok);
    const selfClose = /\/>$/.test(tok);
    const nameM = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(tok);
    const name = nameM ? nameM[1].toLowerCase() : '';
    const isVoid = VOID_TAGS.has(name) || selfClose;
    if (close) depth = Math.max(0, depth - 1);
    out.push('  '.repeat(depth) + tok);
    if (!close && !isVoid && /^<[a-zA-Z]/.test(tok) && !/<\//.test(tok.slice(1))) depth++;
  }
  return out.join('\n');
}