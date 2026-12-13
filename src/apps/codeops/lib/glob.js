/* NovaOS 批量查找替换 —— Glob 匹配（纯函数，无 DOM，node 可直接 import 测试）
 *
 * 语义约定（与应用内提示一致）：
 * - 被匹配串是"相对扫描根目录"的 POSIX 风格路径（无首斜杠），如 src/app.js。
 * - 模式以 "/" 开头：视为锚定扫描根，必须匹配整段相对路径（走后缀规则的例外）。
 * - 其余模式：先按整段相对路径匹配，再逐个尝试"段对齐后缀"（从每个 / 处切开）。
 *   这样一条规则同时覆盖两种常见语义：
 *     *.js              → basename 语义，命中任意深度的 a.js / x/y/a.js
 *     node_modules/**   → 路径语义，且在任意深度生效（x/node_modules/y.js 也命中）
 *   而 src/*.js 只会命中 src 直属的 .js（后缀 'a.js' 不匹配含 src 的模式）。
 * - `*`：段内任意个非 / 字符；`?`：段内单个字符。默认 dot:false 时二者都不匹配
 *   "段首的点"，所以 *.md 命中不了 .hidden.md —— 点文件必须显式写 .* 或开启 dot。
 * - `**` 作为独立段：开头的 `**/` 匹配零或多段；结尾的 `/**` 匹配该目录下任意深度。
 *   段内出现的 `**`（如 a**b）按单个 `*` 处理（够用且避免歧义）。
 * - `{a,b}`：段内二选一；`[abc]` / `[!abc]` / `[^abc]`：字符类。
 * - 模式中的反斜杠统一归一为 /。
 */

/** 逗号（含中文逗号）分隔的模式串 → 数组 */
export function splitPatternList(input) {
  return String(input ?? '')
    .split(/[,，]/)
    .map(s => s.trim())
    .filter(Boolean);
}

const RE_META = /[.+^$()|\\]/g;
function escapeReChar(c) { return c.replace(RE_META, '\\$&'); }

/** 把单个 glob 段编译成正则源串（不含锚点） */
function globSource(pattern, dot) {
  const p = String(pattern).replace(/\\/g, '/');
  const star = dot ? '[^/]*' : '(?!\\.)[^/]*';   // * 不匹配段首点（dot:false）
  const one = dot ? '[^/]' : '(?!\\.)[^/]';      // ? 同上
  let src = '';
  let i = 0;
  while (i < p.length) {
    const c = p[i];
    if (c === '*') {
      let j = i;
      while (p[j] === '*') j++;
      const rest = p.slice(j);
      if (j - i >= 2 && rest === '') { src += '.*'; i = j; continue; }          // 结尾 **
      if (j - i >= 2 && rest.startsWith('/')) {                                  // ** / → 零或多段
        if (rest === '/') src += '(?:[^/]+/)*';                                  // 结尾 **/ → 自身或任意深度
        else { src += '(?:[^/]+/)*' + globSource(rest.slice(1), dot); return src; }
        i = p.length;
        continue;
      }
      src += star; i = j; continue;                                              // 段内 ** 按 * 处理
    }
    if (c === '?') { src += one; i++; continue; }
    if (c === '{') {
      const close = p.indexOf('}', i + 1);
      if (close > i) {
        const parts = p.slice(i + 1, close).split(',');
        if (parts.length > 1) {
          src += '(?:' + parts.map(x => globSource(x, dot)).join('|') + ')';
          i = close + 1;
          continue;
        }
      }
      src += '\\{'; i++; continue;
    }
    if (c === '}') { src += '\\}'; i++; continue; }
    if (c === '[') {
      const close = p.indexOf(']', i + 1);
      if (close > i) {
        let cls = p.slice(i + 1, close);
        if (cls.startsWith('!')) cls = '^' + cls.slice(1);
        src += '[' + cls + ']';
        i = close + 1;
        continue;
      }
      src += '\\['; i++; continue;
    }
    if (c === '/') {
      // 开头的 /** 前缀（如 **/x 已在上面处理；这里是普通斜杠）
      src += '/'; i++; continue;
    }
    src += escapeReChar(c); i++;
  }
  return src;
}

/** glob → 完整锚定 RegExp */
export function globToRegex(pattern, { dot = false } = {}) {
  return new RegExp('^' + globSource(pattern, dot) + '$');
}

/**
 * 编译一组模式为匹配器。
 * 返回项：{ pattern, re, absolute, core, coreRe, pruneable }
 * - absolute：以 / 开头 → 只做整段匹配（不做后缀展开）
 * - pruneable/core：模式形如 `xxx/**`（去掉尾部 /** 得到 core），用于"整目录剪枝"，
 *   即目录自身命中 core 时直接跳过整个子树（core 之后还有段模式的，如 src 下接任意深度再匹配 .js，不会剪枝，避免误伤）。
 */
export function compileGlobs(list, { dot = false } = {}) {
  const out = [];
  for (const raw of list || []) {
    const pattern = String(raw).replace(/\\/g, '/').trim();
    if (!pattern) continue;
    if (pattern === '**' || pattern === '**/*') { out.push({ pattern, re: null, matchAll: true, absolute: false }); continue; }
    const absolute = pattern.startsWith('/');
    const eff = absolute ? pattern.slice(1) : pattern;
    const m = { pattern, re: globToRegex(eff, { dot }), absolute };
    if (!absolute && /\/\*\*\/?$/.test(pattern)) {
      const core = pattern.replace(/\/\*\*\/?$/, '');
      if (core) { m.pruneable = true; m.core = core; m.coreRe = globToRegex(core, { dot }); }
    }
    out.push(m);
  }
  return out;
}

/** 段对齐后缀：'a/b/c.js' → ['a/b/c.js', 'b/c.js', 'c.js'] */
export function pathSuffixes(rel) {
  const out = [rel];
  let i = rel.indexOf('/');
  while (i >= 0) { out.push(rel.slice(i + 1)); i = rel.indexOf('/', i + 1); }
  return out;
}

/** 文件是否命中任意一个匹配器 */
export function matchAny(matchers, rel) {
  if (!matchers || !matchers.length) return false;
  for (const m of matchers) {
    if (m.matchAll) return true;
    if (m.absolute) { if (m.re.test(rel)) return true; continue; }
    for (const s of pathSuffixes(rel)) if (m.re.test(s)) return true;
  }
  return false;
}

/** 目录是否可被整体剪枝（排除用）：目录路径本身命中，或命中某个 `core/**` 的 core */
export function matchDirPrune(matchers, dirRel) {
  if (!matchers || !matchers.length) return false;
  for (const m of matchers) {
    if (m.matchAll) return true;
    const tests = m.absolute ? [dirRel] : pathSuffixes(dirRel);
    for (const s of tests) {
      if (m.pruneable && m.coreRe.test(s)) return true;
      if (m.re.test(s)) return true;
    }
  }
  return false;
}

/** 单模式便捷入口（与 matchAny 同规则） */
export function matchGlob(pattern, rel, opts) {
  return matchAny(compileGlobs([pattern], opts), rel);
}
