/* 图片与二进制内容专项测试：MIME 兜底 / data URL 往返 / 导入不再把图片读成文本 / 打开路由 / zip 二进制往返
 * 运行: node tools/test_media.mjs
 */
import { EventEmitter } from 'node:events';

/* ---- 浏览器环境桩（同 test_pkg.mjs） ---- */
function fakeEl(tag = 'div') {
  const el = {
    tagName: String(tag).toUpperCase(), nodeType: 1, children: [], parentNode: null,
    className: '', innerHTML: '', textContent: '', value: '', hidden: false, disabled: false,
    dataset: {}, tabIndex: 0, draggable: false,
    style: new Proxy({ setProperty() { }, removeProperty() { }, getPropertyValue() { return ''; } }, { get(t, k) { if (k in t) return t[k]; return ''; }, set(t, k, v) { t[k] = v; return true; } }),
    classList: { add() { }, remove() { }, toggle() { }, contains() { return false; } },
    addEventListener() { }, removeEventListener() { },
    append(...cs) { for (const c of cs.flat(Infinity)) if (c) { c.parentNode = el; el.children.push(c); } },
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    remove() { }, removeChild() { }, querySelector() { return null; }, querySelectorAll() { return []; },
    setAttribute() { }, getAttribute() { return null; }, closest() { return null; }, contains() { return false; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    focus() { }, click() { }, select() { }, scrollIntoView() { },
    getContext() { return new Proxy({}, { get: () => () => { } }); },
    get firstChild() { return el.children[0] || null; },
  };
  return el;
}
globalThis.document = {
  getElementById: () => fakeEl('div'), querySelector: () => null, querySelectorAll: () => [],
  createElement: (t) => fakeEl(t), createTextNode: (t) => ({ nodeType: 3, textContent: t }),
  addEventListener() { }, removeEventListener() { },
  documentElement: fakeEl('html'), body: fakeEl('body'), head: fakeEl('head'),
  title: '', activeElement: null, visibilityState: 'visible',
};
globalThis.window = globalThis;
globalThis.addEventListener = () => { };
globalThis.removeEventListener = () => { };
globalThis.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);
globalThis.cancelAnimationFrame = () => { };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test' }, configurable: true, writable: true });
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
globalThis.location = { href: 'http://127.0.0.1:8137/', reload() { }, origin: 'http://127.0.0.1:8137' };
globalThis.history = { pushState() { }, replaceState() { } };
globalThis.innerWidth = 1280; globalThis.innerHeight = 800;

const idbData = { nodes: new Map(), kv: {} };
function fakeRequest(getValue) {
  const rq = { result: undefined, error: null, onsuccess: null, onerror: null };
  queueMicrotask(() => { try { rq.result = getValue(); rq.onsuccess && rq.onsuccess(); } catch (e) { rq.error = e; rq.onerror && rq.onerror(); } });
  return rq;
}
globalThis.indexedDB = {
  open() {
    const rq = { result: null, onsuccess: null, onerror: null };
    const conn = {
      objectStoreNames: { contains: () => true },
      createObjectStore() { return { createIndex() { } }; },
      transaction() {
        const stores = {
          nodes: {
            get: (k) => fakeRequest(() => idbData.nodes.get(k)),
            getAll: () => fakeRequest(() => [...idbData.nodes.values()]),
            put: (v) => { idbData.nodes.set(v.id, v); return fakeRequest(() => v.id); },
            delete: (k) => { idbData.nodes.delete(k); return fakeRequest(() => undefined); },
            clear: () => { idbData.nodes.clear(); return fakeRequest(() => undefined); },
            createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
          },
          kv: {
            get: (k) => fakeRequest(() => (idbData.kv[k] ?? {}).v),
            getAllKeys: () => fakeRequest(() => Object.keys(idbData.kv)),
            clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); },
            put: (v, k) => { idbData.kv[k] = { v }; return fakeRequest(() => k); },
            delete: (k) => { delete idbData.kv[k]; return fakeRequest(() => undefined); },
            clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); },
            createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
          },
        };
        const t = { oncomplete: null, onerror: null, objectStore: (n) => stores[n] };
        queueMicrotask(() => t.oncomplete && t.oncomplete());
        return t;
      },
    };
    queueMicrotask(() => { rq.result = conn; rq.result.version = 1; rq.onsuccess && rq.onsuccess(); });
    return rq;
  },
};
globalThis.navigator.storage = { estimate: async () => ({ usage: 0, quota: 0 }), persist: async () => true, persisted: async () => true };
Object.defineProperty(globalThis, 'crypto', { value: { subtle: { digest: async () => new ArrayBuffer(32) } }, configurable: true, writable: true });
function param() { const o = { value: 0 }; o.setValueAtTime = () => o; o.linearRampToValueAtTime = () => o; o.exponentialRampToValueAtTime = () => o; return o; }
globalThis.AudioContext = class {
  constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
  resume() { return Promise.resolve(); }
  createGain() { return { gain: param(), connect() { }, disconnect() { } }; }
  createOscillator() { return { type: '', frequency: param(), connect() { }, start() { }, stop() { } }; }
  createBufferSource() { return { connect() { }, start() { }, stop() { } }; }
  createMediaElementSource() { return { connect() { } }; }
  createBuffer() { return { getChannelData: () => new Float32Array(8) }; }
};
globalThis.Audio = class { constructor() { this.volume = 1; } play() { return Promise.resolve(); } pause() { } };

