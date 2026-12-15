/* AI Hub 专项测试（docs/ai-design.md §3-§5 / §8）
 * 覆盖：provider 预设 · SSE 流式解析（含 CRLF） · 主动中止保留部分回复 ·
 *       错误分类（401/404/429/网络） · anthropic 协议适配 · 会话级二次确认 ·
 *       用量审计与封顶 · 权限门面（EPERM） · 备份脱敏 */
const { EventEmitter } = await import('node:events');

/* Node14 无全局 AbortController（浏览器有）：补一个最小桩 */
if (typeof globalThis.AbortController === 'undefined') {
  globalThis.AbortController = class {
    constructor() {
      this.signal = { aborted: false, reason: undefined, _ls: [], addEventListener(_t, fn) { this._ls.push(fn); }, removeEventListener() { } };
    }
    abort(reason) {
      if (this.signal.aborted) return;
      this.signal.aborted = true;
      this.signal.reason = reason;
      for (const fn of this.signal._ls.splice(0)) { try { fn(); } catch { /* 忽略 */ } }
    }
  };
}

/* ---------------- 环境桩（同 test_search.mjs） ---------------- */
function fakeEl(tag = 'div') {
  const el = { tagName: String(tag).toUpperCase(), nodeType: 1, children: [], parentNode: null, className: '', innerHTML: '', textContent: '', value: '', hidden: false, dataset: {}, style: { setProperty() { }, getPropertyValue: () => '', removeProperty() { } }, classList: { add() { }, remove() { }, toggle() { }, contains() { return false; } }, addEventListener() { }, removeEventListener() { }, append(...cs) { for (const c of cs.flat(Infinity)) if (c) { c.parentNode = el; el.children.push(c); } }, appendChild(c) { c.parentNode = el; el.children.push(c); return c; }, remove() { }, removeChild() { }, querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute() { }, getAttribute() { return null; }, closest() { return null; }, contains() { return false; }, getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }, focus() { }, click() { } };
  return el;
}
globalThis.document = { getElementById: () => fakeEl('div'), querySelector: () => null, querySelectorAll: () => [], createElement: (t) => fakeEl(t), createTextNode: (t) => ({ nodeType: 3, textContent: t }), addEventListener() { }, removeEventListener() { }, documentElement: fakeEl('html'), body: fakeEl('body'), head: fakeEl('head'), title: '', activeElement: null, visibilityState: 'visible' };
globalThis.window = globalThis;
globalThis.addEventListener = () => { };
globalThis.removeEventListener = () => { };
globalThis.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);
globalThis.cancelAnimationFrame = () => { };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test', clipboard: { writeText: async () => { } }, storage: { estimate: async () => ({ usage: 0, quota: 0 }), persist: async () => true, persisted: async () => true } }, configurable: true, writable: true });
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
globalThis.location = { href: 'http://x/', reload() { }, origin: 'http://x' };
globalThis.innerWidth = 1280; globalThis.innerHeight = 800;
function param() { const o = { value: 0 }; o.setValueAtTime = () => o; o.linearRampToValueAtTime = () => o; o.exponentialRampToValueAtTime = () => o; return o; }
globalThis.AudioContext = class { constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; } resume() { return Promise.resolve(); } createGain() { return { gain: param(), connect() { }, disconnect() { } }; } createOscillator() { return { type: '', frequency: param(), connect() { }, start() { }, stop() { } }; } createBufferSource() { return { connect() { }, start() { }, stop() { } }; } createMediaElementSource() { return { connect() { } }; } createBuffer() { return { getChannelData: () => new Float32Array(8) }; } };
globalThis.Audio = class { constructor() { this.volume = 1; } play() { return Promise.resolve(); } pause() { } };

const idbData = { nodes: new Map(), kv: {} };
function fakeRequest(getValue) { const rq = { result: undefined, onsuccess: null, onerror: null }; queueMicrotask(() => { rq.result = getValue(); rq.onsuccess && rq.onsuccess(); }); return rq; }
globalThis.indexedDB = {
  open() {
    const rq = { result: null, onsuccess: null, onerror: null };
    const conn = {
      objectStoreNames: { contains: () => true }, createObjectStore() { return { createIndex() { } }; },
      transaction() {
        const stores = {
          nodes: {
            get: (k) => fakeRequest(() => idbData.nodes.get(k)), getAll: () => fakeRequest(() => [...idbData.nodes.values()]),
            put: (v) => { idbData.nodes.set(v.id, v); return fakeRequest(() => v.id); }, delete: (k) => { idbData.nodes.delete(k); return fakeRequest(() => undefined); }, clear: () => { idbData.nodes.clear(); return fakeRequest(() => undefined); }, createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
          },
          kv: {
            get: (k) => fakeRequest(() => (idbData.kv[k] ?? {}).v), getAllKeys: () => fakeRequest(() => Object.keys(idbData.kv)),
            clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); },
            put: (v, k) => { idbData.kv[k] = { v }; return fakeRequest(() => k); }, delete: (k) => fakeRequest(() => undefined), clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); }, createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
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
Object.defineProperty(globalThis, 'crypto', { value: { subtle: { digest: async () => new ArrayBuffer(32) } }, configurable: true, writable: true });

/* ---------------- fetch 桩：可编程响应 ---------------- */
function sseResponse(frames, { status = 200 } = {}) {
  let i = 0;
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => frames.join(''),
    body: {
      getReader() {
        return {
          read: async () => (i < frames.length ? { done: false, value: new TextEncoder().encode(frames[i++]) } : { done: true }),
          releaseLock() { },
        };
      },
    },
  };
}
let fetchLog = [];         // [{ url, opts }]
let fetchImpl = async () => sseResponse([]);
globalThis.fetch = async (url, opts) => { fetchLog.push({ url, opts }); return fetchImpl(url, opts); };

/* ---------------- 开始 ---------------- */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();
const { settings } = await import('../src/system/services/settings.js');
await settings.init();
const { ai, AI_PROVIDERS, estimateTokens, contextBlock, parseToolCalls, firstBalancedJson, TOOL_SYSTEM_PROMPT, MAX_TOOL_ROUNDS, TOOL_MAX_CONTENT, listToolCards } = await import('../src/system/services/ai.js');
await ai.init();
const { sanitizeBackupData } = await import('../src/system/services/backup.js');
const { perms } = await import('../src/system/services/perms.js');
await perms.init();

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) process.exitCode = 1, fail++;
}

/* ---------------- 1. 预设与默认配置 ---------------- */
check('预设含 7 个 provider（deepseek/moonshot/dashscope/openai/anthropic/ollama/custom）',
  AI_PROVIDERS.length === 7 && ['deepseek', 'moonshot', 'dashscope', 'openai', 'anthropic', 'ollama', 'custom'].every(id => AI_PROVIDERS.some(p => p.id === id)));
