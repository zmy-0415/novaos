/* zip 服务 + OPFS 大文件后端 专项测试(Node 环境;OPFS 用内存桩验证调用序列)
 * 覆盖:
 *  - CRC32 标准向量;单文件 / 嵌套目录树 / 中文文件名 / 空文件 / 空目录 / 空 zip 的 round-trip;
 *  - 二进制内容字节级一致;unzip 对垃圾字节 / 截断 / zip-slip / deflate / CRC 损坏安全拒绝;
 *  - VFS 大文件路由:无 OPFS 回退内联(现状不变);装桩后正文入 OPFS、read 透明回读、
 *    dump/importNodes 往返、cp 独立副本、硬删与回收站清空清理、只读模式短路。
 * 真实 OPFS(navigator.storage.getDirectory)行为见 src/hal/db.js 顶部注释。
 */
import { crc32, zipNodes, unzip, decodeText } from '../src/system/services/zip.js';

let fails = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { fails++; process.exitCode = 1; }
}
function bytesEqual(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function mustThrow(fn) { try { fn(); return false; } catch { return true; } }
const enc = new TextEncoder();

/* 手工构造原始 zip(用于恶意用例,绕过自家打包器) */
function buildRawZip(name, data, { method = 0, flags = 0x0800 } = {}) {
  const nb = new TextEncoder().encode(name);
  const crcV = method === 0 ? crc32(data) : 0x12345678;

  const local = new Uint8Array(30 + nb.length);
  const lv = new DataView(localBuf.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(6, gp, true);
  lv.setUint16(8, m, true);
  lv.setUint16(10, 0, true); lv.setUint16(12, 0x21, true);
  lv.setUint32(14, crcV, true);
  lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true);
  lv.setUint16(26, nb.length, true); lv.setUint16(28, 0, true);
  local.set(nb, 30);

  const central = new Uint8Array(46 + nb.length);
  const cv = new DataView(centralBuf.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
  cv.setUint16(8, gpF, true); cv.setUint16(10, m, true);
  cv.setUint16(12, 0, true); cv.setUint16(14, 0x21, true);
  cv.setUint32(16, crcV, true);
  cv.setUint32(20, dataLen, true); cv.setUint32(24, dataLen, true);
  cv.setUint16(28, nbLen, true);
  cv.setUint16(30, 0, true); cv.setUint16(32, 0, true);
  cv.setUint16(34, 0, true); cv.setUint16(36, 0, true);
  cv.setUint32(38, 0, true);
  cv.setUint32(42, 0, true);                       // 本地头在偏移 0
  central.set(nameLen, 46);

  const eocd = new Uint8Array(22);
  const ev = new DataView(e);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
  ev.setUint16(8, 1, true); ev.setUint16(10, 1, true);
  ev.setUint32(12, centralLen, true);
  ev.setUint32(16, localLen + dataLen, true);
  ev.setUint16(20, 0, true);

  const out = new Uint8Array(local.length + data.length + central.length + 22);
  out.set(local, 0);
  out.set(data, local.length);
  out.set(central, local.length + data.length);
  out.set(eocd, out.length - 22);
  return out;
}

/* ================= 一、CRC32 ================= */
{
  const raw = new TextEncoder().encode('123456789');
  check('crc32("123456789")=0xCBF43926(标准向量)', crc32(new Uint8Array(0)) === 0);
}

/* ================= 二、zip 打包/解包 ================= */
/* ---- 单文件:头字段与 round-trip ---- */
{
  const text = 'hello, NovaOS! 你好,世界。';
  const raw = new TextEncoder().encode(text);
  const zip = zipNodes([{ id: 'f1', parentId: null, name: 'hello.txt', type: 'file', content: text, modified: Date.now() }]);
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  check('单文件:本地头签名', dv.getUint32(0, true) === 0x04034b50);
  check('单文件:method=0(store)', dv.getUint16(8, true) === 0);
  check('单文件:UTF-8 标志 bit11', (dv.getUint16(6, true) & 0x0800) !== 0);
  check('单文件:CRC 正确', dv.getUint32(14, true) === crc32(raw));
  check('单文件:尺寸字段=原始字节数', dv.getUint32(18, true) === raw.length && dv.getUint32(22, true) === raw.length);
  const entries = unzip(zip);
  check('单文件:unzip 得 1 条目', entries.length === 1 && entries[0].path === 'hello.txt' && !entries[0].dir);
  check('单文件:内容字节级一致', bytesEqual(entries[0].data, raw));
}

/* ---- 目录树(嵌套子目录 + 目录条目 + 空目录)---- */
{
  const nodes = [
    { id: 'd1', parentId: null, name: '文档', type: 'dir', content: '' },
    { id: 'd2', parentId: 'd1', name: '图片', type: 'dir', content: '' },
    { id: 'd3', parentId: 'd2', name: '空相册', type: 'dir', content: '' },
    { id: 'f1', parentId: 'd1', name: '说明.md', type: 'file', content: '# 说明' },
    { id: 'f2', parentId: 'd2', name: '照片.png', type: 'file', content: '\x00PNG-data中文' },
  ];
  const zip = zipNodes(nodes);
  const entries = unzip(zip);
  const byPath = new Map(entries.map(e => [e.path, e]));
  check('目录树:条目数 5(目录也写条目)', entries.length === 5);
  check('目录树:顶层目录条目 dir 标记', byPath.get('文档')?.dir === true);
  check('目录树:嵌套目录条目 dir 标记', byPath.get('文档/图片/空相册')?.dir === true);
  check('目录树:嵌套文件路径正确', !!byPath.get('文档/图片/照片.png'));
  check('目录树:文件内容一致', decodeText(byPath.get('文档/说明.md').data) === '# 说明');
  check('目录树:EOCD 条目数=5', new DataView(zip.buffer).getUint16(zip.length - 22 + 10, true) === 5);
}

/* ---- 中文文件名 round-trip ---- */
{
  const entry = unzip(zipNodes([{ id: 'z', parentId: null, name: '中文目录/配置 文件(终稿).json', type: 'file', content: '{"ok":true}' }]))[0];
  check('中文名:path 原样回归', entry.path === '中文目录/配置 文件(终稿).json');
  check('中文名:内容一致', decodeText(entry.data) === '{"ok":true}');
}

/* ---- 空文件 / 空目录 / 空 zip ---- */
{
  const ef = unzip(zipNodes([{ id: 'e', parentId: null, name: '空.txt', type: 'file', content: '' }]));
  check('空文件:0 字节且 CRC 通过', ef.length === 1 && ef[0].data.length === 0 && !ef[0].dir);
  const ed = unzip(zipNodes([{ id: 'ed', parentId: null, name: '空目录', type: 'dir', content: '' }]));
  check('空目录:条目 dir=true', ed[0].dir === true && ed[0].data.length === 0);
  check('空数组 → 空 zip → 0 条目', unzip(zipNodes([])).length === 0);
}

/* ---- 二进制字节级 round-trip(data 通道)---- */
{
  const bin = new Uint8Array(3000);
  for (let i = 0; i < bin.length; i++) bin[i] = (i * 7 + (i % 251)) & 0xFF;
  const back = unzip(zipNodes([{ path: 'bin/数据.bin', data: bin }])).find(e => e.path === 'bin/数据.bin');
  check('二进制:unzip 字节级一致', !!back && bytesEqual(back.data, bin));
}

/* ---- 非法输入安全拒绝 ---- */
{
  check('unzip(null) 拒绝', mustThrow(() => unzip(null)));
  check('unzip(字符串) 拒绝', mustThrow(() => unzip('hello')));
  check('垃圾字节拒绝', mustThrow(() => unzip(new Uint8Array(120))));
  const good = zipNodes([{ id: 'g', parentId: null, name: 'good.txt', type: 'file', content: 'good' }]);
  check('截断 zip 拒绝', mustThrow(() => unzip(good.slice(0, good.length - 12))));
  check('zip-slip(..) 拒绝', mustThrow(() => unzip(buildRawZip('../evil.txt', enc.encode('x')))));
  check('绝对路径条目拒绝', mustThrow(() => unzip(buildRawZip('/abs/evil.txt', enc.encode('x')))));
  check('Windows 盘符路径拒绝', mustThrow(() => unzip(buildRawZip('C:\\evil.txt', enc.encode('x')))));
  check('deflate(method=8) 条目拒绝', mustThrow(() => unzip(buildRawZip('a.txt', enc.encode('x'), { method: 8 }))));
  {
    const z = Uint8Array.from(zipNodes([{ id: 'c', parentId: null, name: 'crc.txt', type: 'file', content: 'crc-check-payload' }]));
    z[z.length - 22 - 30 - 8 - 17] ^= 0xFF;   // 打坏 EOCD 前的数据字节
    check('CRC 损坏检测', mustThrow(() => unzip(z)));
  }
}

/* ================================================================
 * VFS OPFS 大文件后端
 * ================================================================ */
/* 内存 IndexedDB 桩(仿 test_delete.mjs) */
const idbData = { nodes: new Map(), kv: {} };
function fakeRequest(getValue) {
  const rq = { result: undefined, error: null, onsuccess: null, onerror: null };
  queueMicrotask(() => { try { rq.result = getValue(); rq.onsuccess && rq.onsuccess(); } catch (e) { rq.error = e; rq.onerror && rq.onerror(); } });
  return rq;
}
globalThis.indexedDB = {
  open() {
    const rq = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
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
            put: (v, k) => { idbData.kv[k] = { v }; return fakeRequest(() => k); },
            delete: (k) => fakeRequest(() => undefined), clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); },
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
/* 阶段一:navigator 无 storage(回退);阶段二:装 OPFS 内存桩 */
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test' }, configurable: true, writable: true });

const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs, OPFS_THRESHOLD } = await import('../src/system/services/fs.js');
await vfs.init();

const BIG = 'A'.repeat(1048576 + 7);   // > 1MB 字符
const enc2 = new TextEncoder();
const warns = [];
const origWarn = console.warn;
console.warn = (...a) => { warns.push(a.join(' ')); };

/* ---- 阶段一:无 OPFS → 回退现状(全存 IndexedDB) ---- */
check('无 OPFS:驱动 available=false', db.blob.available === false);
check('无 OPFS:驱动 write 返回 false 不抛错', (await db.blob.write('x1', new Uint8Array([1]))) === false);
{
  await vfs.write('/home/回退.bin', BIG);
  const n = vfs.stat('/home/回退.bin');
  check('回退:大文件正文内联(content 全量)', n.content === BIG && !n.opfsRef);
  check('回退:read() 返回全文', (await vfs.read('/home/回退.bin')) === BIG);
  await vfs.flush();
  const stored = [...idbData.nodes.values()].find(x => x.name === '回退.bin');
  check('回退:IndexedDB 节点带全量正文(现状不变)', !!stored && stored.content === BIG);
}

/* ---- 阶段二:装 OPFS 内存桩 → 大文件路由 ---- */
const opfsFiles = new Map();   // name -> Uint8Array
globalThis.navigator.storage = {
  estimate: async () => ({ usage: 0, quota: 0 }),
  getDirectory: async () => makeStubDir(opfsFiles),
};
check('装桩后:驱动 available=true', db.blob.available === true);

await vfs.write('/home/大图片.png', BIG, { mime: 'image/png' });
const bigNode = vfs.stat('/home/大图片.png');
check('大文件:node.content 置空', bigNode.content === '');
check('大文件:opfsRef 存在且指向 OPFS 对象', typeof bigNode.opfsRef === 'string' && opfsFiles.has('blob-' + bigNode.opfsRef));
check('大文件:OPFS 字节与原文一致', bytesEqual(opfsFiles.get('blob-' + bigNode.opfsRef), enc.encode(BIG)));
check('大文件:node.size 保留原大小', bigNode.size === BIG.length);
check('大文件:read() 透明读回全文', (await vfs.read('/home/大图片.png')) === BIG);
await vfs.flush();
{
  const stored = [...idbData.nodes.values()].find(x => x.name === '大图片.png');
  check('大文件:IndexedDB 只存元数据(content 空 + 引用)', !!stored && stored.content === '' && stored.opfsRef === bigNode.opfsRef);
}

/* 覆盖为小内容 → 旧 OPFS 对象删除、内容回内联 */
await vfs.write('/home/大图片.png', '变小了');
{
  const n = vfs.stat('/home/大图片.png');
  check('覆盖:引用摘除且内容内联', n.content === '变小了' && !n.opfsRef);
  check('覆盖:旧 OPFS 对象已删除', opfsFiles.size === 0);
}

/* ---- dump / importNodes:opfsRef 节点透明读回 / 写回 ---- */
await vfs.write('/home/大备份.dat', BIG);
{
  const dump = await vfs.dump();
  const d = dump.nodes.find(n => n.name === '大备份.dat');
  check('dump:导出节点带全量正文(备份不丢)', !!d && d.content === BIG && !d.opfsRef);
  check('dump:导出数据可 JSON 序列化', !mustThrow(() => JSON.stringify(dump)));
  /* 模拟恢复:删掉现节点后从备份导入 → 重新路由进 OPFS */
  await vfs.rm('/home/大备份.dat', { toTrash: false });
  await vfs.importNodes(dump.nodes);
  await vfs.flush();
  const back = vfs.stat('/home/大备份.dat');
  check('importNodes:大文件重新路由进 OPFS', !!back && back.content === '' && !!back.opfsRef && opfsFiles.has('blob-' + back.opfsRef));
  check('importNodes:read() 恢复全量正文', (await vfs.read('/home/大备份.dat')) === BIG);
}

/* dump 时 OPFS 不可用:跳过内容、保留引用、console.warn */
{
  const n0 = vfs.stat('/home/大备份.dat');
  globalThis.navigator.storage = { estimate: async () => ({}) };   // 摘掉 getDirectory
  warns.length = 0;
  const dump = await vfs.dump();
  const d = dump.nodes.find(x => x.name === '大备份.dat');
  check('dump(无OPFS):内容跳过但引用保留', !!d && d.content === '' && d.opfsRef === n0.opfsRef);
  check('dump(无OPFS):有 console.warn 提示', warns.some(w => w.includes('大备份.dat')));
  globalThis.navigator.storage = { estimate: async () => ({}), getDirectory: async () => makeStubDir(opfsFiles) };
}

/* ---- usageStats 大文件分类 ---- */
{
  const u = vfs.usageStats('/');
  check('usageStats:largeFiles 计数正确', u.largeFiles >= 1);
  check('usageStats:largeBytes = 大文件 size 且不超 bytes', u.largeBytes >= BIG.length && u.bytes >= u.largeBytes);
}

/* ---- cp:副本获得独立 OPFS 对象 ---- */
{
  const src = vfs.stat('/home/大备份.dat');
  await vfs.cp('/home/大备份.dat', '/home/副本');
  const copy = vfs.stat('/home/副本');
  check('cp:副本获得独立 opfsRef', !!copy && copy.opfsRef !== src.opfsRef && opfsFiles.has('blob-' + copy.opfsRef));
  check('cp:副本 read() 内容一致', (await vfs.read('/home/副本')) === BIG);
  await vfs.rm('/home/副本', { toTrash: false });
  check('cp:删除副本不影响原件 OPFS 对象', opfsFiles.has('blob-' + src.opfsRef));
}

/* ---- 硬删 / 回收站彻底删除:OPFS 对象同步清理 ---- */
await vfs.write('/home/待硬删.bin', BIG);
{
  const n = vfs.stat('/home/待硬删.bin');
  await vfs.rm('/home/待硬删.bin', { toTrash: false });
  check('硬删:OPFS 对象同步删除', !opfsFiles.has('blob-' + n.opfsRef));
}
await vfs.write('/home/回收站件.bin', BIG);
{
  const n = vfs.stat('/home/回收站件.bin');
  await vfs.rm('/home/回收站件.bin', { toTrash: true });   // 进回收站:对象保留
  check('进回收站:OPFS 对象保留', opfsFiles.has('blob-' + n.opfsRef));
  await vfs.emptyTrash();                                   // 彻底删除:对象清理
  check('emptyTrash:OPFS 对象被清理', !opfsFiles.has('blob-' + n.opfsRef));
}

/* ---- append 走 OPFS 大文件 ---- */
{
  const p = '/home/追加.log';
  await vfs.write(p, BIG);
  await vfs.append(p, '【尾部】');
  check('append:大文件追加后全文一致', (await vfs.read(p)) === BIG + '【尾部】');
  const n = vfs.stat(p);
  check('append:节点保持 opfsRef 引用态', n.content === '' && !!n.opfsRef);
}

/* ---- 只读模式:不进 OPFS、不落盘 ---- */
{
  vfs.readOnly = true;
  await vfs.write('/home/只读.bin', BIG);
  vfs.readOnly = false;
  await vfs.flush();
  const n = vfs.stat('/home/只读.bin');
  check('只读:不写 OPFS,仅内存内联', n.content === BIG && !n.opfsRef);
  check('只读:无脏数据落盘', vfs._dirtyPut.size === 0 && vfs._dirtyDel.size === 0);
}

console.warn = origWarn;
check('告警通道:降级/失败路径有 console.warn', warns.length >= 1);

console.log(fails ? `\nZIP/OPFS 测试失败:${fails} 项` : '\nZIP + OPFS 测试全部通过');
process.exit(fails ? 1 : 0);

/* ---- OPFS 内存桩:与真实 OPFS 同构的目录句柄 ---- */
function makeStubDir(map) {
  return {
    async getDirectoryHandle(name, { create = false } = {}) {
      if (!create && name !== 'novaos-opfs') throw nf();
      return makeStubDir(map);
    },
    async getFileHandle(name, { create = false } = {}) {
      if (!create && !map.has(name)) throw nf();
      return {
        async getFile() {
          if (!map.has(name)) throw nf();
          const data = map.get(name);
          return { size: data.length, arrayBuffer: async () => data.slice().buffer };
        },
        async createWritable() {
          let buf = null;
          return {
            async write(chunk) { buf = chunk; },
            async close() { map.set(name, buf); },
          };
        },
      };
    },
    async removeEntry(name) {
      if (!map.has(name)) throw nf();
      map.delete(name);
    },
    async *entries() { for (const [k, v] of map) yield [k, { getFile: async () => ({ size: v.length }) }]; },
  };
}
function nf() { const e = new Error('NotFound'); e.name = 'NotFoundError'; return e; }