/* FileReader 桩：readAsDataURL 与浏览器一致（type 为空时前缀是 application/octet-stream） */
globalThis.FileReader = class {
  readAsDataURL(f) {
    queueMicrotask(() => {
      this.result = `data:${f.type || 'application/octet-stream'};base64,${Buffer.from(f._bytes).toString('base64')}`;
      this.onload && this.onload();
    });
  }
};
const mkFile = (name, bytes, type = '') => ({
  name, type, _bytes: bytes,
  async text() { return new TextDecoder().decode(bytes); },
  async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
});

/* ---------------- 开始测试 ---------------- */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
const { guessMime, isBinaryNode, isImageName, isImageNode, isDataUrl, bytesToDataUrl, dataUrlToBytes } = await import('../src/kernel/vfs/model.js');
await vfs.init();
const { registry } = await import('../src/system/services/apps.js');
registry.init();
const { zipNodes, unzip, decodeText } = await import('../src/system/services/zip.js');
const fileops = await import('../src/system/services/fileops.js');

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { process.exitCode = 1; fail++; }
}
const bytesEq = (a, b) => a instanceof Uint8Array && b instanceof Uint8Array && a.length === b.length && a.every((x, i) => x === b[i]);
const enc = (s) => new TextEncoder().encode(s);

/* ================= 1. MIME 与图片判定兜底 ================= */
for (const [ext, mime] of [
  ['webp', 'image/webp'], ['bmp', 'image/bmp'], ['avif', 'image/avif'], ['apng', 'image/apng'],
  ['tif', 'image/tiff'], ['tiff', 'image/tiff'], ['heic', 'image/heic'], ['heif', 'image/heif'],
  ['jfif', 'image/jpeg'], ['png', 'image/png'],
]) check(`guessMime：.${ext} → ${mime}`, guessMime(`a.${ext}`, 'file') === mime);
check('guessMime：.WEBP 大小写不敏感', guessMime('a.WEBP', 'file') === 'image/webp');
check('guessMime：未知扩展名仍是 octet-stream', guessMime('a.unknown', 'file') === 'application/octet-stream');
check('isImageName：按扩展名（大小写不敏感）', isImageName('x.WebP') && !isImageName('x.txt'));
check('isImageNode：mime 不可靠时按扩展名兜底', isImageNode({ name: 'x.webp', mime: 'application/octet-stream' }));
check('isImageNode：mime 可靠时按 mime', isImageNode({ name: 'noext', mime: 'image/png' }));
check('isImageNode：文本文件不算图片', !isImageNode({ name: 'a.txt', mime: 'text/plain' }) && !isImageNode(null));
check('isBinaryNode：图片/压缩包算二进制', isBinaryNode('a.webp', 'image/webp') && isBinaryNode('a.zip', 'application/octet-stream'));
check('isBinaryNode：普通文本不算', !isBinaryNode('a.txt', 'text/plain') && !isBinaryNode('a.unknown', 'application/octet-stream'));

/* ================= 2. data URL 往返 ================= */
const SMALL = new Uint8Array([0, 1, 127, 128, 254, 255, 0x52, 0x49, 0x46, 0x46]);
check('bytesToDataUrl：前缀带 mime', bytesToDataUrl(SMALL, 'image/webp').startsWith('data:image/webp;base64,'));
check('dataUrlToBytes：小字节无损', bytesEq(dataUrlToBytes(bytesToDataUrl(SMALL, 'image/webp')), SMALL));
const BIG = new Uint8Array(300 * 1024);
for (let i = 0; i < BIG.length; i++) BIG[i] = (i * 37) & 0xFF;
check('dataUrlToBytes：300KB 分块无损', bytesEq(dataUrlToBytes(bytesToDataUrl(BIG, 'application/octet-stream')), BIG));
check('dataUrlToBytes：非 base64 的 data URL', new TextDecoder().decode(dataUrlToBytes('data:text/plain,hello%20world')) === 'hello world');
check('dataUrlToBytes：普通文本按 UTF-8', new TextDecoder().decode(dataUrlToBytes('纯文本')) === '纯文本');
check('isDataUrl：识别 data URL / 排除普通文本', isDataUrl('data:image/webp;base64,AA==') && isDataUrl('data:text/plain,hi') && !isDataUrl('hello') && !isDataUrl(null));