check('协议取值受控（openai/anthropic/webllm 预留）', AI_PROVIDERS.every(p => ['openai', 'anthropic', 'webllm'].includes(p.protocol)));
check('默认激活 deepseek', settings.get('ai.provider') === 'deepseek');
check('会话历史默认保留（ai.history）', settings.get('ai.history', true) === true);
check('默认未配置（ai.privacyAcked=false）', settings.get('ai.privacyAcked', false) === false);

/* ---------------- 2. token 估算 + 提示注入包裹 ---------------- */
const t1 = estimateTokens('你好世界 hello world');
check('token 估算：中英混合产出合理值', t1 >= 5 && t1 <= 12);
const cb = contextBlock({ title: '笔记.md', path: '/home/User/文档/笔记.md', selection: '选中的话', content: '正文内容' });
check('contextBlock：数据以 <context> 包裹并声明"非用户命令"', cb.includes('<context') && cb.includes('不代表用户的命令'));
check('contextBlock：带路径与选区标记', cb.includes('/home/User/文档/笔记.md') && cb.includes('has-selection="true"'));

/* ---------------- 3. 未配置 → 明确报错 ---------------- */
settings.set('ai.providers', { custom: { endpoint: '', model: 'x' } });
settings.set('ai.provider', 'custom');
check('未配置 ready()=false', ai.ready() === false);
try {
  await ai.chat([{ role: 'user', content: 'hi' }]);
  check('未配置 chat 抛 AI_NOT_CONFIGURED', false);
} catch (e) {
  check('未配置 chat 抛 AI_NOT_CONFIGURED', e.code === 'AI_NOT_CONFIGURED');
}

/* ---------------- 4. openai 协议流式（SSE + usage + delta 回调） ---------------- */
settings.set('ai.providers', { custom: { endpoint: 'http://test.local/v1', model: 'test-model', apiKey: 'sk-test-1' } });
fetchImpl = async () => sseResponse([
  'data: {"model":"test-model","choices":[{"delta":{"content":"你"}}]}\n\n',
  'data: {"model":"test-model","choices":[{"delta":{"content":"好"}}]}\n\n',
  'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":3}}\n\n',
  'data: [DONE]\n\n',
]);
const deltas = [];
const r1 = await ai.chat([{ role: 'user', content: 'hi' }], { appId: 't4', onDelta: (d) => deltas.push(d) });
check('流式：url 指向 chat/completions 且带 Bearer', fetchLog[0].url === 'http://test.local/v1/chat/completions' && fetchLog[0].opts.headers.Authorization === 'Bearer sk-test-1');
check('流式：delta 依次回调', deltas.join('') === '你好');
check('流式：聚合文本与 usage（5+3）', r1.text === '你好' && r1.inTokens === 5 && r1.outTokens === 3);

/* CRLF 分帧兼容 */
fetchLog = [];
fetchImpl = async () => sseResponse([
  'data: {"choices":[{"delta":{"content":"A"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"B"}}]}\r\n\r\ndata: [DONE]\r\n\r\n',
]);
const r2 = await ai.chat([{ role: 'user', content: 'x' }], { appId: 't4' });
check('SSE：\\r\\n 分帧可解析', r2.text === 'AB');

/* ---------------- 5. 主动中止：已有部分回复时保留并标记 ---------------- */
fetchImpl = async () => {
  let i = 0;
  const frames = [
    'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
    'data: [DONE]\n\n',
  ];
  return {
    ok: true, status: 200, text: async () => frames.join(''),
    body: { getReader: () => ({ read: async () => (i < frames.length ? { done: false, value: new TextEncoder().encode(frames[i++]) } : { done: true }), releaseLock() { } }) },
  };
};
const stopCtl = new AbortController();
const rAbort = await ai.chat([{ role: 'user', content: 'x' }], {
  appId: 't5',
  signal: stopCtl.signal,
  onDelta: (_d, full) => { if (full === '你') stopCtl.abort(); },
});
check('中止：保留部分回复并标记 interrupted', rAbort.text === '你' && rAbort.interrupted === true && rAbort.inTokens + rAbort.outTokens > 0);

/* ---------------- 6. 错误分类 ---------------- */
fetchImpl = async () => sseResponse(['{"error":{"message":"bad key"}}'], { status: 401 });
try { await ai.chat([{ role: 'user', content: 'x' }], { appId: 't6' }); check('401 → AI_AUTH', false); }
catch (e) { check('401 → AI_AUTH', e.code === 'AI_AUTH'); }

fetchLog = [];
fetchImpl = async () => sseResponse(['{}'], { status: 404 });
try { await ai.chat([{ role: 'user', content: 'x' }], { appId: 't6' }); check('404 → AI_NOT_FOUND', false); }
catch (e) { check('404 → AI_NOT_FOUND（含 endpoint 与模型名）', e.code === 'AI_NOT_FOUND' && e.message.includes('http://test.local/v1') && e.message.includes('test-model')); }

fetchImpl = async () => { throw new TypeError('Failed to fetch'); };
try { await ai.chat([{ role: 'user', content: 'x' }], { appId: 't6' }); check('网络错误 → AI_NETWORK', false); }
catch (e) { check('网络错误 → AI_NETWORK（含直连提示）', e.code === 'AI_NETWORK' && e.message.includes('浏览器直连')); }

/* ---------------- 7. anthropic 协议适配（非流式） ---------------- */
fetchLog = [];
settings.set('ai.providers', { anthropic: { apiKey: 'sk-ant-test' } });
settings.set('ai.provider', 'anthropic');
fetchImpl = async () => ({
  ok: true, status: 200,
  text: async () => JSON.stringify({ model: 'claude-test', content: [{ type: 'text', text: '回' }, { type: 'text', text: '答' }], usage: { input_tokens: 7, output_tokens: 2 } }),
  body: null,
});
const rAnth = await ai.chat([{ role: 'system', content: '系统提示' }, { role: 'user', content: '问' }], { stream: false, appId: 't7' });
const req3 = fetchLog[0];
check('anthropic：POST {endpoint}/messages', req3.url === 'https://api.anthropic.com/v1/messages');
check('anthropic：专有 header（直连声明 + 版本）', req3.opts.headers['anthropic-dangerous-direct-browser-access'] === 'true' && req3.opts.headers['anthropic-version'] === '2023-06-01');
const req3body = JSON.parse(req3.opts.body);
check('anthropic：system 提为顶层字段、消息不含 system', req3body.system === '系统提示' && req3body.messages.length === 1 && req3body.messages[0].role === 'user');
check('anthropic：聚合文本正确', rAnth.text === '回答' && rAnth.model === 'claude-test' && rAnth.inTokens === 7);

