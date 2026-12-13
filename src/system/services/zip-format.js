/* NovaOS 服务 —— zip 纯编解码层(无文件系统概念)
 *
 * 从 services/zip.js 抽出:这里只认「条目数组 ↔ zip 字节」,不认 VFS 节点结构。
 * zip.js 负责把 VFS 节点映射成条目(路径推导 / content 编码),再调用本模块。
 *
 * 设计要点:
 * - 只实现 store 模式(compression method = 0,不压缩;本系统不产出也不解析
 *   deflate 流,遇到 method≠0 的条目直接抛错),完整写出本地文件头
 *   (Local File Header)+ 中央目录(Central Directory)+ EOCD,
 *   标准 unzip / 资源管理器 / 7-Zip 均可直接打开。
 * - CRC-32(IEEE,反射 poly 0xEDB88320)查表自实现,算法与
 *   src/apps/devkit/lib/g2_crc.js 的 crc32 同源,这里内联,不 import apps 目录。
 * - 文件名一律 UTF-8 编码并置 general purpose bit 11(UTF-8 标志),
 *   中文文件名 round-trip 无损。
 * - Node 与浏览器通用:只用 TextEncoder/TextDecoder/DataView/Uint8Array,
 *   不碰任何浏览器专有 API(无 Blob / navigator / fetch)。
 *
 * 导出 API:
 *   crc32(bytes)        -> number(uint32)                CRC-32 校验
 *   decodeText(u8)      -> string                        UTF-8 解码
 *   buildZip(entries)   -> Uint8Array                    [{ path, dir, data, mtime }] → zip 字节
 *   readZipEntries(u8)  -> [{ path, dir, data }]         zip 字节 → 条目数组(含 CRC / 路径校验)
 */

const EMPTY = new Uint8Array(0);
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder('utf-8');

/* ---------------------------------------------------------------- CRC-32 */

let CRC_TABLE = null;

function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? ((c >>> 1) ^ 0xEDB88320) : (c >>> 1);
    t[n] = c >>> 0;
  }
  CRC_TABLE = t;
  return t;
}

/** CRC-32(IEEE 反射)。输入 string / Uint8Array / Array<number>,返回 uint32。 */
export function crc32(input) {
  const table = crcTable();
  const bytes = typeof input === 'string' ? TEXT_ENCODER.encode(input) : input;
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    c = table[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/** Uint8Array → UTF-8 字符串(导入方还原文本内容用)。 */
export function decodeText(u8) {
  return TEXT_DECODER.decode(u8);
}

/* ---------------------------------------------------------------- 打包端 */

/** DOS 时间(本地时区):ZIP 只存 2 秒精度的本地时间。 */
function dosDateTime(ts) {
  const d = new Date(Number(ts) || Date.now());
  const year = d.getFullYear() < 1980 ? 1980 : d.getFullYear();
  const time = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | ((d.getSeconds() >> 1) & 0x1F);
  const date = (((year - 1980) & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
  return { time, date };
}

/**
 * 条目数组 → zip(Uint8Array)。
 * entries: [{ path, dir, data(Uint8Array), mtime }];目录条目名称自动补尾斜杠。
 */
export function buildZip(entries) {
  const chunks = [];        // 本地头 + 数据
  const cdParts = [];       // 中央目录记录
  let offset = 0;           // 当前写入偏移(即下一条目的本地头位置)

  for (const e of entries) {
    const nameBytes = TEXT_ENCODER.encode(e.dir ? e.path + '/' : e.path);
    if (nameBytes.length > 0xFFFF) throw new Error(`zip: 文件名过长(${e.path})`);
    if (e.data.length > 0xFFFFFFFE) throw new Error(`zip: 文件超过 4GB,store 模式不支持(${e.path})`);
    const crc = e.dir ? 0 : crc32(e.data);
    const size = e.data.length;
    const { time, date } = dosDateTime(e.mtime);

    /* ---- 本地文件头(30 + name)---- */
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);   // 签名 local file header
    lv.setUint16(4, 20, true);           // version needed: 2.0
    lv.setUint16(6, 0x0800, true);       // general purpose bit 11: UTF-8 文件名
    lv.setUint16(8, 0, true);            // method = 0 (store)
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);        // compressed size(store 下等于原大小)
    lv.setUint32(22, size, true);        // uncompressed size
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);           // extra field length
    lh.set(nameBytes, 30);
    chunks.push(lh);
    chunks.push(e.data);

    /* ---- 中央目录记录(46 + name)---- */
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);   // 签名 central directory
    cv.setUint16(4, 20, true);           // version made by (MS-DOS)
    cv.setUint16(6, 20, true);           // version needed
    cv.setUint16(8, 0x0800, true);       // bit 11: UTF-8
    cv.setUint16(10, 0, true);           // method = store
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);           // extra len
    cv.setUint16(32, 0, true);           // comment len
    cv.setUint16(34, 0, true);           // disk number start
    cv.setUint16(36, 0, true);           // internal attrs
    cv.setUint32(38, e.dir ? 0x10 : 0, true); // external attrs(DOS 目录位)
    cv.setUint32(42, offset, true);      // 本地头偏移
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += lh.length + e.data.length;
  }

  /* ---- EOCD(22)---- */
  const cdOffset = offset;
  let cdSize = 0;
  for (const p of cdParts) cdSize += p.length;
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);   // 签名 EOCD
  ev.setUint16(4, 0, true);            // 磁盘号
  ev.setUint16(6, 0, true);            // 中央目录起始磁盘
  ev.setUint16(8, entries.length, true);       // 本盘条目数
  ev.setUint16(10, entries.length, true);      // 总条目数
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);
  ev.setUint16(20, 0, true);           // 注释长度

  let total = cdOffset + cdSize + 22;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of chunks) { out.set(p, pos); pos += p.length; }
  for (const p of cdParts) { out.set(p, pos); pos += p.length; }
  out.set(eocd, pos);
  return out;
}

