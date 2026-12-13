/* NovaOS 批量查找替换 —— 行级 diff（纯函数，无 DOM，node 可测）
 *
 * 算法：先剥离公共前缀/后缀（批量替换场景改动集中，通常一步到位剩很小），
 * 中段用 LCS 动态规划求最短编辑操作序列。
 * 规模控制：dp 表是 O(n*m)；当 n*m 超过 MAX_CELLS（默认 150 万，约 1200×1200 行）时
 * 降级为"整块替换"——中段差异全部按 先删后增 输出（degraded:true），
 * 保证上千行大文件预览不炸内存、不卡 UI（预览侧还有渲染行数上限兜底）。
 */

const MAX_CELLS = 1_500_000;

function splitLines(text) {
  const s = String(text ?? '');
  return s === '' ? [] : s.split('\n');
}

/**
 * 行级 diff。
 * → { ops: [{ t: ' '|'+'|'-', text, aNo, bNo }], stats: { add, del, same }, degraded }
 * aNo/bNo 为 1-based 行号（对侧不存在的行号为 null）。
 */
export function diffLines(aText, bText, { maxCells = MAX_CELLS } = {}) {
  const a = splitLines(aText);
  const b = splitLines(bText);
  const ops = [];
  const stats = { add: 0, del: 0, same: 0 };
  let degraded = false;

  /* 公共前缀 */
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  for (let i = 0; i < head; i++) { ops.push({ t: ' ', text: a[i], aNo: i + 1, bNo: i + 1 }); stats.same++; }
  /* 公共后缀（不与已匹配的前缀重叠） */
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const am = a.slice(head, a.length - tail);   // 中段
  const bm = b.slice(head, b.length - tail);
  const midOps = [];

  const n = am.length, m = bm.length;
  if (n * m > maxCells) {
    /* 降级：中段整块 先删后增 */
    degraded = true;
    for (let i = 0; i < n; i++) midOps.push({ t: '-', text: am[i], aNo: head + i + 1, bNo: null });
    for (let j = 0; j < m; j++) midOps.push({ t: '+', text: bm[j], aNo: null, bNo: head + j + 1 });
  } else if (n && m) {
    /* LCS DP：dp[i][j] = am[i..] 与 bm[j..] 的 LCS 长度；一维滚动省内存但回溯需要全表，
       规模已被 maxCells 封顶，用 Int32Array 摊平存全表 */
    const row = m + 1;
    const dp = new Int32Array((n + 1) * row);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * row + j] = am[i] === bm[j]
          ? dp[(i + 1) * row + j + 1] + 1
          : Math.max(dp[(i + 1) * row + j], dp[i * row + j + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (am[i] === bm[j]) { midOps.push({ t: ' ', text: am[i], aNo: head + i + 1, bNo: head + j + 1 }); i++; j++; }
      else if (dp[(i + 1) * row + j] >= dp[i * row + j + 1]) { midOps.push({ t: '-', text: am[i], aNo: head + i + 1, bNo: null }); i++; }
      else { midOps.push({ t: '+', text: bm[j], aNo: null, bNo: head + j + 1 }); j++; }
    }
    while (i < n) { midOps.push({ t: '-', text: am[i], aNo: head + i + 1, bNo: null }); i++; }
    while (j < m) { midOps.push({ t: '+', text: bm[j], aNo: null, bNo: head + j + 1 }); j++; }
  } else {
    for (let k = 0; k < n; k++) midOps.push({ t: '-', text: am[k], aNo: head + k + 1, bNo: null });
    for (let k = 0; k < m; k++) midOps.push({ t: '+', text: bm[k], aNo: null, bNo: head + k + 1 });
  }

  for (const op of midOps) {
    ops.push(op);
    if (op.t === '+') stats.add++;
    else if (op.t === '-') stats.del++;
  }
  for (let k = 0; k < tail; k++) {
    const ai = a.length - tail + k;
    ops.push({ t: ' ', text: b[b.length - tail + k], aNo: ai + 1, bNo: b.length - tail + k + 1 });
    stats.same++;
  }
  return { ops, stats, degraded };
}

/** 折叠连续改动为若干 hunk（每段含前后 context 行上下文，供 UI 只渲染改动附近） */
export function diffHunks(diff, { context = 3 } = {}) {
  const ops = diff.ops || [];
  const runs = [];   // [改动块起点, 改动块终点(不含)]
  let i = 0;
  while (i < ops.length) {
    if (ops[i].t === ' ') { i++; continue; }
    let j = i;
    while (j < ops.length && ops[j].t !== ' ') j++;
    runs.push([i, j]);
    i = j;
  }
  const hunks = [];
  for (const [s, e] of runs) {
    const start = Math.max(0, s - context);
    const end = Math.min(ops.length, e + context);
    const last = hunks[hunks.length - 1];
    if (last && start <= last.end) last.end = end;      // 上下文重叠则合并
    else hunks.push({ start, end });
  }
  return hunks.map(h => ops.slice(h.start, h.end));
}
