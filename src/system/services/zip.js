/* NovaOS 服务 —— 零依赖 zip 打包/解包(store 模式)
 *
 * 分两层:
 * - ./zip-format.js  纯编解码(CRC-32 / 本地头+中央目录+EOCD 读写 / 路径安全),不认 VFS;
 * - 本文件           面向文件系统:VFS 节点数组 ↔ zip 条目,再委托编解码层。
 *
 * 导出 API(名字与拆分前一致):
 *   crc32(bytes)            -> number(uint32)        CRC-32 校验(re-export)
 *   decodeText(u8)          -> string                UTF-8 解码(re-export)
 *   zipNodes(nodes)         -> Uint8Array            VFS 节点数组 → zip 字节
 *   unzip(bytes)            -> [{ path, dir, data }] zip 字节 → 条目数组
 */

import { buildZip, readZipEntries } from './zip-format.js';

export { crc32, decodeText } from './zip-format.js';

const EMPTY = new Uint8Array(0);
const TEXT_ENCODER = new TextEncoder();

/* ---------------------------------------------------------------- 打包端 */

/**
 * VFS 节点数组 → zip(Uint8Array)。
 * - 目录节点也写条目(名称以 / 结尾),空目录不丢;
 * - 每个节点的相对路径由 parentId 链在传入集合内推导;
 *   顶层若传入了 VFS 根(id='root' 或无名称)会被跳过;
 * - 兼容两种条目:VFS 节点(id/parentId/name/type/content),或
 *   已展开的 { path, dir, data }(data 为 Uint8Array,优先于 content);
 * - opfsRef 节点(node.content 为空、真身在 OPFS)请先经 vfs.read 回填 content,
 *   或直接传 { path, data };此处检测到会 console.warn 提醒,避免悄悄打包出空文件。
 */
export function zipNodes(nodes) {
  if (!Array.isArray(nodes)) throw new Error('zipNodes: 入参必须是节点数组');
  const byId = new Map();
  for (const n of nodes) {
    if (n && n.id != null) byId.set(String(n.id), n);
  }

  const entries = [];
  for (const n of nodes) {
    if (!n || n.id === 'root') continue;          // VFS 根不进包
    let path, dir, data = null, mtime;

    if (typeof n.path === 'string' && n.path.length) {
      /* 已展开条目形式 */
      path = n.path;
      dir = !!n.dir;
      data = dir ? EMPTY : (n.data instanceof Uint8Array ? n.data : TEXT_ENCODER.encode(String(n.content ?? '')));
      mtime = n.modified;
    } else {
      if (!n.name) continue;                      // 无名节点(异常数据)跳过
      /* 由 parentId 链推导相对路径 */
      const parts = [];
      let cur = n;
      let hops = 0;
      while (cur && cur.name && cur.id !== 'root') {
        parts.unshift(String(cur.name));
        cur = byId.get(String(cur.parentId));
        if (++hops > 8192) throw new Error('zipNodes: 节点层级异常(疑似 parentId 环)');
      }
      path = parts.join('/');
      if (!path) continue;
      dir = n.type === 'dir';
      if (!dir) {
        if (n.data instanceof Uint8Array) {
          data = n.data;
        } else {
          const text = String(n.content ?? '');
          if (n.opfsRef && text.length === 0) {
            console.warn(`[zip] 节点 "${path}" 内容在 OPFS 中,当前拿到的是空内容;请先 await vfs.read() 回填再打包`);
          }
          data = TEXT_ENCODER.encode(text);
        }
      }
      mtime = n.modified;
    }
    if (data === null) data = EMPTY;
    entries.push({ path, dir, data, mtime });
  }
  return buildZip(entries);
}

/* ---------------------------------------------------------------- 解包端 */

/**
 * 解包 zip → [{ path, dir, data }]。
 * 结构解析、CRC 校验与 zip-slip 防护都在 zip-format.js;此处只是 FS 侧入口。
 */
export function unzip(bytes) {
  return readZipEntries(bytes);
}
