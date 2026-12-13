/* NovaOS Git 工作台 —— unified diff 文本 → 行模型（纯函数，node 可测）
 *
 * 模型结构：
 * buildDiffModel(text, { maxLines = 2000, wordDiff = false }) → {
 *   sections: [{
 *     oldPath, newPath,            // 来自 --- / +++ 头（已剥 a/ b/ 前缀，/dev/null → null）
 *     preamble: [line],            // diff --git / index / mode / similarity 等头部行
 *     hunks: [{
 *       header,                    // 原文 @@ -l,s +l,s @@ tail
 *       oldStart, oldLines, newStart, newLines,   // 省略的计数按 1 计算（unified 惯例）
 *       lines: [{
 *         kind: 'hunk'|'ctx'|'add'|'del'|'msg',
 *         text,                    // 去掉首列标记后的内容
 *         oldNo, newNo,            // 行号（msg/hunk 为 null）
 *         words: [{t:'eq'|'del'|'ins', s}] | undefined,  // wordDiff=true 时成对附加
 *       }]
 *     }],
 *     adds, dels,                  // 该区段增删行计数
 *   }],
 *   totalLines, truncated,         // 超过 maxLines 停止解析并置 truncated
 *   adds, dels, files,             // 汇总
 * }
 */

/** 解析 @@ 头；畸形时返回 null（该行仍按 hunk 头渲染） */
export function parseHunkHeader(line) {
  const m = String(line).match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
  if (!m) return null;
  return {
    oldStart: +m[1], oldLines: m[2] === undefined ? 1 : +m[2],
    newStart: +m[3], newLines: m[4] === undefined ? 1 : +m[4],
  };
}

/** 词级 diff（LCS）：token 数超限时退化为整行替换，避免大文件卡顿 */
export function diffWords(a, b) {
  const tok = (s) => String(s).match(/\s+|\w+|[^\s\w]/g) || [];
  const wa = tok(a), wb = tok(b);
  if (wa.length * wb.length > 250000 || wa.length + wb.length > 4000) {
    return [{ t: 'del', s: a }, { t: 'ins', s: b }];
  }
  const n = wa.length, m = wb.length;
  // dp[i][j] = wa[i:]+wb[j:] 的 LCS 长度
  const dp = new Uint32Array((n + 1) * (m + 1));
  const at = (i, j) => dp[i * (m + 1) + j];
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * (m + 1) + j] = wa[i] === wb[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const out = [];
  const push = (t, s) => {
    const last = out[out.length - 1];
    if (last && last.t === t) last.s += s; else out.push({ t, s });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (wa[i] === wb[j]) { push('eq', wa[i]); i++; j++; }
    else if (at(i + 1, j) >= at(i, j + 1)) { push('del', wa[i++]); }
    else { push('ins', wb[j++]); }
  }
  while (i < n) push('del', wa[i++]);
  while (j < m) push('ins', wb[j++]);
  return out;
}

/** 成对给 连续删除块 vs 连续新增块 附加词级 tokens */
function attachWordDiff(lines) {
  let i = 0;
  while (i < lines.length) {
    if (lines[i].kind !== 'del') { i++; continue; }
    let d = i; while (d < lines.length && lines[d].kind === 'del') d++;
    let a = d; while (a < lines.length && lines[a].kind === 'add') a++;
    const pair = Math.min(d - i, a - d);
    for (let k = 0; k < pair; k++) {
      const toks = diffWords(lines[i + k].text, lines[d + k].text);
      lines[i + k].words = toks;
      lines[d + k].words = toks;
    }
    i = a;
  }
}

/** 剥掉 a/ b/ 前缀与时间戳尾巴，得到可显示路径 */
function cleanDiffPath(raw) {
  let s = String(raw).trim();
  if (s === '/dev/null') return null;
  s = s.replace(/\t.*$/, '');            // "--- a/file\t2024-01-01" 制表符尾巴
  if (s.startsWith('a/') || s.startsWith('b/')) return s.slice(2);
  return s;
}

