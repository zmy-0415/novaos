/* 终端路径工具 —— 纯函数，不依赖 DOM / VFS，便于单测
 * cwd 与 home 由调用方显式传入，避免把终端私有状态做成模块级全局变量。 */

/** 把用户输入（~ / 相对 / 绝对）解析成 VFS 绝对路径 */
export function resolvePath(p, cwd, home) {
  if (!p) return cwd;
  if (p === '~') return home;
  if (p.startsWith('~/')) p = home + p.slice(1);
  if (!p.startsWith('/')) p = (cwd === '/' ? '' : cwd) + '/' + p;
  const parts = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop(); else parts.push(seg);
  }
  return '/' + parts.join('/');
}

/** 把绝对路径缩成 ~ 开头（提示符 / tree 根显示用） */
export function prettyPath(p, home) {
  return p === home ? '~' : p.startsWith(home + '/') ? '~' + p.slice(home.length) : p;
}