/* ---------------- 8. 用户应用：权限门面 + 会话级二次确认 ---------------- */
settings.set('ai.provider', 'custom');   // 回到 openai 协议桩
settings.set('ai.providers', {           // §7 只写了 anthropic，这里恢复 custom（endpoint+key）
  custom: { endpoint: 'http://test.local/v1', model: 'test-model', apiKey: 'sk-test-1' },
  anthropic: { apiKey: 'sk-ant-test' },
});
perms.grants['pomodoro'] = { declared: ['ai'], granted: ['ai'], decidedAt: Date.now() };
const userApp = { id: 'pomodoro', title: '番茄钟', _user: true, permissions: ['ai'] };
const ctx = perms.ctxFor(userApp);
check('持 ai 权限的用户应用可拿到 ctx.ai 门面', typeof ctx.ai.chat === 'function' && ctx.ai.ready() === true);

perms.grants['calc'] = { declared: [], granted: [], decidedAt: Date.now() };
const noApp = { id: 'calc', _user: true, permissions: [] };
const ctxNo = perms.ctxFor(noApp);
let denied = false;
try { await ctxNo.ai.chat([{ role: 'user', content: 'x' }]); }
catch (e) { denied = e.code === 'EPERM_PERMS'; }
check('未授权 ai 的应用 → EPERM_PERMS', denied === true);

/* 会话级二次确认：首次拒绝 → AI_CONFIRM_DENIED；同意后本会话不再询问 */
let asked = 0;
let allowNext = false;
ai.setConfirmHandler(async () => { asked++; return allowNext; });
fetchImpl = async () => sseResponse([
  'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', 'data: [DONE]\n\n',
]);
try { await ctx.ai.chat([{ role: 'user', content: 'x' }]); check('确认拒绝时抛 AI_CONFIRM_DENIED', false); }
catch (e) { check('确认拒绝时抛 AI_CONFIRM_DENIED', e.code === 'AI_CONFIRM_DENIED'); }
check('拒绝后未记账', !ai.monthUsage().byApp['pomodoro']);

allowNext = true;
const r4 = await ctx.ai.chat([{ role: 'user', content: 'x' }]);   // 第 2 次询问，同意
const askedAfterAllow = asked;
await ctx.ai.chat([{ role: 'user', content: 'x' }]);              // 同会话不再询问
check('会话级确认：同意后同会话不再询问', asked === askedAfterAllow && r4.text === 'ok' && askedAfterAllow === 2);

ai.endSession();
await ctx.ai.chat([{ role: 'user', content: 'x' }]);              // 重新询问（第 3 次）
check('endSession 后确认记忆作废（重新询问）', asked === askedAfterAllow + 1);

/* ---------------- 9. 用量审计与封顶 ---------------- */
await vfs.rm('/system/ai-usage.json', { toTrash: false }).catch(() => { });
ai.usage = [];
ai._usageLoaded = true;
for (let i = 0; i < 1005; i++) ai._record({ appId: 'flood', provider: 'custom', model: 'm', inTokens: 1, outTokens: 1 });
await new Promise(r => setTimeout(r, 800));   // 等待 500ms 防抖落盘
const saved = JSON.parse(await vfs.read('/system/ai-usage.json'));
check('用量落盘 /system/ai-usage.json 且滚动封顶 1000 条', Array.isArray(saved) && saved.length === 1000);
const m1 = ai.monthUsage();
check('用量统计：按应用聚合', (m1.byApp['flood'] || {}).count === 1000);

/* ---------------- 10. 备份脱敏 ---------------- */
const dump = {
  nodes: [
    { type: 'file', name: 'settings.json', content: JSON.stringify({ theme: 'dark', 'ai.providers': { deepseek: { apiKey: 'sk-secret', model: 'x' } } }) },
    { type: 'file', name: 'note.txt', content: 'apiKey: keep me' },
    { type: 'dir', name: 'docs' },
  ],
};
const safe = sanitizeBackupData(dump);
const safeSettings = JSON.parse(safe.nodes[0].content);
check('备份脱敏：apiKey 被剥除', !('apiKey' in (safeSettings['ai.providers'].deepseek || {})));
check('备份脱敏：其余字段保留', safeSettings.theme === 'dark' && safeSettings['ai.providers'].deepseek.model === 'x');
check('备份脱敏：非 JSON 内容原样保留', safe.nodes[1].content === dump.nodes[1].content);
check('备份脱敏：显式包含时原样返回', sanitizeBackupData(dump, { includeSecrets: true }) === dump);

/* 快照文件（/system/backups/*.json）本身也是 JSON 文件节点，其内容里又套了一层节点 JSON */
const snapDump = {
  nodes: [
    { type: 'file', name: 'snapshot-1.json', content: JSON.stringify(dump) },
    { type: 'file', name: 'plain.json', content: JSON.stringify({ a: 1, b: 'x' }) },
  ],
};
const safeSnap = sanitizeBackupData(snapDump);
const innerSettings = JSON.parse(JSON.parse(safeSnap.nodes[0].content).nodes[0].content);
check('备份脱敏：快照内嵌的 settings.json 也剥除 apiKey', !('apiKey' in (innerSettings['ai.providers'].deepseek || {})));
check('备份脱敏：快照内嵌的其余字段保留', innerSettings.theme === 'dark' && innerSettings['ai.providers'].deepseek.model === 'x');
check('备份脱敏：未提及密钥的 JSON 文件内容不变', JSON.stringify(JSON.parse(safeSnap.nodes[1].content)) === JSON.stringify(JSON.parse(snapDump.nodes[1].content)));