/* ---------------------------------------------------------------- 解包端 */

function toU8(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  throw new Error('unzip: 入参必须是 Uint8Array/ArrayBuffer');
}

/** 在文件尾部扫描 EOCD(容忍最长 65535 字节注释)。返回 EOCD 偏移,找不到返回 -1。 */
function findEOCD(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const minPos = Math.max(0, u8.length - (22 + 0xFFFF));
  for (let i = u8.length - 22; i >= minPos; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      /* 注释长度必须恰好落在文件尾,防止误匹配到数据里的同值字节 */
      if (i + 22 + dv.getUint16(i + 20, true) === u8.length) return i;
    }
  }
  return -1;
}

/**
 * 解包 zip → [{ path, dir, data }]。
 * - 只支持 store 模式(method=0);遇到 deflate 等直接抛错(零依赖不做 inflate);
 * - 不支持 ZIP64;CRC 逐条校验;
 * - 路径安全:含 ".." 段、绝对路径、Windows 盘符、NUL 的条目一律抛错(zip-slip 防护)。
 */
export function readZipEntries(bytes) {
  const u8 = toU8(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.length < 22) throw new Error('unzip: 数据太短,不是有效的 zip');
  const eocdPos = findEOCD(u8);
  if (eocdPos < 0) throw new Error('unzip: 找不到 EOCD,不是有效的 zip 或已截断');
  const total = dv.getUint16(eocdPos + 10, true);
  const cdSize = dv.getUint32(eocdPos + 12, true);
  const cdOffset = dv.getUint32(eocdPos + 16, true);
  if (total === 0xFFFF || cdOffset === 0xFFFFFFFF) throw new Error('unzip: 不支持 ZIP64 格式');
  if (cdOffset + cdSize > u8.length) throw new Error('unzip: 中央目录越界,zip 已损坏');

  const out = [];
  let p = cdOffset;
  for (let i = 0; i < total; i++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) {
      throw new Error(`unzip: 中央目录第 ${i + 1} 条损坏`);
    }
    const madeBy = dv.getUint16(p + 4, true) >> 8;   // host system(0 = MS-DOS)
    const gpFlags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const extAttrs = dv.getUint32(p + 38, true);
    const localOff = dv.getUint32(p + 42, true);
    const rawName = u8.subarray(p + 46, p + 46 + nameLen);
    /* bit 11 置位或按惯例:文件名按 UTF-8 解(本系统打包必然置位) */
    const name = TEXT_DECODER.decode(rawName);
    p += 46 + nameLen + extraLen + commentLen;

    if (method !== 0) {
      throw new Error(`unzip: 条目 "${name}" 使用了不支持的压缩方式(method=${method}),仅支持 store 模式`);
    }
    if (csize === 0xFFFFFFFF) throw new Error(`unzip: 条目 "${name}" 为 ZIP64,不支持`);

    /* ---- 读本地头拿真实 name/extra 长度,再取数据 ---- */
    if (localOff + 30 > u8.length || dv.getUint32(localOff, true) !== 0x04034b50) {
      throw new Error(`unzip: 条目 "${name}" 的本地头缺失或损坏`);
    }
    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    if (dataStart + csize > u8.length) {
      throw new Error(`unzip: 条目 "${name}" 数据越界,zip 已损坏`);
    }
    const data = u8.subarray(dataStart, dataStart + csize);

    const isDir = name.endsWith('/') || (madeBy === 0 && !!(extAttrs & 0x10));
    if (!isDir && crc32(data) !== crc) {
      throw new Error(`unzip: 条目 "${name}" CRC 校验失败,内容已损坏`);
    }
    const safe = safePath(name);
    if (safe == null) throw new Error(`unzip: 拒绝不安全或非法的条目路径 "${name}"`);

    out.push({
      path: safe,
      dir: isDir,
      data: isDir ? EMPTY : (u8.slice(dataStart, dataStart + csize)),
    });
  }
  return out;
}

/**
 * 条目路径安全化:反斜杠归一为 /,剔除空段与 "." 段;
 * 含 ".."、盘符、绝对路径、NUL 的返回 null(由调用方抛错)。
 */
function safePath(name) {
  let s = String(name);
  if (s.includes('\0')) return null;
  if (s.startsWith('/') || /^[a-zA-Z]:/.test(s)) return null;   // 绝对路径 / 盘符
  const segs = [];
  for (const seg of s.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return null;
    segs.push(seg);
  }
  if (!segs.length) return null;
  return segs.join('/');
}
