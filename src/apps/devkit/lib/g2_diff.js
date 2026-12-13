/* 行级 diff（LCS 动态规划），node 可测，无 DOM */

function splitLines(t) {
  const s = String(t == null ? '' : t);
  if (s === '') return [];
  const ls = s.split('\n');
  if (ls[ls.length - 1] === '') ls.pop(); /* 去掉结尾换行产生的空行 */
  return ls;
}

/**
 * diffLines(aText, bText)
 * → { lines: [{type:'+'|'-'|' ', text}], stats: {add, del, same} }
 */
export function diffLines(aText, bText) {
  const a = splitLines(aText);
  const b = splitLines(bText);
  const n = a.length, m = b.length;

  /* dp[i][j] = a[i..] 与 b[j..] 的 LCS 长度 */
  const dp = [];
  for (let i = 0; i <= n; i++) dp.push(new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const lines = [];
  let add = 0, del = 0, same = 0;
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { lines.push({ type: ' ', text: a[i] }); same++; i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { lines.push({ type: '-', text: a[i] }); del++; i++; }
    else { lines.push({ type: '+', text: b[j] }); add++; j++; }
  }
  while (i < n) { lines.push({ type: '-', text: a[i++] }); del++; }
  while (j < m) { lines.push({ type: '+', text: b[j++] }); add++; }

  return { lines, stats: { add, del, same } };
}