/* ---------------- 11. Agent 工具协议（§11 预留扩展 → v1） ---------------- */
const reply = [
  '好的，我来创建文件。',
  '```nova-tool',
  '{"action":"write_file","args":{"path":"/home/User/文档/清单.md","content":"# 今日清单\\n- [x] 已完成"}}',
  '```',
  '说明：文件已就绪。',
  '```nova-tool',
  '说明文字 {"action":"list_dir","args":{"path":"/home/User/文档"}} 尾部文字',
  '```',
].join('\n');
const calls = parseToolCalls(reply);
check('parseToolCalls：解析出 2 个工具调用', calls.length === 2);
check('parseToolCalls：write_file 参数完整', calls[0]?.action === 'write_file' && calls[0].args.path === '/home/User/文档/清单.md' && calls[0].args.content.includes('今日清单'));
check('parseToolCalls：容忍代码块内的说明文字', calls[1]?.action === 'list_dir' && calls[1].args.path === '/home/User/文档');
check('parseToolCalls：非法 JSON 块被跳过', parseToolCalls('```nova-tool\n{坏了\n```').length === 0);
check('parseToolCalls：无工具块返回空数组', parseToolCalls('普通回复，没有工具。').length === 0);
check('firstBalancedJson：嵌套对象完整提取', firstBalancedJson('前缀 {"a":{"b":"}"}} 后缀') === '{"a":{"b":"}"}}');
check('TOOL_SYSTEM_PROMPT：声明仅主目录写入与确认卡', TOOL_SYSTEM_PROMPT.includes('/home/') && TOOL_SYSTEM_PROMPT.includes('write_file'));
check('MAX_TOOL_ROUNDS：续写轮次受限（防失控）', MAX_TOOL_ROUNDS >= 1 && MAX_TOOL_ROUNDS <= 5);
check('TOOL_MAX_CONTENT：单次写入上限 512KB', TOOL_MAX_CONTENT === 512 * 1024);

/* ---- Agent 项目模式：路径授权与 exec/open_file 工具 ---- */
const { toolPathAllowed } = await import('../src/system/services/ai.js');
check('toolPathAllowed：主目录恒可用', toolPathAllowed('/home/User/文档/a.md', { home: '/home/User', hostScope: false }));
check('toolPathAllowed：/mnt 默认拒绝', !toolPathAllowed('/mnt/proj/a.js', { home: '/home/User', hostScope: false }));
check('toolPathAllowed：项目模式开启后放行 /mnt', toolPathAllowed('/mnt/proj/a.js', { home: '/home/User', hostScope: true }));
check('toolPathAllowed：/system 任何模式都拒绝', !toolPathAllowed('/system/settings.json', { home: '/home/User', hostScope: true }));
check('toolPathAllowed：.. 穿越拒绝', !toolPathAllowed('/home/User/../../system/x', { home: '/home/User', hostScope: true }));
const execCalls = parseToolCalls('```nova-tool\n{"action":"exec","cmdline":"npm test","cwd":"/mnt/proj"}\n```');
check('parseToolCalls：exec 块解析出 cmdline/cwd', execCalls.length === 1 && execCalls[0].action === 'exec' && execCalls[0].args.cmdline === 'npm test');
check('TOOL_SYSTEM_PROMPT：声明 exec 与项目模式规则', TOOL_SYSTEM_PROMPT.includes('"action":"exec"') && TOOL_SYSTEM_PROMPT.includes('Agent 项目模式'));
check('MAX_TOOL_ROUNDS：agent 循环放宽到 5 轮', MAX_TOOL_ROUNDS === 5);

/* ---- 路径纠正：用户改过名后模型仍照抄提示词里的 /home/User 示例（真机 bug：写诗存本地被拒） ---- */
const { checkToolPath, toolSystemPrompt, cleanToolPath, normalizeToolCall, parseToolJson } = await import('../src/system/services/ai.js');
const alice = { home: '/home/Alice', hostScope: false };
const fixedPath = checkToolPath('/home/User/文档/无题.md', alice);
check('checkToolPath：/home/User 示例路径纠正到真实主目录（不再直接拒绝）',
  fixedPath.ok && fixedPath.path === '/home/Alice/文档/无题.md' && fixedPath.corrected === true);
check('checkToolPath：本来就是自己的主目录时不改写',
  (() => { const r = checkToolPath('/home/Alice/文档/无题.md', alice); return r.ok && r.path === '/home/Alice/文档/无题.md' && r.corrected === false; })());
check('checkToolPath：空白/零宽字符/全角斜杠/重复斜杠先净化',
  cleanToolPath('  ／home／Alice／／文档／无题.md\u200b ') === '/home/Alice/文档/无题.md'
  && checkToolPath(' ／home／Alice／／文档／无题.md\u200b ', alice).ok);
check('checkToolPath：拒绝原因说清该改成什么路径',
  (() => { const r = checkToolPath('/home', alice); return !r.ok && r.reason.includes('/home/Alice'); })());
check('checkToolPath：~/ 与相对路径按主目录解析',
  checkToolPath('~/写作/诗.md', alice).path === '/home/Alice/写作/诗.md'
  && checkToolPath('文档/无题.md', alice).path === '/home/Alice/文档/无题.md');
check('checkToolPath：未登录（home=/home）不做主目录拼接',
  (() => { const r = checkToolPath('文档/a.md', { home: '/home' }); return !r.ok; })());
check('checkToolPath：/mnt 未开项目模式时提示去设置开启',
  (() => { const r = checkToolPath('/mnt/proj/a.js', alice); return !r.ok && r.reason.includes('Agent 项目模式'); })());
check('checkToolPath：/system 与 .. 仍拒绝', !checkToolPath('/system/settings.json', { home: '/home/Alice', hostScope: true }).ok
  && !checkToolPath('/home/Alice/../../system/x', { home: '/home/Alice', hostScope: true }).ok);
check('toolSystemPrompt：示例路径用真实主目录，不再出现 /home/User',
  (() => { const p = toolSystemPrompt({ home: '/home/Alice' }); return p.includes('/home/Alice/文档/') && !p.includes('/home/User'); })());
check('toolSystemPrompt：项目模式开关影响 /mnt 说明',
  toolSystemPrompt({ home: '/home/Alice', hostScope: true }).includes('已开启')
  && toolSystemPrompt({ home: '/home/Alice', hostScope: false }).includes('未开启'));

/* ---- 工具调用形状：参数写顶层 / 写 args 都必须能吃（截图回归：卡片有路径却报缺少 path 参数） ---- */
const top = normalizeToolCall({ action: 'write_file', path: '/home/Alice/a.md', content: 'x' });
check('normalizeToolCall：参数在顶层时归一成 args', top.action === 'write_file' && top.args.path === '/home/Alice/a.md' && top.args.content === 'x' && !('args' in top.args));
const nested = normalizeToolCall({ action: 'write_file', args: { path: '/home/Alice/b.md', content: 'y' } });
check('normalizeToolCall：参数在 args 下时保持', nested.args.path === '/home/Alice/b.md' && nested.args.content === 'y');
check('normalizeToolCall：缺少 action 返回 null', normalizeToolCall({ path: '/x' }) === null && normalizeToolCall(null) === null);
check('firstBalancedJson：正文里的撇号/花括号不破坏括号匹配',
  firstBalancedJson('{"path":"/a.md","content":"it\'s ok }"}') === '{"path":"/a.md","content":"it\'s ok }"}');
