/* 白板纯模型（node 可测）：sketch = { version, name, nodes:[node], edges:[edge] }
 * node = { id, type:'rect|ellipse|diamond|note|text', x, y, w, h, text, fill, stroke }
 * edge = { id, from, to, label }   from/to 为 node.id
 */
let seq = 0;
export function uid(p = 'n') {
  return `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export const NODE_TYPES = ['rect', 'ellipse', 'diamond', 'note', 'text'];
export const DEFAULTS = {
  rect: { w: 160, h: 64, fill: 'rgba(76,194,255,.12)', stroke: '#4cc2ff' },
  ellipse: { w: 150, h: 70, fill: 'rgba(70,194,110,.12)', stroke: '#46c26e' },
  diamond: { w: 160, h: 90, fill: 'rgba(232,163,61,.12)', stroke: '#e8a33d' },
  note: { w: 140, h: 140, fill: '#fff3bf', stroke: '#e8d67a' },
  text: { w: 180, h: 40, fill: 'transparent', stroke: 'transparent' },
};

export function newSketch(name = '未命名白板') {
  return { version: 1, name, nodes: [], edges: [], createdAt: Date.now() };
}

/** 解析并校验；脏数据宽容清洗 */
export function parseSketch(text) {
  let o;
  try { o = JSON.parse(text); } catch { throw new Error('不是合法的 JSON'); }
  if (!o || typeof o !== 'object' || !Array.isArray(o.nodes)) throw new Error('缺少 nodes 数组，不是白板文件');
  const ids = new Set();
  o.nodes = o.nodes.filter(n => n && NODE_TYPES.includes(n.type) && Number.isFinite(n.x) && Number.isFinite(n.y))
    .map(n => {
      n.id = n.id && !ids.has(n.id) ? n.id : uid();
      ids.add(n.id);
      n.w = Math.max(24, n.w || DEFAULTS[n.type].w);
      n.h = Math.max(24, n.h || DEFAULTS[n.type].h);
      n.text = String(n.text || '');
      n.fill = n.fill || DEFAULTS[n.type].fill;
      n.stroke = n.stroke || DEFAULTS[n.type].stroke;
      return n;
    });
  const live = new Set(o.nodes.map(n => n.id));
  o.edges = (Array.isArray(o.edges) ? o.edges : []).filter(e => e && live.has(e.from) && live.has(e.to) && e.from !== e.to)
    .map(e => ({ id: e.id || uid('e'), from: e.from, to: e.to, label: String(e.label || '') }));
  o.name = o.name || '未命名白板';
  return o;
}

export function addNode(sk, type, x = 80, y = 80, text = '') {
  if (!NODE_TYPES.includes(type)) return null;
  const d = DEFAULTS[type];
  const n = { id: uid(), type, x: Math.round(x), y: Math.round(y), w: d.w, h: d.h, text, fill: d.fill, stroke: d.stroke };
  sk.nodes.push(n);
  return n;
}
export function removeNode(sk, id) {
  const before = sk.nodes.length;
  sk.nodes = sk.nodes.filter(n => n.id !== id);
  sk.edges = sk.edges.filter(e => e.from !== id && e.to !== id);
  return sk.nodes.length < before;
}
export function addEdge(sk, from, to, label = '') {
  if (from === to) return null;
  if (!sk.nodes.some(n => n.id === from) || !sk.nodes.some(n => n.id === to)) return null;
  if (sk.edges.some(e => e.from === from && e.to === to)) return null;   // 去重
  const e = { id: uid('e'), from, to, label };
  sk.edges.push(e);
  return e;
}
export function removeEdge(sk, id) {
  const i = sk.edges.findIndex(e => e.id === id);
  if (i < 0) return false;
  sk.edges.splice(i, 1);
  return true;
}

/** 网格吸附 */
export function snap(v, grid = 10) { return Math.round(v / grid) * grid; }

/** 节点中心与包围盒（连线与导出用） */
export function center(n) { return { x: n.x + n.w / 2, y: n.y + n.h / 2 }; }
export function bounds(sk) {
  if (!sk.nodes.length) return { x: 0, y: 0, w: 0, h: 0 };
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const n of sk.nodes) { x1 = Math.min(x1, n.x); y1 = Math.min(y1, n.y); x2 = Math.max(x2, n.x + n.w); y2 = Math.max(y2, n.y + n.h); }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** 移动节点（带吸附） */
export function moveNode(sk, id, dx, dy, grid = 10) {
  const n = sk.nodes.find(x => x.id === id);
  if (!n) return false;
  n.x = snap(n.x + dx, grid);
  n.y = snap(n.y + dy, grid);
  return true;
}
