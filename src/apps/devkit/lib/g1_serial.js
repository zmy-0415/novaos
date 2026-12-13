/* NovaOS 开发者工具箱：序列化纯算法（query string / form-urlencoded / flatten）
 * 无 DOM 依赖，可在 node 中 import。Node 14 语法。
 */

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** 嵌套对象 → 扁平键值对（a.b.c）。数组与原始值作为叶子保留。 */
export function flatten(obj, sep) {
  sep = sep || '.';
  const out = {};
  const walk = (o, prefix) => {
    for (const k of Object.keys(o)) {
      const v = o[k];
      const key = prefix ? prefix + sep + k : k;
      if (isPlainObject(v) && Object.keys(v).length) walk(v, key);
      else out[key] = v === undefined ? '' : v;
    }
  };
  if (isPlainObject(obj)) walk(obj, '');
  return out;
}

/** 扁平键值对（或嵌套对象，先 flatten）→ 嵌套对象。键中的分隔符展开为层级。 */
export function unflatten(obj, sep) {
  sep = sep || '.';
  const out = {};
  const src = isPlainObject(obj) ? obj : {};
  for (const key of Object.keys(src)) {
    const parts = String(key).split(sep).filter(s => s !== '');
    if (!parts.length) continue;
    let cur = out;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      if (!isPlainObject(cur[p]) || Array.isArray(cur[p])) cur[p] = {};
      cur = cur[p];
    }
    cur[parts[parts.length - 1]] = src[key];
  }
  return out;
}

function encodePair(k, v, form) {
  let s = encodeURIComponent(String(k)) + '=' + encodeURIComponent(v == null ? '' : String(v));
  if (form) s = s.replace(/%20/g, '+');
  return s;
}

/** 对象 → query string（键做点扁平化，键值均 encodeURIComponent） */
export function toQueryString(obj) {
  const flat = flatten(obj);
  const pairs = [];
  for (const k of Object.keys(flat)) pairs.push(encodePair(k, flat[k], false));
  return pairs.join('&');
}

/** 对象 → application/x-www-form-urlencoded（空格编码为 +） */
export function toFormUrlEncoded(obj) {
  const flat = flatten(obj);
  const pairs = [];
  for (const k of Object.keys(flat)) pairs.push(encodePair(k, flat[k], true));
  return pairs.join('&');
}

function decodeToken(s, form) {
  let t = String(s);
  if (form) t = t.replace(/\+/g, ' ');
  try { return decodeURIComponent(t); } catch (e) { return t; }
}

/** query string / form-urlencoded → 嵌套对象（点键展开）。form=true 时 + 解析为空格。 */
export function fromQueryString(str, form) {
  const s = String(str == null ? '' : str).trim().replace(/^[?&]+/, '');
  const flat = {};
  if (!s) return flat;
  for (const part of s.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = i < 0 ? part : part.slice(0, i);
    const v = i < 0 ? '' : part.slice(i + 1);
    flat[decodeToken(k, !!form)] = decodeToken(v, !!form);
  }
  return unflatten(flat);
}