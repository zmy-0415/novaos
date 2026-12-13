/* 接口调试台：{{var}} 模板替换（纯函数，浏览器 / Node 均可 import）
 * 规则：
 *   - 变量名取 {{ }} 之间内容并去首尾空白；名字里不允许再含大括号（防止嵌套写法误食）
 *   - 同一变量多次出现全部替换；未定义变量保留原文并汇总到 missing 数组
 *   - 变量值非字符串时安全强转（对象/数组 JSON.stringify，null/undefined 视为未定义）
 */

const VAR_RE = /\{\{([^{}]+)\}\}/g;

/** 提取文本中引用的全部变量名（去重，保持出现顺序） */
export function extractVars(text) {
  const names = [];
  const re = new RegExp(VAR_RE.source, 'g');
  let m;
  while ((m = re.exec(String(text ?? ''))) !== null) {
    const name = m[1].trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/** 变量值安全强转；未定义（键不存在 / null / undefined）返回 null */
export function coerceVarValue(map, name) {
  if (!map || typeof map !== 'object') return null;
  if (!Object.prototype.hasOwnProperty.call(map, name)) return null;
  const v = map[name];
  if (v === undefined || v === null) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'object') { try { return JSON.stringify(v); } catch { return String(v); } }
  return String(v);
}

/**
 * 替换单个字符串中的所有 {{var}}。
 * 返回 { text, missing }：missing 为引用了但环境里没有的变量名数组（去重）。
 * 未定义的占位符原样保留，便于用户看见。
 */
export function resolveVars(text, map) {
  const missing = [];
  const out = String(text ?? '').replace(new RegExp(VAR_RE.source, 'g'), (whole, rawName) => {
    const name = String(rawName).trim();
    const val = coerceVarValue(map, name);
    if (val === null) {
      if (name && !missing.includes(name)) missing.push(name);
      return whole;
    }
    return val;
  });
  return { text: out, missing };
}

/** 从环境对象数组 [{name,k,v,on}...] 构造替换字典：仅启用的变量入表，后出现的覆盖先出现的 */
export function envMap(vars) {
  const map = {};
  for (const p of vars || []) {
    if (!p || p.on === false) continue;
    const k = String(p.k ?? p.name ?? '').trim();
    if (!k) continue;
    map[k] = p.v ?? '';
  }
  return map;
}

/**
 * 深度替换：递归遍历对象/数组里的所有字符串做 {{var}} 替换。
 * 返回 { value, missing }（missing 为整棵树里缺失的变量名，去重）。
 */
export function resolveDeep(node, map) {
  const missing = [];
  const walk = (v) => {
    if (typeof v === 'string') {
      const r = resolveVars(v, map);
      for (const n of r.missing) if (!missing.includes(n)) missing.push(n);
      return r.text;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, val] of Object.entries(v)) out[walk(k)] = walk(val);
      return out;
    }
    return v;
  };
  const value = walk(node);
  return { value, missing };
}
