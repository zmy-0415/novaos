/* SQL 参数填充：? 顺序占位 与 :name 命名占位。node 可测，无 DOM。
 * 值格式化：字符串加单引号（内部单引号翻倍转义）；数字/布尔原样；
 * null → NULL；数组 → 逗号串（IN 展开，元素逐个格式化）。
 */

function fmt(v) {
  if (v === null || v === undefined) return 'NULL';
  if (Array.isArray(v)) return v.map(fmt).join(',');
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return "'" + String(v).replace(/'/g, "''") + "'";
}

/** fillQuestion(template, values[]) → string；? 按顺序填充，值不足时 ? 原样保留 */
export function fillQuestion(template, values = []) {
  const s = String(template == null ? '' : template);
  let out = '';
  let vi = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '?' && vi < values.length) out += fmt(values[vi++]);
    else out += s[i];
  }
  return out;
}

/** fillNamed(template, obj) → string；:name 用 obj[name] 填充，缺失的占位原样保留 */
export function fillNamed(template, obj = {}) {
  return String(template == null ? '' : template).replace(
    /:([A-Za-z_][A-Za-z0-9_]*)/g,
    (m, k) => (Object.prototype.hasOwnProperty.call(obj, k) ? fmt(obj[k]) : m),
  );
}