/* ================= 3. 导入：浏览器不给 type 时也不能把图片读成文本 ================= */
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0xFF, 0x00, 0x80]);
const DIR = '/home/User/图片';
await vfs.ensureDir(DIR);
const imported = await fileops.importFiles([
  mkFile('shot.webp', WEBP, ''),                             // 浏览器没给 type（旧实现会 f.text() 读成乱码）
  mkFile('old.webp', WEBP, 'application/octet-stream'),      // 只给了 octet-stream
  mkFile('pic.png', WEBP, 'image/png'),
  mkFile('note.txt', enc('文本内容'), ''),
  mkFile('blob.bin', WEBP, ''),
], DIR);
check('导入数量正确', imported === 5);
const shot = vfs.stat(`${DIR}/shot.webp`);
check('webp 无 type：mime 按扩展名推断', shot.mime === 'image/webp');
check('webp 无 type：正文是 data URL 且字节无损', isDataUrl(shot.content) && bytesEq(dataUrlToBytes(shot.content), WEBP));
check('octet-stream 的 webp：前缀归一为 image/webp', vfs.stat(`${DIR}/old.webp`).content.startsWith('data:image/webp;base64,'));
check('png：保持 image/png', vfs.stat(`${DIR}/pic.png`).content.startsWith('data:image/png;base64,') && bytesEq(dataUrlToBytes(vfs.stat(`${DIR}/pic.png`).content), WEBP));
check('txt：仍是文本', (await vfs.read(`${DIR}/note.txt`)) === '文本内容' && vfs.stat(`${DIR}/note.txt`).mime === 'text/plain');
check('.bin：按二进制导入', isDataUrl(vfs.stat(`${DIR}/blob.bin`).content) && bytesEq(dataUrlToBytes(vfs.stat(`${DIR}/blob.bin`).content), WEBP));
check('导入后 vfs.read 读到的是 data URL', (await vfs.read(`${DIR}/shot.webp`)).startsWith('data:image/webp;base64,'));

/* ================= 4. 打开路由：mime 不可靠的老数据也要进相册 ================= */
const launched = [];
fileops.setLauncher((id, a) => launched.push([id, a]));
await vfs.write(`${DIR}/legacy.webp`, bytesToDataUrl(WEBP, 'image/webp'), { mime: 'application/octet-stream' });
fileops.openPath(`${DIR}/legacy.webp`);
check('mime 为 octet-stream 的 webp 仍走相册', launched.at(-1)?.[0] === 'gallery' && launched.at(-1)?.[1].view === `${DIR}/legacy.webp`);
fileops.openPath(`${DIR}/shot.webp`);
check('正常 webp 走相册', launched.at(-1)?.[0] === 'gallery');
fileops.openPath(`${DIR}/note.txt`);
check('txt 走编辑器', launched.at(-1)?.[0] === 'editor');
await vfs.write(`${DIR}/song.mp3`, 'x', { mime: 'application/octet-stream' });
fileops.openPath(`${DIR}/song.mp3`);
check('mime 缺失的 mp3 走音乐', launched.at(-1)?.[0] === 'music');
await vfs.write(`${DIR}/clip.mp4`, 'x', { mime: 'application/octet-stream' });
fileops.openPath(`${DIR}/clip.mp4`);
check('mime 缺失的 mp4 走视频', launched.at(-1)?.[0] === 'video');
await vfs.write(`${DIR}/doc.md`, '# 标题', { mime: 'application/octet-stream' });
fileops.openPath(`${DIR}/doc.md`);
check('md 走 Markdown 编辑器', launched.at(-1)?.[0] === 'markdown');

/* ================= 5. zip：二进制条目字节级往返（终端 zip/unzip 的约定） ================= */
const zipBytes = zipNodes([
  { path: 'dir', dir: true },
  { path: 'dir/a.webp', data: dataUrlToBytes(bytesToDataUrl(WEBP, 'image/webp')) },
  { path: 'dir/说明.txt', data: enc('中文文本') },
]);
const back = unzip(zipBytes);
check('目录条目保留', back.some(e => e.dir && e.path === 'dir'));
const img = back.find(e => e.path === 'dir/a.webp');
check('二进制条目字节一致', !!img && bytesEq(img.data, WEBP));
check('文本条目 UTF-8 还原', decodeText(back.find(e => e.path === 'dir/说明.txt').data) === '中文文本');
check('解出的图片按 data URL 写回仍无损', (() => {
  const mime = guessMime('a.webp', 'file');
  if (!isBinaryNode('a.webp', mime)) return false;
  return bytesEq(dataUrlToBytes(bytesToDataUrl(img.data, mime)), WEBP);
})());

console.log(fail === 0 ? '\nMEDIA 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