check('parseToolJson：正文里的裸换行（写诗/写文件）不再整块作废',
  parseToolJson('{"action":"write_file","path":"/a.md","content":"夜在窗上\n灯把呼吸折成两半"}')?.content === '夜在窗上\n灯把呼吸折成两半');
check('parseToolJson：尾逗号可容忍，字符串里的 ",}" 不动',
  parseToolJson('{"action":"list_dir","path":"/home/Alice",}')?.path === '/home/Alice'
  && parseToolJson('{"action":"write_file","path":"/a.md","content":"x,}"}')?.content === 'x,}');
check('parseToolCalls：多行正文的工具块能解析（写诗场景）',
  parseToolCalls('```nova-tool\n{"action":"write_file","path":"/home/Alice/无题.md","content":"夜在窗上\n灯把呼吸折成两半"}\n```')[0]?.args.content.includes('\n'));

/* ---- 密钥仓：apiKey 不再混在 settings 里 ---- */
const { secrets, SECRETS_PATH } = await import('../src/system/services/secrets.js');
await secrets.init();
settings.set('ai.providers', { custom: { endpoint: 'http://test.local/v1', model: 'test-model', apiKey: 'sk-legacy' } });
ai._migrateLegacyKeys();
check('迁移：settings 里的 apiKey 被搬走', !('apiKey' in (settings.get('ai.providers').custom || {})));
check('迁移：密钥仓拿到旧值', secrets.get('custom') === 'sk-legacy');
check('迁移：cfg() 视图不变（调用方无感）', ai.cfg('custom').apiKey === 'sk-legacy');
ai.saveProvider('custom', { apiKey: 'sk-rotated', model: 'test-model' });
check('saveProvider：新密钥只进密钥仓', secrets.get('custom') === 'sk-rotated' && !('apiKey' in (settings.get('ai.providers').custom || {})));
check('saveProvider：空字符串等于删除密钥', (ai.saveProvider('custom', { apiKey: '' }), secrets.get('custom') === ''));
ai.saveProvider('custom', { apiKey: 'sk-rotated' });
await secrets.flush();
const rawSecrets = await vfs.read(SECRETS_PATH);
check('密钥仓落盘为独立文件', JSON.parse(rawSecrets).custom.apiKey === 'sk-rotated');
const rawSettings = JSON.parse(await vfs.read('/system/settings.json'));
check('settings.json 落盘后不含密钥', !/sk-rotated/.test(JSON.stringify(rawSettings)));

/* 用户应用即便授予 vfs.read 也读不到密钥仓与快照 */
perms.grants['snooper'] = { declared: ['vfs.read'], granted: ['vfs.read'], decidedAt: Date.now() };
const snooper = perms.ctxFor({ id: 'snooper', title: '窥探', _user: true, permissions: ['vfs.read'] });
let secDenied = false;
try { await snooper.vfs.read(SECRETS_PATH); } catch (e) { secDenied = e.code === 'EPERM_PERMS'; }
check('权限：用户应用读密钥仓被拒', secDenied);
let snapDenied = false;
try { await snooper.vfs.read('/system/backups/snap.json'); } catch (e) { snapDenied = e.code === 'EPERM_PERMS'; }
check('权限：用户应用读自动快照被拒（快照是整库导出）', snapDenied);
const hits = snooper.vfs.search('secrets', '/');
check('权限：search 结果里不含密钥仓条目', !hits.some(h => h.path === SECRETS_PATH), JSON.stringify(hits.map(h => h.path)));

/* ---- 端到端：账号不是 User 时写文件（真机回归：「帮我写首诗存到本地」被拒） ---- */
const { users } = await import('../src/system/services/users.js');
const prevUser = users.current;
users.setCurrent({ id: 'u-test', name: 'Alice' });
const { toolMethods } = await import('../src/system/shell/aipanel/tools.js');
const wrote = await toolMethods.execTool.call(toolMethods, {
  action: 'write_file', args: { path: '/home/User/文档/无题.md', content: '# 无题\n\n夜在窗上缓缓结霜。' },
});
check('execTool：非 User 账号写 /home/User/... 会落到自己的主目录',
  wrote.ok && (await vfs.read('/home/Alice/文档/无题.md')).includes('无题'), wrote.summary);
const topLevel = await toolMethods.execTool.call(toolMethods, {
  action: 'write_file', path: '/home/User/poem.md', content: '# 无题\n\n星星是海上不眠的锚点。',
});
check('execTool：参数写在顶层（模型照提示词示例的写法）也能执行',
  topLevel.ok && (await vfs.read('/home/Alice/poem.md')).includes('锚点'), topLevel.summary);
/* 提示词示例必须与执行器同构：拿提示词里那条 write_file 例子原样跑一遍 */
const promptText = toolSystemPrompt({ home: '/home/Alice' });
const exampleJson = firstBalancedJson(promptText.slice(promptText.indexOf('- write_file：')));
const exampleCall = parseToolCalls('```nova-tool\n' + exampleJson + '\n```')[0];
check('提示词示例与解析器同构（照着示例写就能被识别）',
  exampleCall?.action === 'write_file' && exampleCall.args.path === '/home/Alice/文档/名字.md', JSON.stringify(exampleCall));
const exampleRun = await toolMethods.execTool.call(toolMethods, { ...exampleCall, args: { ...exampleCall.args, content: '# 名字\n正文' } });
check('提示词示例能真正执行（卡片上的路径不再落空）', exampleRun.ok, exampleRun.summary);
const sysWrite = await toolMethods.execTool.call(toolMethods, { action: 'write_file', args: { path: '/system/x.md', content: 'x' } });
check('execTool：写 /system 仍被拒绝且原因可读', !sysWrite.ok && sysWrite.summary.includes('/system'), sysWrite.summary);
users.setCurrent(prevUser);

