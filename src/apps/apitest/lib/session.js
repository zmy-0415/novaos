/* 接口调试台：会话状态（集合数据 / 当前请求 / 环境 / 历史 / UI 标记），DOM 无关。
 * 负责旧文件兼容、历史增删、落盘载荷，以及打开请求时的状态复位。
 */
import { HISTORY_MAX, clone, createModel } from './model.js';
import { maskUrl } from './exporters.js';

export function createSession({ uid } = {}) {
  const model = createModel({ uid });
  const s = {
    data: model.seedData(),
    cur: null,               // 当前编辑的请求（集合内引用或临时对象）
    curEnvId: null,          // 当前环境 id（由 settings 恢复）
    history: [],
    ui: {
      reqTab: 'params', respTab: 'body', redact: true,
      missing: [], sendNote: '', error: null,
      openColls: new Set(), jtExpanded: new Set(),
    },
    ...model,
  };
  s.cur = s.data.collections[0].requests[0];

  s.curEnv = () => s.data.envs.find(e => e.id === s.curEnvId) || null;
  s.envVars = () => s.curEnv()?.vars || [];
  s.findReq = (id) => {
    for (const c of s.data.collections) { const r = c.requests.find(x => x.id === id); if (r) return { coll: c, req: r }; }
    return null;
  };

  /** 打开（或临时新建）请求：清掉上一次发送留下的缺失变量与提示 */
  s.select = (id) => {
    const found = id ? s.findReq(id) : null;
    s.cur = found ? found.req : s.newRequest('临时请求（不属于任何集合）');
    s.ui.missing = [];
    s.ui.sendNote = '';
    return s.cur;
  };

  /** 读取集合文件文本：兼容旧格式、恢复历史、当前环境失效时回退首个环境 */
  s.loadFromText = (raw) => {
    const parsed = JSON.parse(raw);
    s.data = s.normalizeData(parsed);
    if (Array.isArray(parsed?.history)) s.history = parsed.history.filter(h => h && h.url).slice(0, HISTORY_MAX);
    if (!s.data.envs.some(e => e.id === s.curEnvId)) s.curEnvId = s.data.envs[0]?.id ?? null;
    s.cur = s.data.collections[0]?.requests[0] || s.newRequest();
    if (s.data.collections[0]) s.ui.openColls.add(s.data.collections[0].id);
    return s;
  };

  /** 记一条历史（保留最近 HISTORY_MAX 条；URL 里的敏感 query 打码后展示） */
  s.pushHistory = ({ at = Date.now(), built, status, ms }) => {
    const entry = {
      at, method: built.method, url: built.url,
      shown: maskUrl(built.url), status, ms,
      reqId: s.cur && s.findReq(s.cur.id) ? s.cur.id : null,
      snapshot: clone(s.cur),
    };
    s.history.unshift(entry);
    if (s.history.length > HISTORY_MAX) s.history.length = HISTORY_MAX;
    return entry;
  };

  s.clearHistory = () => { s.history = []; };

  /** 落盘载荷：集合 + 环境 + 最近历史 */
  s.savePayload = () => ({ ...s.data, history: s.history.slice(0, HISTORY_MAX) });

  return s;
}
