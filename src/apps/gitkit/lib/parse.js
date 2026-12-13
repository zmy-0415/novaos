/* NovaOS Git 工作台 —— git 机器可读输出解析（纯函数，node 可测）
 * 覆盖：porcelain v1 状态、\x1f 分隔的 log/branch、diff --stat、package.json scripts。
 */

export const GS = '\u001f'; // unit separator，log/branch 的字段分隔符

/** git 按 core.quotePath 输出的八进制转义引号路径 → 原始字符串（UTF-8）
 * 实现：把引号内容还原为字节流（字面字符取码点，非 ASCII 兜底走 UTF-8 编码），
 * 整体用 TextDecoder 解码，保证 \344\270\255 这类多字节序列与转义顺序无关地正确还原。
 */
export function unquoteGitPath(raw) {
  const s = String(raw);
  if (!(s.length >= 2 && s.startsWith('"') && s.endsWith('"'))) return s;
  const inner = s.slice(1, -1);
  const bytes = [];
  const enc = new TextEncoder();
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c !== '\\') {
      const code = c.charCodeAt(0);
      if (code < 128) bytes.push(code);
      else for (const b of enc.encode(c)) bytes.push(b);
      continue;
    }
    const n = inner[i + 1];
    if (n === undefined) { bytes.push(92); break; }         // 结尾孤立反斜杠按字面量
    if (n >= '0' && n <= '7') {
      let v = 0, j = i + 1, cnt = 0;
      while (j < inner.length && cnt < 3 && inner[j] >= '0' && inner[j] <= '7') { v = v * 8 + (inner.charCodeAt(j) - 48); j++; cnt++; }
      bytes.push(v); i = j - 1; continue;
    }
    const map = { '"': 34, '\\': 92, a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11 };
    if (n in map) { bytes.push(map[n]); i++; continue; }
    for (const b of enc.encode(n)) bytes.push(b); i++;      // 未知转义按字面量
  }
  return new TextDecoder('utf-8').decode(Uint8Array.from(bytes));
}

/** 在引号外查找 ' -> ' 分隔（重命名行用） */
function splitRename(rest) {
  let q = false;
  for (let i = 0; i + 3 <= rest.length; i++) {
    const c = rest[i];
    if (c === '"') { q = !q; continue; }
    if (!q && c === ' ' && rest[i + 1] === '-' && rest[i + 2] === '>' && rest[i + 3] === ' ') {
      return [rest.slice(0, i), rest.slice(i + 4)];
    }
  }
  return [null, rest];
}

/** XY 状态码 → 中文标签 */
export function statusLabel(x, y) {
  if (x === '?' && y === '?') return '未跟踪';
  if (x === '!' && y === '!') return '被忽略';
  if (x === 'U' || y === 'U') return '冲突';
  if (x === 'A') return '新增(暂存)';
  if (x === 'M' && y === ' ') return '已修改(暂存)';
  if (x === 'M' && y === 'M') return '已修改(暂存+工作区)';
  if (x === 'D') return '删除(暂存)';
  if (x === 'R') return '重命名(暂存)';
  if (x === 'C') return '复制(暂存)';
  if (x === 'T') return '类型变化(暂存)';
  const m = { M: '已修改', D: '已删除', A: '已添加', R: '已重命名', C: '已复制', T: '类型变化', U: '冲突' };
  return m[y] || '工作区改动';
}

/**
 * 解析 `git status --porcelain=v1 -b -uall` 输出。
 * 返回 { branch, detached, noCommits, upstream, ahead, behind, upstreamGone, entries }
 * entries: [{ x, y, score, path, oldPath, staged, untracked, label }]
 * —— staged=true 表示该改动已在暂存区（X 非空/非 ?），勾选框据此初始化。
 */
export function parseStatus(text) {
  const out = {
    branch: null, detached: false, noCommits: false,
    upstream: null, ahead: 0, behind: 0, upstreamGone: false,
    entries: [],
  };
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').filter(l => l !== '');
  for (const line of lines) {
    if (line.startsWith('##')) {
      let h = line.slice(2).trim();
      if (h === '(nobranch)' || h.startsWith('No commits yet on ')) {
        out.noCommits = true;
        out.branch = h.replace(/^No commits yet on /, '').split(' ')[0] || null;
        if (out.branch === '(nobranch)') out.branch = null;
        continue;
      }
      if (h.startsWith('HEAD')) { out.detached = true; continue; }
      let bracket = null;
      const bm = h.match(/^(.*?)\s*\[(.*)\]$/);
      if (bm) { h = bm[1]; bracket = bm[2]; }
      const dm = h.match(/^(.*?)\.\.\.(.*)$/);
      if (dm) { out.branch = dm[1]; out.upstream = dm[2]; } else { out.branch = h; }
      if (bracket) {
        const a = bracket.match(/ahead (\d+)/), b = bracket.match(/behind (\d+)/);
        if (a) out.ahead = +a[1];
        if (b) out.behind = +b[1];
        if (/\bgone\b/.test(bracket)) out.upstreamGone = true;
      }
      continue;
    }
    // 重命名/复制带相似度：R100 old -> new（第 2~4 位是分数）
    let m = line.match(/^([RC])(\d{3}) (.*)$/);
    if (m) {
      const [oldRaw, newRaw] = splitRename(m[3]);
      const path = unquoteGitPath(oldRaw === null ? m[3] : newRaw);
      const oldPath = oldRaw === null ? null : unquoteGitPath(oldRaw);
      out.entries.push({ x: m[1], y: m[1] === 'R' ? 'R' : 'C', score: +m[2], path, oldPath, staged: true, untracked: false, label: statusLabel(m[1], ' ') });
      continue;
    }
    m = line.match(/^(..)(?: (.*))?$/);
    if (!m || m[2] === undefined) continue;
    const x = m[1][0], y = m[1][1];
    // 仅重命名/复制行按 ' -> ' 拆分（普通文件名里可能含这个子串）
    const [oldRaw, newRaw] = (x === 'R' || x === 'C') ? splitRename(m[2]) : [null, m[2]];
    const entry = {
      x, y, score: null,
      path: unquoteGitPath(oldRaw === null ? m[2] : newRaw),
      oldPath: oldRaw === null ? null : unquoteGitPath(oldRaw),
      staged: x !== ' ' && x !== '?' && x !== '!',
      untracked: x === '?' && y === '?',
      label: statusLabel(x, y),
    };
    out.entries.push(entry);
  }
  return out;
}