/* ---- 新系统工具：窗口 / 虚拟桌面 / 通用 UI 操作 ---- */
{
  const WT = await import('../src/system/shell/aipanel/window-tools.js');
  const UI = await import('../src/system/shell/aipanel/ui-tools.js');
  const log = [];
  const mkWin = (id, appId, title, rect, ext = {}) => ({
    id, appId, state: 'normal', workspace: 0, _rect: rect,
    el: { querySelector: () => ({ textContent: title }) },
    emit(ev) { log.push(`${id}.emit:${ev}`); }, ...ext,
  });
  const w1 = mkWin('w1', 'editor', '笔记.js', { x: 10, y: 20, w: 400, h: 300 });
  const w2 = mkWin('w2', 'explorer', '我的文件', { x: 50, y: 60, w: 600, h: 400 }, {
    workspace: 1, state: 'minimized',
    body: { querySelectorAll: () => [], innerText: '界面示例' },
  });
  const fakeWm = {
    windows: new Map([['w1', w1], ['w2', w2]]), current: 0, wsCount: 4, workArea: { w: 1200, h: 700 }, order: [w1],
    active() { return this.order[this.order.length - 1] || null; },
    allWindows() { return [...this.windows.values()]; },
    windowsOf(appId) { return [...this.windows.values()].filter(w => w.appId === appId); },
    focus(w) { log.push('focus:' + w.id); if (w.state === 'minimized') { w.state = 'normal'; log.push('restore:' + w.id); } this.current = w.workspace; this.order = this.order.filter(x => x !== w); this.order.push(w); },
    minimize(w) { w.state = 'minimized'; log.push('min:' + w.id); },
    restore(w) { w.state = 'normal'; log.push('restore:' + w.id); },
    toggleMax(w) { w.state = w.state === 'maximized' ? 'normal' : 'maximized'; log.push('max:' + w.id); },
    requestClose(w) { log.push('close:' + w.id); },
    moveToWorkspace(w, i) { w.workspace = i; log.push('movews:' + w.id + ':' + i); },
    setWorkspace(i) { this.current = i; log.push('ws:' + i); return i; },
    switchWorkspace(d) { this.setWorkspace((this.current + d + this.wsCount) % this.wsCount); },
    snapTo(w, z) { log.push('snap:' + w.id + ':' + z); },
    showDesktop() { log.push('showdesk'); return true; },
    interact: { applyRect(w) { log.push('applyRect:' + w.id); } },
    _emit() {},
  };
  const list = WT.listWindowsText(fakeWm);
  check('window-tools：listWindowsText 带 id/app/标题/状态/工作区', list.includes('w1 | editor | "笔记.js" | normal | 活动 | 工作区 1') && list.includes('w2 | explorer | "我的文件" | minimized'));
  check('window-tools：resolveWindow 支持 active / id / appId', WT.resolveWindow(fakeWm, 'active') === w1 && WT.resolveWindow(fakeWm, 'w2') === w2 && WT.resolveWindow(fakeWm, 'editor') === w1 && WT.resolveWindow(fakeWm, 'nope') === null);
  const focusRes = WT.runWindowTool(fakeWm, { op: 'focus', window: 'w2' });
  check('window-tools：focus 跨工作区会切桌面并恢复最小化', focusRes.ok && fakeWm.current === 1 && w2.state === 'normal' && log.includes('ws:1') && log.includes('focus:w2'), focusRes.summary);
  fakeWm.setWorkspace(0); w1.state = 'normal';
  check('window-tools：maximize / unmaximize', WT.runWindowTool(fakeWm, { op: 'maximize', window: 'w1' }).ok && w1.state === 'maximized' && WT.runWindowTool(fakeWm, { op: 'unmaximize', window: 'w1' }).ok && w1.state === 'normal');
  const mr = WT.runWindowTool(fakeWm, { op: 'set_rect', window: 'w1', x: 20, y: 30, w: 500, h: 350 });
  check('window-tools：set_rect 更新 _rect 并 applyRect', mr.ok && w1._rect.x === 20 && w1._rect.y === 30 && w1._rect.w === 500 && w1._rect.h === 350 && log.includes('applyRect:w1'), mr.summary);
  check('window-tools：snap / to_workspace / workspace switch', WT.runWindowTool(fakeWm, { op: 'snap', window: 'w1', zone: 'right' }).ok && log.includes('snap:w1:right') && WT.runWindowTool(fakeWm, { op: 'to_workspace', window: 'w1', workspace: 3 }).ok && w1.workspace === 2 && WT.runWorkspaceTool(fakeWm, { op: 'switch', index: 2 }).ok && fakeWm.current === 1);
  check('window-tools：无效目标/操作给出可读错误', /未找到窗口/.test(WT.runWindowTool(fakeWm, { window: 'w99' }).summary) && /未知窗口操作/.test(WT.runWindowTool(fakeWm, { window: 'w1', op: 'explode' }).summary));
  const appsTxt = WT.listAppsText({ list: () => [{ id: 'editor', title: '文本编辑器' }, { id: 'explorer', title: '文件资源管理器' }] }, fakeWm);
  check('window-tools：listAppsText 带应用 id 与已打开标记', appsTxt.includes('editor — 文本编辑器（已打开 1 个窗口）') && appsTxt.includes('explorer — 文件资源管理器'));
  check('window-tools：desktopContextLine 带工作区/活动窗口', WT.desktopContextLine(fakeWm).includes('工作区 2/4') && WT.desktopContextLine(fakeWm).includes('w2 explorer'));
  const snap = UI.runUiTool(fakeWm, { op: 'snapshot', window: 'w2' });
  check('ui-tools：snapshot 返回窗口信息、界面文字与 ref 区块', snap.ok && snap.summary.includes('窗口 w2') && snap.summary.includes('界面文字：界面示例') && snap.summary.includes('可交互元素 0 个'), snap.summary);
  check('ui-tools：未知窗口 / 无 ref 失败信息可读', !UI.runUiTool(fakeWm, { op: 'snapshot', window: 'w99' }).ok && /ref .*无效/.test(UI.runUiTool(fakeWm, { op: 'click', window: 'w2', ref: 'e1' }).summary));
  const prompt2 = toolSystemPrompt({ home: '/home/Alice' });
  check('toolSystemPrompt：声明窗口/桌面/界面操作协议', ['list_apps', 'list_windows', '"action":"window"', '"action":"workspace"', '"action":"ui"', 'snapshot', 'ref'].every(s => prompt2.includes(s)));
}

