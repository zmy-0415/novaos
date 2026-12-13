/* 终端 Tab 补全 —— 纯函数：给定命令名清单或文件树快照，返回候选与补全动作。
 * 输入框赋值、双击列出的节流留在 app.js（那是 UI 状态）。 */

/** 多个候选的公共前缀 */
export function commonPrefix(list) {
  if (!list.length) return '';
  let p = list[0];
  for (const s of list) {
    let i = 0;
    while (i < p.length && i < s.length && p[i] === s[i]) i++;
    p = p.slice(0, i);
  }
  return p;
}

/** 第一个词补全：命令名（大小写不敏感），补上尾部空格 */
export function commandCandidates(frag, names) {
  return names.filter(c => c.startsWith(frag.toLowerCase())).map(c => `${c} `);
}

/** 路径片段拆成「目录部分（含 /）」与「待补全的文件名前缀」 */
export function pathFragment(frag) {
  const slash = frag.lastIndexOf('/');
  return { dirPart: frag.slice(0, slash + 1), base: frag.slice(slash + 1) };
}

/** 路径补全：entries 是 vfs.list 的快照 [{name, type}]，目录补斜杠 */
export function pathCandidates(frag, entries) {
  const { dirPart, base } = pathFragment(frag);
  return entries.filter(n => n.name.startsWith(base))
    .map(n => dirPart + n.name + (n.type === 'dir' ? '/' : ''));
}

/**
 * 补全决策：唯一候选 / 公共前缀更长 → 直接填入；否则列出候选。
 * 返回 null 表示没有候选（调用方什么都不做）。
 */
export function pickCompletion(candidates, frag) {
  if (!candidates.length) return null;
  if (candidates.length === 1) return { kind: 'fill', value: candidates[0] };
  const prefix = commonPrefix(candidates);
  if (prefix.length > frag.length) return { kind: 'fill', value: prefix };
  return { kind: 'list' };
}
