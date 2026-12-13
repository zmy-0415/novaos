/* NovaOS 服务 —— 符号索引（正则启发式，非 AST）
 *
 * 定位：给工作台"跳符号"用，不是做 LSP。命中规则宁多勿漏，误报靠人眼过滤——
 * 对日常开发来说，"能按名字跳到定义处" 90% 的价值不需要真正的语法树，
 * 而接 LSP 需要常驻进程 + 每语言运行时，与零依赖定位冲突。
 *
 * 缓存按 路径+modified 命中，改一个文件只重算一个文件。
 */
import { vfs } from './fs.js';

const CODE_EXT = /\.(js|mjs|cjs|ts|tsx|jsx)$/i;
const PY_EXT = /\.py$/i;
const MD_EXT = /\.(md|markdown)$/i;
const JSON_EXT = /\.json$/i;
const MAX_SCAN = 256 * 1024;      // 与全文索引一致：超限文件不抽符号
const CACHE_MAX = 600;

const cache = new Map();          // path → { modified, items }

/** 符号类别的界面标记（工作台跳符号面板共用） */
export const SYMBOL_MARK = {
  function: 'ƒ', class: '▣', method: 'Ⓜ', const: '≡', heading: '#', key: '"',
};

/** 从一段源码里抽符号：返回 [{ name, kind, line, sig }] */
export function extractSymbols(path, text) {
  const src = String(text || '');
  const out = [];
  const lines = src.split('\n');
  const push = (name, kind, i) => {
    const clean = String(name).trim();
    if (!clean || clean.length > 80) return;
    if (out.some(o => o.name === clean && o.kind === kind && o.line === i + 1)) return;
    out.push({ name: clean, kind, line: i + 1, sig: (lines[i] || '').trim().slice(0, 120) });
  };

  if (MD_EXT.test(path)) {
    lines.forEach((l, i) => {
      const m = l.match(/^(#{1,6})\s+(.+?)\s*#*$/);
      if (m) push(m[2], 'heading', i);
    });
    return out;
  }

  if (JSON_EXT.test(path)) {
    /* 按大括号深度只取顶层键：嵌套键太多，跳符号时是噪音 */
    let depth = 0;
    lines.forEach((l, i) => {
      const m = l.match(/^\s*"([^"]{1,60})"\s*:/);
      if (m && depth <= 1) push(m[1], 'key', i);
      for (const ch of l) {
        if (ch === '{' || ch === '[') depth++;
        else if (ch === '}' || ch === ']') depth--;
      }
    });
    return out;
  }

  if (PY_EXT.test(path)) {
    lines.forEach((l, i) => {
      let m = l.match(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/);
      if (m) return push(m[1], 'function', i);
      m = l.match(/^\s*class\s+([A-Za-z_]\w*)/);
      if (m) push(m[1], 'class', i);
    });
    return out;
  }

  if (CODE_EXT.test(path)) {
    lines.forEach((l, i) => {
      /* 顶层与导出函数/类 */
      let m = l.match(/(?:^|\s)(?:export\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/);
      if (m) return push(m[1], 'function', i);
      m = l.match(/(?:^|\s)(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/);
      if (m) return push(m[1], 'class', i);
      /* const X = (…) => / function / new Class() 形式的"具名绑定" */
      m = l.match(/(?:^|\s)(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(|[A-Za-z_$][\w$]*\s*=>|function\b|new\b)/);
      if (m) return push(m[1], 'const', i);
      /* 类方法简写：缩进 + name(args) { —— 会误报 if/for 等关键字，故排除保留字 */
      m = l.match(/^\s\s+((?!if|for|while|switch|catch|return|function)[A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/);
      if (m) push(m[1], 'method', i);
    });
    return out;
  }

  return out;
}

function cached(path, modified) {
  const hit = cache.get(path);
  if (hit && hit.modified === modified) return hit.items;
  return null;
}

function putCache(path, modified, items) {
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(path, { modified, items });
}

/** 单文件符号（带缓存） */
export async function symbolsOfFile(path) {
  const node = vfs.isHostPath?.(path) ? await vfs.statAsync(path) : vfs.stat(path);
  if (!node || node.type === 'dir') return [];
  const text = await vfs.read(path).catch(() => '');
  if (typeof text !== 'string' || text.length > MAX_SCAN) return [];
  const hit = cached(path, node.modified);
  if (hit) return hit;
  const items = extractSymbols(path, text).map(s => ({ ...s, path }));
  putCache(path, node.modified, items);
  return items;
}

/**
 * 目录内符号收集。宿主目录（/mnt）的条目要先 list 才进缓存，故与文件树一样是尽力而为。
 * @returns {Promise<Array<{name,kind,line,path,sig}>>}
 */
export async function collectSymbols(dir, { limit = 1200, maxFiles = 400 } = {}) {
  const out = [];
  const walk = async (p, depth) => {
    if (depth > 8 || out.length >= limit) return;
    const items = await vfs.list(p).catch(() => []);
    for (const n of items) {
      if (out.length >= limit) return;
      const child = (p === '/' ? '' : p) + '/' + n.name;
      if (n.type === 'dir') {
        if (n.name === 'node_modules' || n.name.startsWith('.')) continue;
        await walk(child, depth + 1);
        continue;
      }
      if (out.length >= limit || maxFiles <= 0) return;
      maxFiles--;
      const hit = cached(child, n.modified);
      if (hit) { out.push(...hit); continue; }
      if (n.size > MAX_SCAN) continue;
      const text = await vfs.read(child).catch(() => '');
      if (typeof text !== 'string') continue;
      const items2 = extractSymbols(child, text).map(s => ({ ...s, path: child }));
      putCache(child, n.modified, items2);
      out.push(...items2);
    }
  };
  await walk(dir.replace(/\/+$/, '') || '/', 0);
  return out;
}

export function symbolStats() { return { cachedFiles: cache.size }; }
export function clearSymbolCache() { cache.clear(); }
