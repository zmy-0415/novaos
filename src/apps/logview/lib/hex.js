/* 日志检视器 —— Hex 检视纯函数（零依赖，Node 可直接 import 测试）
 *
 * 大文件不可能一次性建 DOM，所以这里只负责"按行窗口格式化"：
 * 上层维护滚动位置 → 算出可见行区间 → 只渲染这一段的偏移/十六进制/ASCII 文本。
 */

export const HEX_COLS = [16, 32];
export const HEX_ROWS_PER_PAINT = 2000;   // 单次渲染的行数上限（窗口化渲染）
export const HEX_BYTES_LIMIT = 8 * 1024 * 1024;  // 超过此字节数只加载前一段并提示

/** 总行数 */
export function totalRows(len, cols = 16) {
  const c = cols > 0 ? cols : 16;
  return len <= 0 ? 0 : Math.ceil(len / c);
}

/** 字节偏移所在行 */
export function rowOf(offset, cols = 16) {
  return Math.max(0, Math.floor(offset / (cols > 0 ? cols : 16)));
}

/** 不可打印字符用 . 代替 */
export function asciiChar(b) {
  return b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
}

/** 偏移量的十六进制显示（按文件大小决定位宽，至少 8 位） */
export function offsetText(offset, size = 0) {
  const need = Math.max(8, Math.ceil(Math.max(1, size).toString(16).length));
  return (offset >>> 0).toString(16).toUpperCase().padStart(need, '0');
}

/**
 * 窗口化格式化。
 * @param {Uint8Array} bytes
 * @param {number} startRow 起始行（可为负/越界，内部钳制）
 * @param {number} rowCount 需要格式化的行数
 * @param {number} cols 每行字节数（16 或 32）
 * @returns {{rows:Array, startRow:number, rowCount:number, total:number}}
 *   row = { index, offset, offsetText, hex, ascii, bytes }
 */
export function formatRows(bytes, startRow, rowCount, cols = 16) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const c = HEX_COLS.includes(cols) ? cols : 16;
  const n = Math.max(1, Math.min(rowCount | 0 || 1, HEX_ROWS_PER_PAINT));
  const total = totalRows(buf.length, c);
  const from = Math.max(0, Math.min(startRow | 0, total));
  const to = Math.min(total, from + n);
  const rows = [];
  for (let r = from; r < to; r++) {
    const base = r * c;
    const end = Math.min(buf.length, base + c);
    const hex = [];
    let ascii = '';
    for (let i = base; i < end; i++) {
      const b = buf[i];
      hex.push(b.toString(16).toUpperCase().padStart(2, '0'));
      ascii += asciiChar(b);
    }
    rows.push({
      index: r,
      offset: base,
      offsetText: offsetText(base, buf.length),
      hex: hex.join(' '),
      ascii,
      bytes: buf.subarray(base, end),
      truncated: end - base < c,
    });
  }
  return { rows, startRow: from, rowCount: to - from, total };
}

/** 文本串 → 待搜索字节（UTF-8） */
export function encodeText(text) {
  return new TextEncoder().encode(String(text ?? ''));
}

/**
 * 解析 hex 输入：`48 65 6c` / `48656c` / `0x48,0x65` / `48 65, 6c` 都接受。
 * 含非法字符返回 null（调用方据此回退到文本搜索或提示）。
 */
