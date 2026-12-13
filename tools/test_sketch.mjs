/* 设计白板专项测试：模型纯函数 + 契约/路由静态断言
 * 运行: node tools/test_sketch.mjs
 */
const {
  newSketch, parseSketch, addNode, removeNode, addEdge, removeEdge,
  snap, center, bounds, moveNode, NODE_TYPES, DEFAULTS,
} = await import('../src/apps/sketch/lib/model.js');

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { process.exitCode = 1; fail++; }
}

/* ---- 1. 模型 ---- */
const sk = newSketch('架构');
check('newSketch：空结构', sk.nodes.length === 0 && sk.edges.length === 0 && sk.name === '架构');
const a = addNode(sk, 'rect', 100, 80, 'API 网关');
const b = addNode(sk, 'ellipse', 320, 80, '服务 A');
check('addNode：类型/位置/默认尺寸', a.type === 'rect' && a.x === 100 && a.w === DEFAULTS.rect.w);
check('addNode：非法类型拒绝', addNode(sk, 'hex', 0, 0) === null);
const e1 = addEdge(sk, a.id, b.id, 'HTTP');
check('addEdge：建立连线', !!e1 && sk.edges.length === 1);
check('addEdge：自环拒绝', addEdge(sk, a.id, a.id) === null);
check('addEdge：重复拒绝', addEdge(sk, a.id, b.id) === null);
check('addEdge：幽灵端点拒绝', addEdge(sk, a.id, '不存在') === null);
check('snap：网格取整', snap(104) === 100 && snap(106) === 110);
check('center：矩形中心', center(a).x === 100 + DEFAULTS.rect.w / 2);
check('moveNode：吸附移动', moveNode(sk, a.id, 13, 17) && a.x === 110 && a.y === 100);
const bb = bounds(sk);
check('bounds：包围盒', bb.x === 110 && bb.w === 320 + DEFAULTS.ellipse.w - 110);
check('removeNode：级联删边', removeNode(sk, a.id) && sk.edges.length === 0);
check('removeEdge：按 id 删除', removeEdge(sk, e1.id) === false);   // 已随节点级联删除

/* ---- 2. 序列化 ---- */
addNode(sk, 'note', 50, 50, '便签');
const round = parseSketch(JSON.stringify(sk));
check('parseSketch：往返', round.nodes.length === 2 && round.name === '架构');
let m1 = '';
try { parseSketch('{坏'); } catch (e) { m1 = e.message; }
check('parseSketch：坏 JSON 中文报错', m1.includes('JSON'));
let m2 = '';
try { parseSketch('{"nodes":"x"}'); } catch (e) { m2 = e.message; }
check('parseSketch：非白板报错', m2.includes('白板'));
const cleaned = parseSketch(JSON.stringify({
  nodes: [
    { type: 'rect', x: 0, y: 0 },
    { type: 'hex', x: 1, y: 1 },            // 非法类型 → 丢
    { type: 'text', x: 'a', y: 2 },          // 非数字坐标 → 丢
    { type: 'ellipse', x: 10, y: 10, id: 'dup' },
    { type: 'ellipse', x: 10, y: 10, id: 'dup' },  // 重复 id → 重发
  ],
  edges: [{ from: 'dup', to: 'dup' }, { from: 'dup', to: 'ghost' }],
}));
check('parseSketch：脏节点清洗', cleaned.nodes.length === 3);
check('parseSketch：脏边过滤+补id', cleaned.edges.length === 0 && cleaned.nodes.every(n => n.id));

/* ---- 3. 契约与路由（静态） ---- */
const fs = await import('node:fs');
const appSrc = fs.readFileSync(new URL('../src/apps/sketch/app.js', import.meta.url), 'utf8');
check('sketch 契约：单例 + sketch/open 频道', appSrc.includes('singleton: true') && appSrc.includes("ipc.on('sketch/open'"));
check('sketch 支持五类节点', NODE_TYPES.length === 5 && NODE_TYPES.includes('diamond'));
const reg = fs.readFileSync(new URL('../src/apps/catalog.js', import.meta.url), 'utf8');
check('catalog.js 已注册 sketch', reg.includes("id: 'sketch'"));
const fo = fs.readFileSync(new URL('../src/system/services/fileops.js', import.meta.url), 'utf8');
check('fileops 路由 .sketch.json', fo.includes('sketch\\.json') && fo.includes("'sketch'"));

console.log(fail === 0 ? '\nSKETCH 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