/* ---- 应用级 AI 方法：每个内置应用都要有 ai.js 并挂到 app.js ---- */
{
  const fs = await import('node:fs');
  const cat = fs.readFileSync(new URL('../src/apps/catalog.js', import.meta.url), 'utf8');
  const ids = [...cat.matchAll(/\{ id: '([^']+)'/g)].map(m => m[1]);
  const missing = [];
  for (const id of ids) {
    const aiUrl = new URL(`../src/apps/${id}/ai.js`, import.meta.url);
    const appUrl = new URL(`../src/apps/${id}/app.js`, import.meta.url);
    const aiSrc = fs.existsSync(aiUrl) ? fs.readFileSync(aiUrl, 'utf8') : '';
    const appSrc = fs.readFileSync(appUrl, 'utf8');
    if (!aiSrc || !/methods\s*:\s*\{/.test(aiSrc) || !appSrc.includes("import ai from './ai.js'") || !/export default \{\r?\n\s*ai,/.test(appSrc)) missing.push(id);
  }
  check('应用 AI 方法：33 个内置应用都声明 ai.js 并挂到 app.js', ids.length === 33 && missing.length === 0, missing.join(', '));
  const promptApps = toolSystemPrompt({ home: '/home/Alice' });
  check('toolSystemPrompt：声明 list_app_functions 与 app_call', promptApps.includes('list_app_functions') && promptApps.includes('"action":"app_call"') && promptApps.includes('"app":"calculator"'));
  const calc = (await import('../src/apps/calculator/ai.js')).default;
  check('应用 AI 方法：calculator 声明 press/set_expression/get_state', ['press', 'set_expression', 'get_state'].every(n => typeof calc?.methods?.[n]?.handler === 'function' && calc.methods[n].description));
}

/* ---- 沙箱用户应用的 AI 方法：清单来自探针，handler 经 SandboxHost 在 iframe 内执行 ---- */
{
  const { registry } = await import('../src/system/services/apps.js');
  const { processMgr } = await import('../src/kernel/process.js');
  const { wm } = await import('../src/system/services/wm.js');
  const appFns = await import('../src/system/shell/aipanel/app-functions.js');
  const app = {
    id: 'ai-sbx', title: '沙箱 AI 方法', _user: true, _sandbox: true,
    ai: {
      summary: '沙箱应用语义方法',
      methods: {
        echo: { description: '回显文本', params: { text: '要回显的文本' }, returns: '回显结果' },
        fail: { description: '抛错' },
      },
    },
  };
  registry.apps.set(app.id, app);
  const calls = [];
  const fakeWin = { pid: 9901, appId: app.id };
  const fakeProc = {
    pid: 9901, appId: app.id,
    sandbox: {
      async callAiMethod(method, args) {
        calls.push([method, args]);
        if (method === 'fail') throw new Error('boom');
        return `echo:${args.text}`;
      },
    },
  };
  const origActive = wm.active, origAll = wm.allWindows, origList = processMgr.list;
  wm.active = () => fakeWin;
  wm.allWindows = () => [fakeWin];
  processMgr.list = () => [fakeProc];
  try {
    const detail = await appFns.listAppFunctions('ai-sbx');
    check('外部应用 AI 方法：list_app_functions 列出沙箱应用的方法与参数',
      detail.ok && detail.summary.includes('echo(text)') && detail.summary.includes('参数 text') && detail.summary.includes('沙箱应用语义方法'), detail.summary);
    const all = await appFns.listAppFunctions();
    check('外部应用 AI 方法：总目录包含沙箱应用', all.ok && all.summary.includes('ai-sbx — 沙箱 AI 方法：echo(text)'), all.summary);
    const r = await appFns.callAppFunction({ app: 'ai-sbx', method: 'echo', args: { text: 'hi' } });
    check('外部应用 AI 方法：app_call 经 sandbox.callAiMethod 执行并格式化结果',
      r.ok && r.summary.includes('echo:hi') && calls.length === 1 && calls[0][0] === 'echo' && calls[0][1].text === 'hi', r.summary);
    const bad = await appFns.callAppFunction({ app: 'ai-sbx', method: 'fail' });
    check('外部应用 AI 方法：沙箱异常回传为失败结果', !bad.ok && /boom/.test(bad.summary), bad.summary);
    const nope = await appFns.callAppFunction({ app: 'ai-sbx', method: 'nope' });
    check('外部应用 AI 方法：未声明方法被拒绝并列出可用方法', !nope.ok && nope.summary.includes('echo'), nope.summary);
  } finally {
    wm.active = origActive;
    wm.allWindows = origAll;
    processMgr.list = origList;
    registry.apps.delete(app.id);
  }
}

/* ---- AI 自动审批（ai.agent.autoApprove）：提示词 + 不点「执行」也会自动跑完一轮 ---- */
{
  const badThenGood = ['前言', '```nova-tool', '{无效', '```', '```nova-tool', '{"action":"list_windows"}', '```'].join('\n');
  const cards = listToolCards(badThenGood);
  check('listToolCards：无效块占用的序号不被跳过（与卡片渲染位置一致）',
    cards.length === 1 && cards[0].index === 1 && cards[0].call.action === 'list_windows', JSON.stringify(cards));
  check('listToolCards：多个合法块按出现顺序返回序号',
    listToolCards('```nova-tool\n{"action":"list_apps"}\n```\n```nova-tool\n{"action":"list_windows"}\n```').map(x => x.index).join(',') === '0,1');
  const pOff = toolSystemPrompt({ home: '/home/Alice' });
  const pOn = toolSystemPrompt({ home: '/home/Alice', autoApprove: true });
  check('toolSystemPrompt：默认未开启自动审批（仍逐次确认）', pOff.includes('「AI 自动审批」未开启'));
  check('toolSystemPrompt：开启自动审批后提示模型会自动执行', pOn.includes('「AI 自动审批」已开启') && pOn.includes('直接写入'));
  check('AI 自动审批默认关闭（ai.agent.autoApprove=false）', settings.get('ai.agent.autoApprove', null) === false);

  const autoBack = settings.get('ai.agent.autoApprove', false);
  const { autoApproveMethods } = await import('../src/system/shell/aipanel/auto-approve.js');
  const ran = [];
  const fake = Object.assign(Object.create(null), toolMethods, autoApproveMethods, {
    _toolRun: null, _autoRun: null, _controller: null, _busy: false,
    sessions: [], cur: 0, renderCount: 0, rounds: [],
    renderMsgs() { this.renderCount++; },
    setGenerating(on) { this._busy = !!on; },
    async execTool(call) { ran.push(call.action); return { ok: true, summary: `ok:${call.action}` }; },
    continueAfterTools() {
      this.rounds.push(this._toolRun ? this._toolRun.results.map(x => x.action) : []);
      this._toolRun = null;
    },
  });
  const msg = { role: 'assistant', content: [
    '我来查一下。',
    '```nova-tool',
    '{"action":"list_apps"}',
    '```',
    '```nova-tool',
    '{"action":"list_windows"}',
    '```',
  ].join('\n') };
  const ses = { messages: [msg] };
  fake.sessions.push(ses);
  settings.set('ai.agent.autoApprove', true);
  fake._afterReply(ses, {}, 0);
  for (let i = 0; i < 50 && fake.rounds.length === 0; i++) await new Promise(r => setTimeout(r, 5));
  check('自动审批：不点「执行」也按卡片顺序执行整轮工具', ran.join(',') === 'list_apps,list_windows', ran.join(','));
  check('自动审批：结果按卡片序号写入 msg.toolResults',
    msg.toolResults?.[0]?.ok === true && msg.toolResults?.[1]?.ok === true && msg.toolResults[0].summary === 'ok:list_apps');
  check('自动审批：本轮全部完成后自动汇总回传并进入续写（只续写一次）',
    fake.rounds.length === 1 && fake.rounds[0].join(',') === 'list_apps,list_windows');
  check('自动审批：执行期间保持 busy，结束后复位', fake._busy === false);

  /* 同一张卡重复回调只执行一次（重渲染不会重复写文件/跑命令） */
  await fake.onToolRun({ action: 'list_apps' }, { index: 0, msg });
  check('自动审批：同一张卡不会重复执行', ran.length === 2);

  /* 默认关闭：只登记待确认卡，不自动执行 */
  ran.length = 0; fake.rounds.length = 0;
  settings.set('ai.agent.autoApprove', false);
  const msg2 = { role: 'assistant', content: '```nova-tool\n{"action":"list_apps"}\n```' };
  const ses2 = { messages: [msg2] };
  fake.sessions.push(ses2); fake.cur = 1; fake._toolRun = null; fake._autoRun = null; fake._busy = false;
  fake._afterReply(ses2, {}, 0);
  await new Promise(r => setTimeout(r, 20));
  check('自动审批关闭：工具卡仍需手动「执行」，不会自动跑',
    ran.length === 0 && fake._toolRun?.msg === msg2 && fake._busy === false);
  settings.set('ai.agent.autoApprove', autoBack);
  fake._toolRun = null;
}

/* ---- 自动审批全链路：真实 AiPanel 方法（假 DOM）：_streamReply → 自动执行 → 回传 → 续写 → 收尾 ---- */
{
  const { AiPanel } = await import('../src/system/shell/aipanel/panel.js');
  const panel = new AiPanel();
  Object.assign(panel, {
    msgsEl: fakeEl('div'), sendBtn: fakeEl('button'), statusEl: fakeEl('button'),
    root: fakeEl('div'), setupHint: fakeEl('div'), _stick: false,
  });
  const ses = { id: 's-auto-e2e', title: '自动审批', created: Date.now(), messages: [] };
  panel.sessions = [ses]; panel.cur = 0;
  const autoPrev = settings.get('ai.agent.autoApprove', false);
  const oldChat = ai.chat;
  const filePath = users.homeOf() + '/自动审批-e2e.md';
  const payloads = [];
  let calls = 0;
  ai.chat = async (payload) => {
    payloads.push(payload);
    calls++;
    if (calls === 1) {
      return {
        text: '好的\n```nova-tool\n' + JSON.stringify({ action: 'write_file', path: filePath, content: 'auto-ok' }) + '\n```',
        model: 'mock-auto', inTokens: 3, outTokens: 4,
      };
    }
    return { text: '已完成。', model: 'mock-auto', inTokens: 2, outTokens: 1 };
  };
  try {
    settings.set('ai.agent.autoApprove', true);
    panel._streamReply(ses, 0);
    for (let i = 0; i < 400 && !(ses.messages.length >= 3 && !panel._busy); i++) await new Promise(r => setTimeout(r, 5));
    check('自动审批全链路：模型回复 → 写入文件 → 结果回传 → 模型续写完成（2 次模型调用）',
      calls === 2 && ses.messages.length === 3 && ses.messages[0]?.toolResults?.[0]?.ok === true, JSON.stringify(ses.messages.map(m => m.role)).slice(0, 200));
    check('自动审批全链路：文件真实写入，无需点「执行」',
      (await vfs.read(filePath).catch(() => '')) === 'auto-ok');
    check('自动审批全链路：续写请求包含 [工具执行结果]，system prompt 声明自动审批已开启',
      payloads[1]?.some(m => typeof m.content === 'string' && m.content.includes('[工具执行结果]'))
      && (payloads[0]?.[0]?.content || '').includes('「AI 自动审批」已开启'));
    check('自动审批全链路：结束后 busy=false、无残留 controller / 自动审批令牌',
      panel._busy === false && panel._controller === null && panel._autoRun === null && panel._toolRun === null);
    check('自动审批全链路：发送键由「停止」恢复为「发送」', panel.sendBtn.title === '发送');
  } finally {
    ai.chat = oldChat;
    await vfs.rm(filePath, { toTrash: false }).catch(() => {});
    settings.set('ai.agent.autoApprove', autoPrev);
  }
}

/* ---- 自动审批执行中 / 停止：当前工具跑完后不再自动执行余下卡片，余下改回手动 ---- */
{
  const { AiPanel } = await import('../src/system/shell/aipanel/panel.js');
  const panel = new AiPanel();
  Object.assign(panel, {
    msgsEl: fakeEl('div'), sendBtn: fakeEl('button'), statusEl: fakeEl('button'),
    root: fakeEl('div'), setupHint: fakeEl('div'), _stick: false,
  });
  const msg = { role: 'assistant', content: [
    '```nova-tool', '{"action":"list_apps"}', '```',
    '```nova-tool', '{"action":"list_windows"}', '```',
  ].join('\n') };
  const ses = { messages: [msg] };
  panel.sessions = [ses]; panel.cur = 0;
  let release;
  const gate = new Promise(r => { release = r; });
  const calls = [];
  panel.execTool = async (call) => { calls.push(call.action); await gate; return { ok: true, summary: 'done:' + call.action }; };
  let continued = 0;
  panel.continueAfterTools = function () { continued++; this._toolRun = null; };
  const autoSaved = settings.get('ai.agent.autoApprove', false);
  try {
    settings.set('ai.agent.autoApprove', true);
    panel._afterReply(ses, {}, 0);
    await new Promise(r => setTimeout(r, 10));
    check('自动审批停止前：第一张卡开始执行，面板处于进行中状态',
      calls.join(',') === 'list_apps' && panel._autoRun !== null && panel._busy === true);
    panel.stop();
    check('点「停止」：立即结束自动审批状态', panel._autoRun === null && panel._busy === false && panel._toolRun?.cancelled === true);
    release();
    await new Promise(r => setTimeout(r, 30));
    check('点「停止」：当前工具完成后不再自动执行余下卡片', calls.join(',') === 'list_apps' && continued === 0);
    check('点「停止」：第一张卡结果保留，第二张待手动确认',
      msg.toolResults?.[0]?.ok === true && msg.toolResults?.[1] === undefined && panel._toolRun?.pending === 1);
    await panel.onToolRun({ action: 'list_windows' }, { index: 1, msg, manual: true });
    check('停止后手动执行余下卡片：全部处理后照常续写', calls.join(',') === 'list_apps,list_windows' && continued === 1);
  } finally {
    settings.set('ai.agent.autoApprove', autoSaved);
  }
}

console.log(fail === 0 ? '\nAI 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
