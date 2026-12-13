/* NovaOS 内核 —— VFS 数据模型（纯函数层，无 IO）
 * 节点形状、MIME 推断、二进制/图片判定、data URL 编解码都收在这里，
 * 让 vfs.js 只负责树与持久化。
 */

export const TRASH_ID = 'trash';
/* 大文件阈值:文件内容字符数超过该值时,正文写入 OPFS(db.blob),
 * node.content 置空、node.opfsRef 记录引用 id;IndexedDB 只存元数据。
 * 不支持 OPFS 的环境(Node 测试/旧浏览器)自动回退:一切照旧全存 IndexedDB。 */
export const OPFS_THRESHOLD = 1024 * 1024;   // 1MB 字符

/* 深拷贝兜底:structuredClone 不存在时(旧环境/Node 14)用序列化拷贝(节点均为纯 JSON 数据) */
export const deepClone = typeof structuredClone === 'function'
  ? structuredClone
  : (v) => JSON.parse(JSON.stringify(v));

/* 常见扩展名 → MIME（未命中一律 application/octet-stream，避免文本默认污染二进制文件） */
const MIME_BY_EXT = {
  js: 'text/javascript', mjs: 'text/javascript', json: 'application/json',
  css: 'text/css', html: 'text/html', htm: 'text/html', md: 'text/markdown',
  txt: 'text/plain', csv: 'text/csv', log: 'text/plain', ini: 'text/plain',
  xml: 'application/xml', yml: 'text/yaml', yaml: 'text/yaml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', apng: 'image/apng',
  bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
  heic: 'image/heic', heif: 'image/heif',
  svg: 'image/svg+xml', ico: 'image/x-icon',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mkv: 'video/x-matroska', ogv: 'video/ogg', avi: 'video/x-msvideo',
  pdf: 'application/pdf', zip: 'application/zip', url: 'app/shortcut',
  napkg: 'application/x-nova-app-package',
};
export function guessMime(name, type) {
  if (type === 'dir') return 'inode/directory';
  const m = String(name).match(/\.([a-z0-9]+)$/i);
  return (m && MIME_BY_EXT[m[1].toLowerCase()]) || 'application/octet-stream';
}

/* 二进制判定：VFS 约定二进制文件的内容存 data URL（见 services/fileops.js importFiles）。
   未知扩展名按文本处理，与导入行为保持一致。 */
const BINARY_MIME_RE = /^(image|audio|video|font)\//;
const BINARY_EXT_RE = /\.(zip|napkg|pdf|woff2?|ttf|otf|eot|exe|dll|so|dylib|bin|dat|7z|rar|gz|tar|wasm)$/i;
export function isBinaryNode(name, mime) {
  return BINARY_MIME_RE.test(mime || '') || BINARY_EXT_RE.test(String(name || ''));
}

/* 图片判定：mime 缺失或不准时（导入/解压的老数据常是 octet-stream）靠扩展名兜底 */
const IMAGE_EXT_RE = /\.(png|jpe?g|jfif|gif|webp|avif|apng|bmp|tiff?|heic|heif|svg|ico)$/i;
export function isImageName(name) { return IMAGE_EXT_RE.test(String(name || '')); }
export function isImageNode(node) {
  return !!node && (String(node.mime || '').startsWith('image/') || isImageName(node.name));
}

/**
 * 从快捷方式正文里取出目标应用 id。
 * 快捷方式靠 mime='app/shortcut' 识别，但复制/追加/宿主拷贝这些路径会把自定义
 * mime 退回成按扩展名推断的结果（无扩展名 → octet-stream），图标于是变成通用文件。
 * 正文本身是 {"app":"id"}，据此兜底识别。
 */
export function shortcutAppOf(content) {
  const s = String(content ?? '');
  if (!s || s.length > 4096 || s[0] !== '{') return null;
  try {
    const o = JSON.parse(s);
    return o && typeof o.app === 'string' && o.app ? o.app : null;
  } catch { return null; }
}

/* data URL ↔ 字节：VFS 里二进制文件的正文一律存 data URL */
export function isDataUrl(content) {
  return typeof content === 'string' && /^data:[\w.+-]+\/[\w.+-]+[;,]/i.test(content);
}
export function bytesToDataUrl(bytes, mime = 'application/octet-stream') {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const CHUNK = 0x8000;   // 分块，避免 String.fromCharCode 参数过多爆栈
  for (let i = 0; i < u8.length; i += CHUNK) bin += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
  return `data:${mime};base64,${btoa(bin)}`;
}
export function dataUrlToBytes(content) {
  const s = String(content ?? '');
  if (!isDataUrl(s)) return new TextEncoder().encode(s);   // 非 data URL 按纯文本处理
  const comma = s.indexOf(',');
  const b64 = s.slice(comma + 1);
  if (!/;base64/i.test(s.slice(0, comma))) return new TextEncoder().encode(decodeURIComponent(b64));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 新建节点：id 缺省时生成时间戳+随机后缀 */
export function newNode(partial) {
  return {
    id: partial.id || `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    parentId: partial.parentId,
    name: partial.name,
    type: partial.type || 'file',
    mime: partial.mime || guessMime(partial.name, partial.type),
    content: partial.content ?? '',
    size: partial.size ?? (partial.content ? String(partial.content).length : 0),
    hidden: !!partial.hidden,
    origin: partial.origin || null,
    /* OPFS 大文件引用:content 为空时正文存放在 OPFS(见 db.blob) */
    opfsRef: partial.opfsRef || null,
    created: partial.created || Date.now(),
    modified: partial.modified || Date.now(),
  };
}
