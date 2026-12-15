/* 看板纯模型（node 可测）：board = { version, name, columns:[{id,title,cards:[card]}] }
 * card = { id, title, note, tags:[], prio:0|1|2, due:'YYYY-MM-DD', checklist:[], created }
 */
let seq = 0;
export function uid(p = 'k') {
  return `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export const DEFAULT_COLUMNS = ['待办', '进行中', '待验收', '已完成'];

/** 子任务清洗：过滤空文本，补 id 与 done */
export function normalizeChecklist(items) {
  if (!Array.isArray(items)) return [];
  return items.filter(x => x && typeof x === 'object' && String(x.text ?? '').trim())
    .map(x => ({ id: x.id || uid('i'), text: String(x.text).trim(), done: !!x.done }));
}

export function cardChecklistStats(card) {
  const list = Array.isArray(card?.checklist) ? card.checklist : [];
  const total = list.length, done = list.filter(x => x && x.done).length;
  return { total, done, pct: total ? Math.round(done * 100 / total) : 0 };
}

export function newBoard(name = '未命名看板') {
  return {
    version: 1,
    name,
    createdAt: Date.now(),
    columns: DEFAULT_COLUMNS.map(title => ({ id: uid('c'), title, cards: [] })),
  };
}

/** 解析并校验看板文件；非法结构抛中文错误（供打开时兜底） */
export function parseBoard(text) {
  let o;
  try { o = JSON.parse(text); } catch { throw new Error('不是合法的 JSON'); }
  if (!o || typeof o !== 'object' || !Array.isArray(o.columns)) throw new Error('缺少 columns 数组，不是看板文件');
  for (const c of o.columns) {
    if (!c || typeof c.title !== 'string') throw new Error('列缺少 title');
    if (!Array.isArray(c.cards)) c.cards = [];
    c.id = c.id || uid('c');
    c.cards = c.cards.filter(x => x && typeof x.title === 'string').map(x => ({
      id: x.id || uid('k'), title: x.title, note: x.note || '', tags: Array.isArray(x.tags) ? x.tags : [],
      prio: [0, 1, 2].includes(x.prio) ? x.prio : 0, due: x.due || '',
      checklist: normalizeChecklist(x.checklist), created: x.created || Date.now(),
    }));
  }
  o.version = o.version || 1;
  o.name = o.name || '未命名看板';
  return o;
}

export function findColumn(board, id) { return board.columns.find(c => c.id === id) || null; }
export function findCard(board, id) {
  for (const c of board.columns) { const k = c.cards.find(x => x.id === id); if (k) return { card: k, column: c }; }
  return null;
}

export function addColumn(board, title) {
  const col = { id: uid('c'), title: title || '新列', cards: [] };
  board.columns.push(col);
  return col;
}
export function removeColumn(board, id) {
  const i = board.columns.findIndex(c => c.id === id);
  if (i >= 0) board.columns.splice(i, 1);
  return i >= 0;
}
export function addCard(board, colId, { title, note = '', tags = [], prio = 0, due = '', checklist = [] }) {
  const col = findColumn(board, colId);
  if (!col || !title) return null;
  const card = { id: uid('k'), title, note, tags, prio, due, checklist: normalizeChecklist(checklist), created: Date.now() };
  col.cards.push(card);
  return card;
}
export function removeCard(board, cardId) {
  for (const c of board.columns) {
    const i = c.cards.findIndex(x => x.id === cardId);
    if (i >= 0) { c.cards.splice(i, 1); return true; }
  }
  return false;
}

/** 跨列/列内移动：toIndex 省略则追加到尾部 */
export function moveCard(board, cardId, toColId, toIndex = -1) {
  const found = findCard(board, cardId);
  const to = findColumn(board, toColId);
  if (!found || !to) return false;
  found.column.cards.splice(found.column.cards.indexOf(found.card), 1);
  const at = toIndex < 0 || toIndex > to.cards.length ? to.cards.length : toIndex;
  to.cards.splice(at, 0, found.card);
  return true;
}

/** 文本 + 标签过滤；q 匹配标题/备注，tag 精确匹配标签 */
export function filterCards(board, { q = '', tag = '' } = {}) {
  const qq = String(q).toLowerCase().trim();
  const out = [];
  for (const c of board.columns) {
    const cards = c.cards.filter(k =>
      (!qq || k.title.toLowerCase().includes(qq) || (k.note || '').toLowerCase().includes(qq) ||
        (k.checklist || []).some(x => x.text.toLowerCase().includes(qq))) &&
      (!tag || (k.tags || []).includes(tag)));
    out.push({ column: c, cards });
  }
  return out;
}

/** 全部标签（按出现次数降序） */
export function allTags(board) {
  const m = new Map();
  for (const c of board.columns) for (const k of c.cards) for (const t of k.tags || []) m.set(t, (m.get(t) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
}

export function boardStats(board) {
  const total = board.columns.reduce((s, c) => s + c.cards.length, 0);
  let checklistDone = 0, checklistTotal = 0;
  for (const c of board.columns) for (const k of c.cards) {
    const s = cardChecklistStats(k);
    checklistDone += s.done;
    checklistTotal += s.total;
  }
  const overdue = (() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let n = 0;
    for (const c of board.columns) for (const k of c.cards) {
      if (k.due && new Date(k.due + 'T23:59:59') < today) n++;
    }
    return n;
  })();
  return { total, overdue, columns: board.columns.length, checklistDone, checklistTotal };
}
