/* 代码工作台 · AI 内联编辑纯逻辑（无 DOM，node 可测）
 * 协议：模型输出一个 ```nova-edit JSON 块；每条 edit 用 find/replace 精确替换，
 * 或用 content 整文件写入（新建 / 大范围重写）。
 * 安全：路径必须落在当前项目根内；`..` 越界、盘符绝对路径一律拒绝。
 */

export const AI_EDIT_FENCE = 'nova-edit';
export const MAX_AI_EDITS = 20;

/** 从文本里抠出第一个平衡的 JSON（对象或数组），容忍前后夹带说明文字 */
function firstJson(src) {
  const s = String(src ?? '');
  const start = s.search(/[{[]/);
  if (start < 0) return null;
  const open = s[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0, q = null;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"') { q = c; continue; }
    if (c === open) depth++;
    else if (c === close && --depth === 0) {
      try { return JSON.parse(s.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

function normalizeEdit(e) {
  if (!e || typeof e !== 'object') return null;
  const path = typeof e.path === 'string' ? e.path.trim() : '';
  if (!path) return null;
  const content = e.content != null ? String(e.content) : null;
  const find = e.find != null ? String(e.find)
    : e.search != null ? String(e.search)
      : e.old != null ? String(e.old) : null;
  const replace = e.replace != null ? String(e.replace)
    : e.replacement != null ? String(e.replacement)
      : e.new != null ? String(e.new) : null;
  if (content == null && (find == null || find === '')) return null;
  return { path, find, replace: replace == null ? '' : replace, content };
}

/**
 * 解析模型回复 → { edits, note }
 * 依次尝试：```nova-edit 块 → 带 "edits" 的 ```json 块 → 任意代码块 → 正文里第一个 JSON。
 * 非法条目直接跳过；重复条目只保留一条。
 */
export function parseAiEditReply(text) {
  const src = String(text ?? '');
  const chunks = [];
  const re = /```([^\n`]*)\r?\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(src))) chunks.push({ lang: m[1].trim().toLowerCase(), body: m[2] });

  const edits = [];
  const seen = new Set();
  let note = '';
  const take = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (!note && typeof obj.note === 'string') note = obj.note.trim();
    const arr = Array.isArray(obj) ? obj : Array.isArray(obj.edits) ? obj.edits : [obj];
    for (const item of arr) {
      if (edits.length >= MAX_AI_EDITS) break;
      const e = normalizeEdit(item);
      if (!e) continue;
      const key = `${e.path}\u0000${e.content ?? ''}\u0000${e.find ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edits.push(e);
    }
  };
  for (const c of chunks) {
    if (c.lang === AI_EDIT_FENCE || (c.lang === 'json' && /"edits"\s*:/.test(c.body))) {
      const j = firstJson(c.body);
      if (j) take(j);
    }
  }
  if (!edits.length) {
    for (const c of chunks) { const j = firstJson(c.body); if (j) take(j); }
  }
  if (!edits.length) { const j = firstJson(src); if (j) take(j); }
  return { edits, note };
}

export function parseEditBlocks(text) {
  return parseAiEditReply(text).edits;
}

/**
 * 把 AI 给的路径解析成项目内的 VFS 路径；越界返回 null。
 * 允许相对路径（相对 root）与 root 内的绝对路径；拒绝逃出 root 的任何写法。
 */
export function resolveProjectPath(root, p) {
  const r = String(root || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (!r || r === '/') return null;
  const raw = String(p || '').trim().replace(/\\/g, '/');
  if (!raw || raw.includes('\u0000')) return null;
  if (/^[A-Za-z]:\//.test(raw)) return null;          // 盘符绝对路径：交给调用方先映射到挂载点
  const abs = raw.startsWith('/') ? raw : `${r}/${raw}`;
  const segs = [];
  for (const seg of abs.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!segs.length) return null; segs.pop(); continue; }
    segs.push(seg);
  }
  const full = '/' + segs.join('/');
  return full.startsWith(r + '/') ? full : null;   // 根自身是目录，不作为可编辑文件
}

/**
 * 把一条 edit 应用到文本。
 * content 优先级最高；否则 find 必须逐字存在且唯一。
 * 成功时返回替换区间（相对 baseText）与 insert，便于调用方走可撤销的局部替换。
 */
export function applyEditToText(baseText, edit) {
  const base = String(baseText ?? '');
  if (edit && edit.content != null) return { ok: true, text: String(edit.content) };
  const find = edit?.find;
  if (find == null || find === '') return { ok: false, error: '缺少 find（要替换的原文）' };
  const first = base.indexOf(find);
  if (first < 0) return { ok: false, error: '文件中找不到 find 指定的原文（缩进或内容可能不一致）' };
  if (base.indexOf(find, first + 1) >= 0) return { ok: false, error: 'find 在文件中出现多次，无法确定替换位置' };
  const insert = String(edit.replace ?? '');
  return {
    ok: true,
    text: base.slice(0, first) + insert + base.slice(first + find.length),
    from: first, to: first + find.length, insert,
  };
}

/**
 * 行级 LCS diff → [{ t: ' '|'-'|'+', s, o, n }]（o/n 为 1 起的旧/新行号）。
 * 先裁掉公共前后缀；中间块过大时退化为「全删 + 全加」，避免 O(n*m) 卡死。
 * 前后缀各最多保留 200 行上下文（大文件不需要把整份未改内容塞进 DOM）。
 */
export function lineDiff(oldText, newText, { maxCells = 3_000_000 } = {}) {
  const a = String(oldText ?? '').split('\n');
  const b = String(newText ?? '').split('\n');
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;

  const rows = [];
  const pctx = Math.min(p, 200);
  for (let i = p - pctx; i < p; i++) rows.push({ t: ' ', s: a[i], o: i + 1, n: i + 1 });

  const aMid = a.slice(p, a.length - s);
  const bMid = b.slice(p, b.length - s);
  const n = aMid.length, m = bMid.length;
  if (n * m > maxCells || n > 60000 || m > 60000) {
    let oi = p + 1, ni = p + 1;
    for (const line of aMid) rows.push({ t: '-', s: line, o: oi++, n: null });
    for (const line of bMid) rows.push({ t: '+', s: line, o: null, n: ni++ });
  } else {
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = aMid[i] === bMid[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0, j = 0, oi = p + 1, ni = p + 1;
    while (i < n && j < m) {
      if (aMid[i] === bMid[j]) { rows.push({ t: ' ', s: aMid[i], o: oi++, n: ni++ }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { rows.push({ t: '-', s: aMid[i], o: oi++, n: null }); i++; }
      else { rows.push({ t: '+', s: bMid[j], o: null, n: ni++ }); j++; }
    }
    while (i < n) rows.push({ t: '-', s: aMid[i++], o: oi++, n: null });
    while (j < m) rows.push({ t: '+', s: bMid[j++], o: null, n: ni++ });
  }

  const sctx = Math.min(s, 200);
  for (let t = 0; t < sctx; t++) {
    rows.push({
      t: ' ', s: a[a.length - s + t],
      o: a.length - s + t + 1,
      n: b.length - s + t + 1,
    });
  }
  return rows;
}
