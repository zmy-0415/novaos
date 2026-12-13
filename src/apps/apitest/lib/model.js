/* 接口调试台：数据模型与常量（纯函数，浏览器 / Node 均可 import）
 * 不依赖 DOM / SDK：uid 由调用方注入，便于在 Node 里直接用桩函数单测。
 */

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
export const DEFAULT_TIMEOUT = 15000;
export const MAX_BODY = 1024 * 1024;   // 响应体展示/保留上限 1MB
export const HISTORY_MAX = 50;
export const TEXT_LINE_MAX = 8000;     // 文本视图最多渲染行数

export const now = () => Date.now();
export const clone = (o) => JSON.parse(JSON.stringify(o));

const pad2 = (n) => String(n).padStart(2, '0');

/** 文件名时间戳：20260101-120000 */
export const stamp = (d = new Date()) => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;

/** 时间戳 → HH:MM:SS */
export const hhmmss = (t) => { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; };

/** 数据模型工厂：uid 注入（应用里传 sdk 的 uid；测试里可传自增桩） */
export function createModel({ uid } = {}) {
  let seq = 0;
  const nid = (prefix) => (typeof uid === 'function' ? uid(prefix) : `${prefix}${++seq}`);

  function newRequest(name = '新的请求') {
    return {
      id: nid('q'), name, method: 'GET', url: '',
      params: [{ k: '', v: '', on: true }],
      headers: [{ k: '', v: '', on: true }],
      body: { mode: 'none', text: '' },
      auth: { type: 'none', key: '', value: '', user: '', pass: '', in: 'header' },
      opts: { timeoutMs: DEFAULT_TIMEOUT, follow: true },
    };
  }

  function seedData() {
    return {
      version: 1,
      collections: [{
        id: nid('c'), name: '示例集合',
        requests: [{ ...newRequest('GET 我的信息'), url: 'https://httpbin.org/get', name: 'GET 我的信息' }],
      }],
      envs: [
        { id: nid('e'), name: '本地开发', vars: [{ k: 'baseUrl', v: 'http://localhost:8000', on: true }] },
        { id: nid('e'), name: '线上', vars: [{ k: 'baseUrl', v: 'https://httpbin.org', on: true }] },
      ],
    };
  }

  /** 兼容旧文件：补齐缺省字段，避免 UI 取属性时崩 */
  function normalizeData(d) {
    const out = { version: 1, collections: [], envs: [] };
    for (const c of (Array.isArray(d?.collections) ? d.collections : [])) {
      out.collections.push({
        id: c.id || nid('c'), name: String(c.name || '未命名集合'),
        requests: (Array.isArray(c.requests) ? c.requests : []).map(r => ({ ...newRequest(r?.name), ...r, body: { ...newRequest().body, ...r?.body }, auth: { ...newRequest().auth, ...r?.auth }, opts: { ...newRequest().opts, ...r?.opts } })),
      });
    }
    for (const e of (Array.isArray(d?.envs) ? d.envs : [])) {
      out.envs.push({ id: e.id || nid('e'), name: String(e.name || '环境'), vars: Array.isArray(e.vars) ? e.vars : [] });
    }
    if (!out.collections.length && !out.envs.length) return seedData();
    return out;
  }

  return { newRequest, seedData, normalizeData };
}
