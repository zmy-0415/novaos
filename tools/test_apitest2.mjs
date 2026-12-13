/* 接口调试台拆分后的纯逻辑自测：model / session / assert / runner
 * 这些模块不依赖 DOM / SDK，可直接在 Node 里跑；runner 用假 fetch / 假宿主适配器。
 */
import { createModel, METHODS, DEFAULT_TIMEOUT, MAX_BODY, HISTORY_MAX, stamp, hhmmss, clone } from '../src/apps/apitest/lib/model.js';
import { createSession } from '../src/apps/apitest/lib/session.js';
import { preflight, resolveRequest, resolvedForSend } from '../src/apps/apitest/lib/assert.js';
import { createRunner, fetchView, curlView, abortedView, failureOf } from '../src/apps/apitest/lib/runner.js';

let fail = 0;
function check(name, cond) { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`); if (!cond) { process.exitCode = 1; fail++; } }
const eq = (name, got, want) => check(name + `（期望 ${JSON.stringify(want)}，实得 ${JSON.stringify(got)}）`, JSON.stringify(got) === JSON.stringify(want));
const seq = (n = 0) => { const f = (p) => `${p}${++n}`; return f; };

/* ---------------- lib/model.js ---------------- */
const model = createModel({ uid: seq() });
{
  const r = model.newRequest();
  eq('model 请求默认字段', [r.method, r.url, r.body.mode, r.auth.type, r.opts.timeoutMs, r.opts.follow],
    ['GET', '', 'none', 'none', DEFAULT_TIMEOUT, true]);
  eq('model 请求默认空键值行', [r.params.length, r.headers.length], [1, 1]);
  eq('model 请求名可定制', [model.newRequest('X').name, model.newRequest().name], ['X', '新的请求']);
  eq('model 方法表', METHODS, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
}
{
  const seed = model.seedData();
  eq('model 种子集合/环境数', [seed.collections.length, seed.envs.length], [1, 2]);
  eq('model 种子请求', [seed.collections[0].requests[0].name, seed.collections[0].requests[0].url],
    ['GET 我的信息', 'https://httpbin.org/get']);
  eq('model 种子环境变量', seed.envs[1].vars, [{ k: 'baseUrl', v: 'https://httpbin.org', on: true }]);
}
{
  const norm = model.normalizeData({
    collections: [{ name: 'c', requests: [{ name: 'r', url: 'http://a' }] }],
    envs: [{ name: 'e', vars: 'x' }],
  });
  eq('model 兼容旧文件补字段', [norm.collections[0].requests[0].method, norm.collections[0].requests[0].body.mode, norm.envs[0].vars],
    ['GET', 'none', []]);
  eq('model 空数据回种子', model.normalizeData({}).collections.length, 1);
  eq('model 缺省集合名', model.normalizeData({ collections: [{}] }).collections[0].name, '未命名集合');
  eq('model 空请求数组保留集合', model.normalizeData({ collections: [{ id: 'c1', name: 'x' }] }).collections[0].requests, []);
}
{
  eq('model stamp 格式', stamp(new Date(2026, 0, 2, 3, 4, 5)), '20260102-030405');
  eq('model hhmmss 格式', hhmmss(new Date(2026, 0, 2, 3, 4, 5).getTime()), '03:04:05');
  const src = { a: { b: [1, 2] } };
  const cp = clone(src);
  cp.a.b.push(3);
  eq('model clone 深拷贝', src.a.b.length, 2);
}

/* ---------------- lib/session.js ---------------- */
{
  const s = createSession({ uid: seq() });
  eq('session 初始当前请求', s.cur.url, 'https://httpbin.org/get');
  eq('session 初始无环境', s.curEnv(), null);
  s.curEnvId = s.data.envs[1].id;
  eq('session curEnv 命中', s.curEnv().name, '线上');
  eq('session envVars', s.envVars(), [{ k: 'baseUrl', v: 'https://httpbin.org', on: true }]);
  const found = s.findReq(s.cur.id);
  check('session findReq 命中集合与请求', !!found && found.req === s.cur && found.coll === s.data.collections[0]);
  eq('session findReq 未知 id', s.findReq('nope'), null);

  s.ui.missing = ['x']; s.ui.sendNote = 'n';
  s.select(null);
  eq('session select(null) 建临时请求', s.cur.name, '临时请求（不属于任何集合）');
  eq('session select 复位缺失/提示', [s.ui.missing.length, s.ui.sendNote], [0, '']);
  s.select(s.data.collections[0].requests[0].id);
  eq('session select 回到集合请求', s.cur.url, 'https://httpbin.org/get');
}
{
  const t = createSession({ uid: seq() });
  t.loadFromText(JSON.stringify({
    collections: [{ name: 'A', requests: [{ name: 'R', url: 'http://x' }] }],
    envs: [{ name: 'E', vars: [{ k: 'baseUrl', v: 'http://e', on: true }] }],
    history: [{ url: 'http://h1' }, { noUrl: 1 }, null],
  }));
  eq('session 读取后集合名', t.data.collections[0].name, 'A');
  eq('session 读取后当前请求', t.cur.url, 'http://x');
  eq('session 恢复历史（过滤无 url）', t.history.map(h => h.url), ['http://h1']);
  eq('session 环境失效回退首个', t.curEnvId, t.data.envs[0].id);
  eq('session 展开首个集合', [...t.ui.openColls], [t.data.collections[0].id]);

  t.loadFromText(JSON.stringify({ collections: [], envs: [{ id: 'keep', name: 'K', vars: [] }] }));
  eq('session 空集合时当前请求为新建', t.cur.name, '新的请求');
  eq('session 已有环境保留', t.curEnvId, 'keep');
}
{
  const h = createSession({ uid: seq() });
  const built = { method: 'GET', url: 'https://a.com/x?token=abc&p=1', headers: [], body: null };
  const entry = h.pushHistory({ built, status: 200, ms: 12 });
  eq('session 历史敏感 query 打码', entry.shown, 'https://a.com/x?token=***&p=1');
  eq('session 历史 reqId 指向集合请求', entry.reqId, h.cur.id);
  eq('session 历史字段', [entry.method, entry.url, entry.status, entry.ms], ['GET', 'https://a.com/x?token=abc&p=1', 200, 12]);
  const snap = entry.snapshot; snap.url = 'changed';
  check('session 历史快照为深拷贝', h.cur.url !== 'changed');

  h.select(null);
  eq('session 临时请求 reqId 为空', h.pushHistory({ built: { method: 'POST', url: 'https://b.com', headers: [], body: null }, status: 0, ms: -1 }).reqId, null);

  for (let i = 0; i < HISTORY_MAX + 10; i++) h.pushHistory({ at: i, built, status: 200, ms: i });
  eq('session 历史上限', h.history.length, HISTORY_MAX);
  eq('session 最新历史在最前', h.history[0].ms, HISTORY_MAX + 9);

  const payload = h.savePayload();
  eq('session 落盘载荷保留历史', payload.history.length, HISTORY_MAX);
  check('session 落盘载荷保留集合', Array.isArray(payload.collections) && payload.collections.length === 1);

  h.clearHistory();
  eq('session 清空历史', h.history.length, 0);
}

/* ---------------- lib/assert.js ---------------- */
const req = {
  method: 'post', url: '{{baseUrl}}/login',
  params: [{ k: 'q', v: '{{v}}', on: true }],
  headers: [{ k: 'X-A', v: '1', on: true }],
  body: { mode: 'json', text: '{"u":"{{v}}"}' },
  auth: { type: 'bearer', value: '{{tok}}' },
};
const vars = [
  { k: 'baseUrl', v: 'https://a.com', on: true },
  { k: 'v', v: '1', on: true },
  { k: 'tok', v: 'TK', on: true },
];
{
  const rf = resolvedForSend(req, vars);
  eq('assert 替换 url', rf.value.url, 'https://a.com/login');
  eq('assert 替换 body', rf.value.body.text, '{"u":"1"}');
  eq('assert 替换 auth', rf.value.auth.value, 'TK');
  eq('assert 无缺失', rf.missing, []);

  const built = resolveRequest(req, vars);
  eq('assert 方法大写', built.method, 'POST');
  eq('assert URL 拼 params', built.url, 'https://a.com/login?q=1');
  check('assert 注入 Authorization', built.headers.some(([k, v]) => k === 'Authorization' && v === 'Bearer TK'));
  eq('assert 缺变量不组装', resolveRequest(req, [{ k: 'v', v: '1' }]).missing, ['baseUrl', 'tok']);
  eq('assert 相对地址错误', /协议头/.test(resolveRequest({ ...req, url: 'a/b' }, vars).error), true);
}
{
  eq('assert preflight 空 URL', preflight({ ...req, url: '  ' }, vars).code, 'no-url');
  const pf = preflight(req, vars);
  eq('assert preflight ok', [pf.code, pf.built.url, pf.note, pf.error], ['ok', 'https://a.com/login?q=1', '', null]);
  const miss = preflight(req, [{ k: 'v', v: '1' }]);
  eq('assert preflight 缺变量', [miss.code, miss.missing], ['missing-vars', ['baseUrl', 'tok']]);
  const bad = preflight({ ...req, url: 'a/b' }, vars);
  eq('assert preflight 非法请求', [bad.code, /协议头/.test(bad.error)], ['invalid', true]);
  const form = preflight({ ...req, url: 'https://a.com/f', body: { mode: 'form', text: 'x' } }, vars);
  eq('assert preflight 透传 body 说明', /boundary/.test(form.note), true);
}

/* ---------------- lib/runner.js：视图模型 ---------------- */
{
  const bytes = new TextEncoder().encode('{"a":1}');
  const view = fetchView({
    status: 200, statusText: 'OK', headers: [['content-type', 'application/json']],
    text: '{"a":1}', bytes, dataUrl: 'data:x', ct: 'application/json', ms: 5, fullSize: 7, note: '', request: { method: 'GET' },
  });
  eq('runner fetchView 基本字段', [view.via, view.aborted, view.status, view.kind, view.ms, view.size, view.fullSize],
    ['fetch', false, 200, 'json', 5, 7, 7]);
  eq('runner fetchView dataUrl/bodyText', [view.dataUrl, view.bodyText], ['data:x', '{"a":1}']);
  eq('runner fetchView 无 bytes 按文本估长', fetchView({ status: 200, headers: [], text: 'abc', bytes: null, ct: 'text/plain' }).size, 3);

  const ab = abortedView({ timedOut: true, ms: 9, request: { method: 'GET' } });
  eq('runner abortedView', [ab.aborted, ab.timeout, ab.status, ab.ms], [true, true, 0, 9]);

  const cv = curlView({
    parsed: { status: 200, statusText: 'OK', headers: [['Content-Type', 'text/plain']], headerMap: {}, body: 'hello' },
    ct: 'text/plain', ms: 3, request: {}, toDataUrl: (b, m) => `data:${m};${b.length}`,
  });
  eq('runner curlView 字段', [cv.via, cv.kind, cv.bodyText, cv.size, cv.truncated, cv.statusText],
    ['curl', 'text', 'hello', 5, false, 'OK']);
  eq('runner curlView dataUrl 走注入实现', cv.dataUrl, 'data:text/plain;5');

  const f1 = failureOf(new TypeError('Failed to fetch'), { hostOk: true });
  eq('runner 失败分类 网络/CORS', [f1.error.curl, /未收到任何响应/.test(f1.error.title)], [true, true]);
  const f2 = failureOf(new Error('boom'), { hostOk: true });
  eq('runner 失败分类 其它', [f2.error.title, f2.error.detail, 'curl' in f2.error], ['请求出错', 'boom', false]);
}

/* ---------------- lib/runner.js：执行引擎 ---------------- */
function fakeResp({ status = 200, statusText = 'OK', ct = 'application/json', text = '{}', buf = null } = {}) {
  return {
    status, statusText,
    headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? ct : null), entries: () => [['content-type', ct]] },
    text: async () => text,
    arrayBuffer: async () => (buf || new TextEncoder().encode(text)).buffer,
  };
}
const okRunner = (over = {}) => createRunner({
  netFetch: async () => fakeResp({}),
  adapter: () => null,
  toDataUrl: (b, m) => `data:${m};${b.length}`,
  hasHost: () => true,
  ...over,
});

{
  let seen = null;
  const r = okRunner({ netFetch: async (url, init) => { seen = { url, init }; return fakeResp({ status: 201, statusText: 'Created', text: '{"ok":true}' }); } });
  const out = await r.send({ method: 'POST', url: 'https://a.com/x', headers: [['X-A', '1']], body: '{"k":1}', note: 'n' }, 5000);
  eq('runner 发送成功字段', [out.lastResp.status, out.lastResp.kind, out.lastResp.bodyText, out.lastResp.note],
    [201, 'json', '{"ok":true}', 'n']);
  eq('runner 发送后 running 复位', [r.running, r.error, r.lastResp === out.lastResp], [false, null, true]);
  eq('runner 发送参数透传', [seen.url, seen.init.method, seen.init.body, seen.init.redirect],
    ['https://a.com/x', 'POST', '{"k":1}', 'follow']);
  eq('runner dataUrl 用注入实现', out.lastResp.dataUrl, 'data:application/json;11');
  eq('runner 返回耗时非负', out.ms >= 0, true);
}
{
  let seen;
  const r = okRunner({ netFetch: async (u, init) => { seen = init; return fakeResp({}); } });
  await r.send({ method: 'GET', url: 'https://a.com', headers: [], body: 'x' }, 1000);
  eq('runner GET 不带 body', seen.body, undefined);
  eq('runner 空 headers 传 undefined', seen.headers, undefined);
}
{
  const bytes = new Uint8Array([1, 2, 3]);
  const r = okRunner({
    netFetch: async () => ({ status: 200, statusText: 'OK', headers: { get: () => 'image/png', entries: () => [['content-type', 'image/png']] }, text: async () => '', arrayBuffer: async () => bytes.buffer }),
  });
  const out = await r.send({ method: 'GET', url: 'https://a.com', headers: [], body: null }, 1000);
  eq('runner 图片响应', [out.lastResp.kind, out.lastResp.bodyText, out.lastResp.size, out.lastResp.dataUrl],
    ['image', null, 3, 'data:image/png;3']);
}
{
  const bigText = 'a'.repeat(MAX_BODY + 20);
  const r = okRunner({ netFetch: async () => fakeResp({ ct: 'text/plain', text: bigText }) });
  const out = await r.send({ method: 'GET', url: 'https://a.com', headers: [], body: null }, 1000);
  eq('runner 文本超限截断', [out.lastResp.truncated, out.lastResp.bodyText.length, out.lastResp.fullSize],
    [true, MAX_BODY, MAX_BODY + 20]);
}
{
  const r = okRunner({ netFetch: async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; } });
  const out = await r.send({ method: 'GET', url: 'https://a.com', headers: [], body: null }, 1000);
  eq('runner 主动中止视图', [out.lastResp.aborted, out.lastResp.status, out.error], [true, 0, null]);
}
{
  const r = okRunner({
    netFetch: (u, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); })),
  });
  const out = await r.send({ method: 'GET', url: 'https://a.com', headers: [], body: null }, 10);
  eq('runner 超时自动中止', [out.lastResp.aborted, out.lastResp.timeout], [true, true]);
}
{
  const r = okRunner({ netFetch: async () => { throw new TypeError('Failed to fetch'); } });
  const out = await r.send({ method: 'GET', url: 'https://a.com', headers: [], body: null }, 1000);
  eq('runner 网络失败清空响应', out.lastResp, null);
  eq('runner 网络失败提示可 curl 兜底', out.error.curl, true);
}
{
  let release;
  const gate = new Promise((res) => { release = res; });
  const r = okRunner({ netFetch: async () => { await gate; return fakeResp({}); } });
  const p1 = r.send({ method: 'GET', url: 'https://a.com', headers: [], body: null }, 1000);
  eq('runner 发送中拒绝重入', await r.send({ method: 'GET', url: 'https://a.com', headers: [], body: null }, 1000), null);
  release();
  eq('runner 重入返回后仍完成', (await p1).lastResp.status, 200);
}
{
  const curlOut = 'HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\n{"ok":1}';
  const r = okRunner({ adapter: () => ({ exec: async () => ({ stdout: curlOut, stderr: '', code: 0 }) }) });
  const out = await r.viaCurl({ method: 'GET', url: 'http://a.com', headers: [], body: null }, { timeoutMs: 5000 });
  eq('runner curl 成功解析', [out.lastResp.via, out.lastResp.status, out.lastResp.kind, out.lastResp.bodyText],
    ['curl', 200, 'json', '{"ok":1}']);
  eq('runner curl 成功无错误', out.error, null);
}
{
  const r = okRunner({ adapter: () => ({ exec: async () => ({ stdout: '', stderr: '', code: 7, timedOut: true }) }) });
  const out = await r.viaCurl({ method: 'GET', url: 'http://a.com', headers: [], body: null }, { timeoutMs: 1000 });
  eq('runner curl 超时错误', [out.error.title, out.lastResp], ['curl 执行超时', null]);
}
{
  const r = okRunner({ adapter: () => ({ exec: async () => ({ stdout: 'curl: (7) Failed to connect', stderr: '', code: 7 }) }) });
  const out = await r.viaCurl({ method: 'GET', url: 'http://a.com', headers: [], body: null }, { timeoutMs: 1000 });
  eq('runner curl 无状态码错误', [out.error.title, out.error.curl], ['curl 未能完成请求', false]);
}
{
  const r = okRunner({ adapter: () => ({ exec: async () => { throw new Error('exec boom'); } }) });
  const out = await r.viaCurl({ method: 'GET', url: 'http://a.com', headers: [], body: null }, { timeoutMs: 1000 });
  eq('runner 宿主异常错误', [out.error.title, out.error.detail], ['宿主桥接调用失败', 'exec boom']);
}

console.log(fail === 0 ? '\nAPITEST2 TESTS PASS' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