export function buildDiffModel(text, { maxLines = 2000, wordDiff = false } = {}) {
  const model = { sections: [], totalLines: 0, truncated: false, adds: 0, dels: 0, files: 0 };
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop(); // 末尾换行产生的空尾元素
  let cur = null, hunk = null, oldNo = 0, newNo = 0, count = 0;

  const newSection = () => {
    cur = { oldPath: null, newPath: null, preamble: [], hunks: [], adds: 0, dels: 0 };
    model.sections.push(cur);
    hunk = null;
  };
  const bump = () => { count++; model.totalLines++; };

  for (const rawLine of lines) {
    if (count >= maxLines) { model.truncated = true; break; }
    let line = rawLine;
    if (line.startsWith('diff --git ')) { newSection(); cur.preamble.push(line); bump(); continue; }
    if (!cur && !/^(---|\+\+|@@)/.test(line)) {
      // 裸 diff（无 diff --git 头）：遇到 --- 时懒建区段
      if (!line.startsWith('--- ')) { continue; }
    }
    if (!cur) newSection();

    if (line.startsWith('--- ')) { cur.oldPath = cleanDiffPath(line.slice(4)); cur.preamble.push(line); hunk = null; bump(); continue; }
    if (line.startsWith('+++ ')) { cur.newPath = cleanDiffPath(line.slice(4)); cur.preamble.push(line); bump(); continue; }
    if (line.startsWith('@@')) {
      const h = parseHunkHeader(line);
      hunk = {
        header: line,
        oldStart: h?.oldStart ?? 0, oldLines: h?.oldLines ?? 0,
        newStart: h?.newStart ?? 0, newLines: h?.newLines ?? 0,
        lines: [{ kind: 'hunk', text: line, oldNo: null, newNo: null }],
      };
      cur.hunks.push(hunk);
      if (h) { oldNo = h.oldStart; newNo = h.newStart; }
      bump();
      continue;
    }
    if (/^(index |new file mode|deleted file mode|old mode|new mode|similarity |rename from |rename to |Binary files|GIT binary patch|literal |delta )/.test(line)) {
      cur.preamble.push(line); bump(); continue;
    }
    if (line.startsWith('\\')) {
      if (hunk) { hunk.lines.push({ kind: 'msg', text: line, oldNo: null, newNo: null }); bump(); }
      continue;
    }
    if (!hunk) { // diff 正文外没有 hunk 的行（如 merge 冲突提示）忽略但计数
      continue;
    }
    const mark = line[0];
    if (mark === '+') {
      hunk.lines.push({ kind: 'add', text: line.slice(1), oldNo: null, newNo: newNo++ });
      cur.adds++; model.adds++; bump();
    } else if (mark === '-') {
      hunk.lines.push({ kind: 'del', text: line.slice(1), oldNo: oldNo++, newNo: null });
      cur.dels++; model.dels++; bump();
    } else if (mark === ' ' || line === '') {
      hunk.lines.push({ kind: 'ctx', text: line.slice(1), oldNo: oldNo++, newNo: newNo++ });
      bump();
    } else {
      // 其它前缀（例如 \r 场景或损坏输出）当上下文处理
      hunk.lines.push({ kind: 'ctx', text: line, oldNo: oldNo++, newNo: newNo++ });
      bump();
    }
  }
  model.files = model.sections.length;
  if (wordDiff) for (const s of model.sections) for (const h of s.hunks) attachWordDiff(h.lines);
  return model;
}

/** 把行模型序列化回纯文本（复制按钮用，不依赖 DOM） */
export function modelToText(model) {
  const out = [];
  for (const s of model.sections) {
    out.push(...s.preamble);
    for (const h of s.hunks) {
      for (const l of h.lines) {
        if (l.kind === 'hunk') out.push(l.text);
        else if (l.kind === 'msg') out.push(l.text);
        else out.push((l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' ') + l.text);
      }
    }
  }
  return out.join('\n');
}
