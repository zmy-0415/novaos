/* NovaOS 服务 —— 全文索引（增量）
 * 旧实现每次查询都遍历整棵树并对每个文件重新 toLowerCase；这里把两层缓存拆开：
 *   · 路径表：任何 VFS 变更后整体重建（只走目录树、不碰正文，很便宜）；
 *   · 小写正文：按节点 id 缓存，node.modified 变了才重算（改一个文件只重算一个文件）。
 * 结果形状与旧实现一致：{ node, path, line, lineNo }。
 * 挂载的本机目录（/mnt/…）正文在真实磁盘上，不进索引；其文件名搜索由 vfs.search 覆盖。
 */
import { vfs } from './fs.js';
import { ipc } from '../../kernel/bus.js';

const TEXTUAL = /\.(txt|md|json|js|mjs|css|html|htm|csv|log|ini|xml|yml|yaml)$/i;
const MAX_FILE = 256 * 1024;    // 超过 256KB 的文件不参与内容搜索
const MAX_LINE = 120;           // 摘要行截断长度

let files = null;               // [{ node, path }]：可参与内容搜索的文本文件
const lowers = new Map();       // nodeId → { modified, lower }
let dirty = true;

ipc.on('sys/vfs-change', () => { dirty = true; });

const isTextual = (n) => TEXTUAL.test(n.name) || (n.mime || '').startsWith('text/');

function rebuild() {
  files = [];
  const walk = (id, path) => {
    for (const cid of vfs.children.get(id) || []) {
      const n = vfs.nodes.get(cid);
      if (!n || n.hidden) continue;
      const p = path === '/' ? `/${n.name}` : `${path}/${n.name}`;
      if (n.type === 'dir') walk(cid, p);
      else if (isTextual(n)) files.push({ node: n, path: p });
    }
  };
  walk('root', '/');
  /* 清掉已消失节点的缓存，避免长会话内存只增不减 */
  const alive = new Set(files.map(f => f.node.id));
  for (const id of [...lowers.keys()]) if (!alive.has(id)) lowers.delete(id);
  dirty = false;
}

/** 取节点的小写正文；不可索引（超限/非字符串/正文在 OPFS）返回 null */
function lowerOf(node) {
  const c = node.content;
  if (typeof c !== 'string' || c.length > MAX_FILE) return null;
  const hit = lowers.get(node.id);
  if (hit && hit.modified === node.modified) return hit.lower;
  const lower = c.toLowerCase();
  lowers.set(node.id, { modified: node.modified, lower });
  return lower;
}

/** 空闲时预热：把索引建好，避免第一次搜索才付代价。返回已索引文件数 */
export function warmIndex() {
  if (dirty) rebuild();
  for (const f of files) lowerOf(f.node);
  return files.length;
}

export function invalidateIndex() { dirty = true; }

export function indexStats() {
  return { files: files?.length ?? 0, cached: lowers.size, dirty };
}

export function searchContent(query, { limit = 6 } = {}) {
  const q = String(query || '').toLowerCase();
  if (!q) return [];
  if (dirty) rebuild();

  const results = [];
  for (const { node, path } of files) {
    if (results.length >= limit * 3) break;   // 多收一点，排序后截断
    const lower = lowerOf(node);
    if (lower === null) continue;
    const at = lower.indexOf(q);
    if (at < 0) continue;
    const content = node.content;
    /* 摘要：取命中所在行 */
    const lineStart = content.lastIndexOf('\n', at) + 1;
    let lineEnd = content.indexOf('\n', at);
    if (lineEnd < 0) lineEnd = content.length;
    let line = content.slice(lineStart, lineEnd).trim();
    if (line.length > MAX_LINE) {
      const rel = at - lineStart;
      line = (rel > 40 ? '…' : '') + line.slice(Math.max(0, rel - 40), rel + 80) + '…';
    }
    const lineNo = content.slice(0, lineStart).split('\n').length;
    results.push({ node, path, line, lineNo });
  }

  /* 简单排序：文件名命中优先，其次按路径深度 */
  results.sort((a, b) => {
    const an = a.node.name.toLowerCase().includes(q) ? 0 : 1;
    const bn = b.node.name.toLowerCase().includes(q) ? 0 : 1;
    return an - bn || a.path.split('/').length - b.path.split('/').length;
  });
  return results.slice(0, limit);
}
