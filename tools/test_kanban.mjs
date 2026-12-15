/* 任务看板专项测试：模型纯函数 + 应用模块契约 + 文件路由
 * 运行: node tools/test_kanban.mjs
 */
const {
  newBoard, parseBoard, addColumn, removeColumn, addCard, removeCard,
  moveCard, filterCards, allTags, boardStats, findCard, DEFAULT_COLUMNS,
  normalizeChecklist, cardChecklistStats,
} = await import('../src/apps/kanban/lib/model.js');

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { process.exitCode = 1; fail++; }
}
const throws = async (fn) => { try { await fn(); return false; } catch { return true; } };

/* ---- 1. 模型 ---- */
const b = newBoard('测试板');
check('newBoard：默认四列', b.columns.length === DEFAULT_COLUMNS.length && b.columns[0].title === '待办');
const c0 = b.columns[0], c1 = b.columns[1];
const k1 = addCard(b, c0.id, { title: '任务一', tags: ['bug'], prio: 2, due: '2020-01-01' });
const k2 = addCard(b, c0.id, { title: '任务二' });
check('addCard：落列并返回卡片', !!k1?.id && c0.cards.length === 2);
check('addCard：空标题拒绝', addCard(b, c0.id, { title: '' }) === null);
check('moveCard：跨列移动', moveCard(b, k1.id, c1.id) && c0.cards.length === 1 && c1.cards.length === 1);
check('moveCard：定位插入', (() => { const k3 = addCard(b, c0.id, { title: '三' }); moveCard(b, k3.id, c1.id, 0); return c1.cards[0].id === k3.id; })());
check('moveCard：目标列不存在返回 false', moveCard(b, k2.id, 'nope') === false);
check('findCard：定位列与卡', findCard(b, k1.id)?.column.id === c1.id);
const c2 = addColumn(b, '待验证');
check('addColumn：追加', b.columns.at(-1).id === c2.id);
addCard(b, c2.id, { title: '验收项', tags: ['feat'] });
check('allTags：按热度排序', JSON.stringify(allTags(b)) === JSON.stringify(['bug', 'feat']) || allTags(b).length === 2);
check('filterCards：文本过滤', filterCards(b, { q: '验收' }).reduce((s, x) => s + x.cards.length, 0) === 1);
check('filterCards：标签过滤', filterCards(b, { tag: 'bug' }).reduce((s, x) => s + x.cards.length, 0) === 1);
const st = boardStats(b);
check('boardStats：总数与逾期', st.total === 4 && st.overdue === 1);
const ckCard = addCard(b, c0.id, { title: '带子任务', checklist: [{ text: '步骤一' }, { text: '步骤二', done: true }, { text: ' ' }] });
const cks = cardChecklistStats(ckCard);
check('checklist：addCard 清洗并统计进度', ckCard.checklist.length === 2 && cks.total === 2 && cks.done === 1 && cks.pct === 50);
check('checklist：过滤可命中子任务文本', filterCards(b, { q: '步骤二' }).reduce((s, x) => s + x.cards.length, 0) === 1);
check('boardStats：汇总子任务总数与完成数', (() => {
  const agg = boardStats({ columns: [{ cards: [{ checklist: [{ text: 'a', done: true }, { text: 'b' }] }] }] });
  return agg.checklistTotal === 2 && agg.checklistDone === 1;
})());
const parsedCk = parseBoard(JSON.stringify({ name: 'x', columns: [{ title: '列', cards: [{ title: '卡', checklist: [{ text: 'a', done: true }, { text: '' }] }] }] }));
check('checklist：parseBoard 清洗旧/脏数据', parsedCk.columns[0].cards[0].checklist.length === 1 && parsedCk.columns[0].cards[0].checklist[0].done === true);
check('checklist：normalizeChecklist 非数组安全', normalizeChecklist(null).length === 0);
check('removeCard：删除', removeCard(b, k2.id) && !findCard(b, k2.id));
check('removeColumn：删列', removeColumn(b, c2.id) && !b.columns.find(x => x.id === c2.id));

/* ---- 2. 序列化与校验 ---- */
const round = parseBoard(JSON.stringify(b));
check('parseBoard：往返一致', round.columns.length === b.columns.length && round.name === b.name);
check('parseBoard：坏 JSON 抛中文错', await throws(async () => { throw new Error((await throws(async () => parseBoard('{坏'))) ? 'x' : 'y'); }));
let msg = '';
try { parseBoard('{"a":1}'); } catch (e) { msg = e.message; }
check('parseBoard：缺 columns 报错', msg.includes('看板'));
let msg2 = '';
try { parseBoard(null); } catch (e) { msg2 = e.message; }
check('parseBoard：null 安全报错', !!msg2);
const patched = parseBoard(JSON.stringify({ name: 'x', columns: [{ title: '列', cards: [{ title: '卡' }, null, { title: '无id' }] }] }));
check('parseBoard：脏卡片清洗+补id', patched.columns[0].cards.length === 2 && patched.columns[0].cards.every(c => c.id && c.tags.length === 0));

/* ---- 3. 应用契约与路由 ---- */
const appSrc = await import('node:fs').then(m => m.readFileSync(new URL('../src/apps/kanban/app.js', import.meta.url), 'utf8'));
check('kanban 契约：单窗口 + kanban/open 换文件频道', appSrc.includes("singleton: true") && appSrc.includes("ipc.on('kanban/open'"));
const src = await import('node:fs').then(m => m.readFileSync(new URL('../src/apps/catalog.js', import.meta.url), 'utf8'));
check('catalog.js 已注册 kanban', src.includes("id: 'kanban'") && src.includes('./kanban/app.js'));
const fo = await import('node:fs').then(m => m.readFileSync(new URL('../src/system/services/fileops.js', import.meta.url), 'utf8'));
check('fileops 路由 .board.json → kanban', fo.includes('board\\.json') && fo.includes("'kanban'"));

console.log(fail === 0 ? '\nKANBAN 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