export function parseHexInput(text) {
  const cleaned = String(text ?? '')
    .replace(/0x/gi, ' ')
    .replace(/[\s,;:\-]+/g, '')
    .toUpperCase();
  if (!cleaned) return null;
  if (!/^[0-9A-F]+$/.test(cleaned)) return null;
  const hex = cleaned.length % 2 ? `0${cleaned}` : cleaned;   // 奇数位左补 0，容忍 "f 6f" 这类写法
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** 判断输入更像 hex 序列（供 UI 的"自动"模式使用） */
export function looksLikeHex(text) {
  const cleaned = String(text ?? '').replace(/0x/gi, '').replace(/[\s,;:\-]+/g, '').toUpperCase();
  return cleaned.length >= 2 && cleaned.length % 2 === 0 && /^[0-9A-F]+$/.test(cleaned);
}

/**
 * 字节搜索。
 * @param {Uint8Array} bytes
 * @param {Uint8Array|string} pattern 字符串按 UTF-8 编码
 * @param {{start?:number,end?:number,limit?:number,caseSensitive?:boolean}} opts
 * @returns {{hits:number[], truncated:boolean, from:number, to:number}}
 */
export function searchBytes(bytes, pattern, opts = {}) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const raw = typeof pattern === 'string' ? encodeText(pattern) : (pattern || new Uint8Array(0));
  /* 默认大小写不敏感（hex 检视里找文本更实用），需要精确匹配时传 caseSensitive: true */
  const ci = opts.caseSensitive !== true;
  const needle = ci ? asciiLower(raw) : raw;
  const limit = opts.limit === undefined ? 5000 : Math.max(0, opts.limit | 0);
  const from = Math.max(0, Math.min(opts.start | 0, buf.length));
  const to = opts.end === undefined ? buf.length : Math.max(from, Math.min(opts.end | 0, buf.length));
  const hits = [];
  if (!needle.length || to - from < needle.length) return { hits, truncated: false, from, to };

  const first = needle[0];
  let i = from;
  const last = to - needle.length;
  outer: while (i <= last) {
    /* 先跳首字节，再做完整比较（避免逐字节全长度比较的浪费） */
    while (i <= last && !eq(buf[i], first)) i++;
    if (i > last) break;
    for (let j = 1; j < needle.length; j++) {
      if (!eq(buf[i + j], needle[j])) { i++; continue outer; }
    }
    hits.push(i);
    i += needle.length;            // 不重叠命中
    if (hits.length >= limit) return { hits, truncated: true, from, to };
  }
  return { hits, truncated: false, from, to };

  function eq(a, b) {
    if (a === b) return true;
    return ci && asciiLowerByte(a) === asciiLowerByte(b);
  }
}

function asciiLowerByte(b) { return b >= 0x41 && b <= 0x5a ? b + 32 : b; }
function asciiLower(bytes) {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = asciiLowerByte(bytes[i]);
  return out;
}

/** 命中列表里第一个 >= offset 的下标（循环跳转用），找不到回绕到 0 */
export function nextHitIndex(hits, offset, dir = 1) {
  if (!hits || !hits.length) return -1;
  if (dir < 0) {
    for (let i = hits.length - 1; i >= 0; i--) if (hits[i] < offset) return i;
    return hits.length - 1;
  }
  for (let i = 0; i < hits.length; i++) if (hits[i] > offset) return i;
  return 0;
}

/**
 * 解析跳转偏移：支持 `0x1a4`、`1A4h`、`420`、`1k`/`4kb`/`2mb`。
 * 非法输入返回 null。
 */
export function parseOffset(text, size = Infinity) {
  const s = String(text ?? '').trim().replace(/[_,\s]/g, '');
  if (!s) return null;
  let n = null;
  const unit = /(\d+(?:\.\d+)?)(kb|mb|gb|k|m|g)$/i.exec(s);
  if (/^0x[0-9a-f]+$/i.test(s)) n = parseInt(s.slice(2), 16);
  else if (/^[0-9a-f]+h$/i.test(s)) n = parseInt(s.slice(0, -1), 16);
  else if (/^\d+$/.test(s)) n = Number(s);
  else if (unit) {
    const mult = { k: 1024, kb: 1024, m: 1024 ** 2, mb: 1024 ** 2, g: 1024 ** 3, gb: 1024 ** 3 }[unit[2].toLowerCase()];
    n = Math.floor(Number(unit[1]) * mult);
  }
  if (n === null || !Number.isFinite(n) || n < 0) return null;
  return Math.min(n, Math.max(0, size));
}

/** ASCII 列的可打印串（UI 与测试共用，非打印为 .） */
export function asciiOf(bytes) {
  let s = '';
  for (const b of bytes) s += asciiChar(b);
  return s;
}