/**
 * 解析 log 的 \x1f 分隔行（%H %h %an %ad %s）。
 * 容错：字段不足 5 个的行跳过；多于 5 个（作者名含 \x1f 之类）时把余下部分并入 subject。
 * \r\n 归一、末行无换行均可。
 */
export function parseLog(text) {
  const rows = [];
  for (const line of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (!line) continue;
    const f = line.split(GS);
    if (f.length < 5) continue;
    rows.push({
      sha: f[0], short: f[1], author: f[2], date: f[3],
      subject: f.slice(4).join(GS),
    });
  }
  return rows;
}

/**
 * 解析 `git branch -a --format=%(refname:short)%1f%(HEAD)%1f%(committerdate:short)`。
 * entries: [{ name, head, date, remote, symbolic }]
 * remote 判定：首段在传入的 remoteNames 里，或名字为 remotes/ 前缀（旧版兼容）；
 * symbolic：origin/HEAD 这类指向行（名字以 HEAD 结尾且行内含 ' -> '）。
 */
export function parseBranches(text, remoteNames = []) {
  const set = new Set(remoteNames.filter(Boolean));
  const entries = [];
  for (const line of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) continue;
    const f = line.split(GS);
    if (!f[0]) continue;
    let name = f[0];
    let symbolic = false;
    const arrow = name.indexOf(' -> ');
    if (arrow >= 0) { name = name.slice(0, arrow); symbolic = true; }
    if (name.endsWith('/HEAD')) symbolic = true; // origin/HEAD 符号引用（--format 下无箭头）
    if (name.startsWith('remotes/')) { set.add(name.split('/')[0]); name = name.slice('remotes/'.length); }
    const first = name.split('/')[0];
    entries.push({
      name,
      head: f[1] === '*',
      date: f[2] || '',
      symbolic,
      remote: set.has(first) && name.includes('/'),
    });
  }
  return entries;
}

/**
 * 解析 `git diff --stat` / `git show --stat` 的统计块。
 * 返回 { files: [{ path, changes, plus, minus, binary }], filesChanged, insertions, deletions }
 * plus/minus 由尾部的 +/- 图形字符计数得到；字符数少时即精确值，量大时 git 会按比例
 * 缩略图形，此时以 changes 总数为准（调用方展示 changes 即可）。
 */
export function parseDiffStat(text) {
  const res = { files: [], filesChanged: 0, insertions: 0, deletions: 0 };
  for (const line of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const s = line.replace(/^\u001b\[[0-9;]*m/g, ''); // 若被上色也先剥 ANSI
    let m = s.match(/^\s*(.*?)\s*\|\s*(Bin\s.+|\d+)\s*(\+*-*)$/);
    if (m) {
      const path = m[1];
      if (/^Bin/.test(m[2])) res.files.push({ path, changes: 0, plus: 0, minus: 0, binary: true });
      else {
        const changes = +m[2];
        const graph = m[3] || '';
        const plus = (graph.match(/\+/g) || []).length;
        const minus = (graph.match(/-/g) || []).length;
        res.files.push({ path, changes, plus, minus, binary: false });
      }
      continue;
    }
    m = s.match(/^\s*(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/);
    if (m) {
      res.filesChanged = +m[1];
      res.insertions = +(m[2] || 0);
      res.deletions = +(m[3] || 0);
    }
  }
  return res;
}

/** 从 log show --stat 的全文里剥出文件统计（跳过 diff 正文前先出现的 stat 段无需处理，--stat 不含正文） */

/**
 * package.json 文本 → scripts 列表；坏 JSON / 非对象 / scripts 非法均容错。
 * 返回 { ok, name, scripts: [{name, command}], error? }
 */
export function parsePackageScripts(text) {
  if (text == null || String(text).trim() === '') return { ok: false, name: '', scripts: [], error: '文件为空' };
  let data;
  try { data = JSON.parse(String(text).replace(/^\uFEFF/, '')); }
  catch (e) { return { ok: false, name: '', scripts: [], error: 'JSON 解析失败: ' + (e?.message || e) }; }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return { ok: false, name: '', scripts: [], error: '顶层不是 JSON 对象' };
  const scripts = [];
  const s = data.scripts;
  if (s && typeof s === 'object' && !Array.isArray(s)) {
    for (const [k, v] of Object.entries(s)) if (typeof v === 'string') scripts.push({ name: k, command: v });
  }
  return { ok: true, name: typeof data.name === 'string' ? data.name : '', scripts };
}
