/* 代码工作台纯逻辑（node 可测）：光标行列 / 行首偏移 / 滚动定位 */
export const LINE_H = 20;   // 与 workbench.css 的 .wb-ta/.wb-hl/.wb-gutter line-height 保持一致

/** 由 textarea 光标偏移计算 1 起的行列 */
export function caretPos(text = '', offset = 0) {
  const s = String(text);
  const end = Math.max(0, Math.min(Number(offset) || 0, s.length));
  let line = 1, col = 1;
  for (let i = 0; i < end; i++) {
    if (s.charCodeAt(i) === 10) { line++; col = 1; } else col++;
  }
  return { line, col };
}

/** 第 line 行（1 起）行首在 text 中的字符偏移 */
export function lineStart(text = '', line = 1) {
  if (line <= 1) return 0;
  let pos = 0;
  for (let i = 1; i < line; i++) {
    const nl = text.indexOf('\n', pos);
    if (nl < 0) return text.length;
    pos = nl + 1;
  }
  return pos;
}

/** 让第 line 行大致落在视口中部（上限由浏览器 clamp） */
export function scrollForLine(line = 1, viewH = 400, lineH = LINE_H) {
  const top = (Math.max(1, line) - 1) * lineH;
  return Math.max(0, Math.floor(top - (viewH - lineH) / 2));
}

/** 归一化 file:line / file:行 记法，供终端输出点击跳转 */
export function parseFileLine(s = '') {
  const m = /^(.+?):(\d+)(?::\d+)?$/.exec(String(s).trim());
  if (!m) return null;
  return { path: m[1], line: Number(m[2]) };
}

/** 输出文本中的 file:line 记号（支持 CJK 路径与 Windows 盘符） */
export const FILE_LINE_RE = /((?:[A-Za-z]:[\\/]|~\/|\.\/|\/)?[^\s:<>"'|]+\.[A-Za-z][A-Za-z0-9]{0,5}):(\d{1,7})/g;

/** 把已 HTML 转义的文本中的 file:line 包成可点击 span（cls 由调用方定） */
export function linkifyFileLines(escapedText, cls = 't-jump') {
  return String(escapedText).replace(FILE_LINE_RE,
    (m, p, ln) => `<span class="${cls}" data-path="${p}" data-line="${ln}" title="点击在代码工作台打开">${m}</span>`);
}

/** Ctrl+P 模糊匹配：子序列 + 打分（连续/词首/ basename 命中加权），按分降序 */
export function fuzzyFilter(query, items, getPath = (x => x)) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return [];
  const scored = [];
  for (const it of items) {
    const path = String(getPath(it) || '');
    const name = path.split('/').filter(Boolean).pop() || path;
    const hay = name.toLowerCase();
    let qi = 0, score = 0, prev = -2;
    for (let hi = 0; hi < hay.length && qi < q.length; hi++) {
      if (hay[hi] !== q[qi]) continue;
      score += 2;
      if (hi === prev + 1) score += 3;                       // 连续段
      if (hi === 0 || /[.\-_\/]/.test(hay[hi - 1])) score += 2;  // 词首
      prev = hi; qi++;
    }
    if (qi < q.length) {
      // basename 不中则退到全路径子序列（低权重）
      const hp = path.toLowerCase();
      let i2 = 0, ok = true;
      for (const ch of q) { const at = hp.indexOf(ch, i2); if (at < 0) { ok = false; break; } i2 = at + 1; }
      if (!ok) continue;
      score = 1;
    }
    if (name.toLowerCase().startsWith(q)) score += 6;
    scored.push({ it, score });
  }
  return scored.sort((a, b) => b.score - a.score).map(x => x.it);
}
