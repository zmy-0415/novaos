/* 行级 LCS diff：返回 [{ t: ' '|'-'|'+', s }]，供编辑器 AI 预览使用 */
export function lineDiff(oldText, newText) {
  const a = String(oldText).split('\n');
  const b = String(newText).split('\n');
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const rows = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { rows.push({ t: ' ', s: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { rows.push({ t: '-', s: a[i] }); i++; }
    else { rows.push({ t: '+', s: b[j] }); j++; }
  }
  while (i < n) rows.push({ t: '-', s: a[i++] });
  while (j < m) rows.push({ t: '+', s: b[j++] });
  return rows;
}
