/* NovaOS 内核 —— 路径运算（纯函数，零依赖）
 *
 * 内核与驱动共用这一份实现；系统层的 sdk/dom.js 从这里再导出，
 * 避免出现"内核为了 basename 依赖 UI 工具"的反向依赖。
 */

/** 末段名：'/a/b/' → 'b'，'/' → '/' */
export function basename(path) {
  const p = String(path).replace(/\/+$/, '');
  return p.slice(p.lastIndexOf('/') + 1) || '/';
}

/** 父目录：'/a/b' → '/a'，'/a' → '/' */
export function dirname(path) {
  const p = String(path).replace(/\/+$/, '');
  const i = p.lastIndexOf('/');
  return i <= 0 ? '/' : p.slice(0, i);
}

/** 拼接并压缩多余斜杠，保证前导 '/' */
export function joinPath(...parts) {
  const joined = parts.filter(Boolean).join('/').replace(/\/{2,}/g, '/');
  return joined.startsWith('/') ? joined : '/' + joined;
}

/** 规范化：折叠 '.'、消解 '..'、去掉尾斜杠（根除外） */
export function normalize(path) {
  const out = [];
  for (const seg of String(path ?? '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return '/' + out.join('/');
}

/** child 是否等于 parent 或位于其下（'/a' 包含 '/a/b'，不包含 '/ab'） */
export function isInside(parent, child) {
  const p = normalize(parent);
  const c = normalize(child);
  return p === '/' || c === p || c.startsWith(p + '/');
}

/** 拆段：'/a/b' → ['a','b'] */
export function segments(path) {
  return normalize(path).split('/').filter(Boolean);
}

/** 扩展名（小写、不含点）：'a.TXT' → 'txt' */
export function extname(path) {
  const b = basename(path);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i + 1).toLowerCase();
}
