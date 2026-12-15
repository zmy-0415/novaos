/* NovaOS 沙箱 Guest —— 运行在 opaque-origin iframe 内（不写任何 import，host 取本文件源码文本内联进 srcdoc）
 *
 * 契约：系统能力全部来自 host 的守卫门面，方法白名单由 init 消息里的 surface 给出；
 * 越权在 host 侧抛 EPERM_PERMS，这里只把错误原样回抛给应用代码。
 * 本 realm 里没有 localStorage / IndexedDB / 同源 fetch，也不该有——那正是沙箱的意义。
 */
const PROTOCOL = 1;
const seq = { n: 0 };
const pending = new Map();
const ipcHandlers = new Map();   // channel -> Set<fn>
const layoutHandlers = new Set();
let api = null;
let activeCtx = null;
let appDef = null;
let cfg = null;                  // init 载荷
const store = new Map();

function post(m) { try { parent.postMessage({ t: 'nova', protocol: PROTOCOL, ...m }, '*'); } catch { /* host 已断开 */ } }

function call(m, a) {
  const id = ++seq.n;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    post({ k: 'call', id, m, a: a ?? [] });
  });
}

function toError(err) {
  const e = new Error(String(err?.message || '调用失败'));
  if (err?.code) e.code = err.code;
  return e;
}

/* ---------------- 应用侧 ctx ---------------- */

/** el 与系统 src/ui/utils.js 同签名，但作用于本沙箱 document */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'text') node.textContent = v;
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

/** surface → 命名空间门面（方法名与 host 分发一一对应） */
function buildGuardedNamespaces(surface) {
  const out = {};
  for (const [ns, fns] of Object.entries(surface || {})) {
    const grp = {};
    for (const fn of fns) grp[fn] = (...a) => call(`${ns}.${fn}`, a);
    out[ns] = grp;
  }
  return out;
}

function buildCtx() {
  const surface = buildGuardedNamespaces(cfg.surface);
  const granted = new Set(cfg.granted || []);
  const app = cfg.app || {};
  const self = {
    pid: cfg.pid ?? 0,
    args: cfg.args || {},
    home: cfg.home || '/home',
    app: { id: app.id, title: app.title || app.id, version: app.version || '' },
    has: (perm) => granted.has('*') || granted.has(perm),
    sandboxed: true,
    el,
    vfs: surface.vfs,
    notify: surface.notify,
    sound: surface.sound,
    clipboard: surface.clipboard,
    screen: surface.screen,
    net: { fetch: (url, opts) => fetchViaHost(String(url), plainFetchOpts(opts)) },
    ai: surface.ai,
    settings: {
      get(key, fallback) { return store.has(String(key)) ? store.get(String(key)) : fallback; },
      set(key, value) { store.set(String(key), value); return call('settings.set', [String(key), value]); },
      keys() { return [...store.keys()]; },
    },
    ipc: {
      on(ch, fn) {
        const c = String(ch);
        post({ k: 'ipc-sub', ch: c });
        if (!ipcHandlers.has(c)) ipcHandlers.set(c, new Set());
        ipcHandlers.get(c).add(fn);
        return () => { ipcHandlers.get(c)?.delete(fn); };
      },
      once(ch, fn) {
        const off = self.ipc.on(ch, (data) => { off(); fn(data); });
        return off;
      },
      emit: (ch, data) => call('ipc.emit', [String(ch), data]),
    },
    win: {
      body: document.body,
      document,
      setTitle(t) { return call('win.setTitle', [String(t)]); },
      requestClose() { return call('win.requestClose', []); },
      on(ev, fn) {
        if (ev === 'layout') { layoutHandlers.add(fn); return () => layoutHandlers.delete(fn); }
        return () => { };
      },
      get size() { return { w: innerWidth, h: innerHeight }; },
      /** 供 AI 面板抓取当前上下文（host 侧缓存最新一份） */
      setAiContext(c) { post({ k: 'context', c }); },
    },
  };
  return self;
}

/** Headers 之类不可克隆对象先摊平成普通结构 */
function plainFetchOpts(opts) {
  if (!opts || typeof opts !== 'object') return {};
  const headers = opts.headers;
  let h = headers;
  if (headers && typeof headers.forEach === 'function' && !Array.isArray(headers)) {
    h = [];
    headers.forEach((v, k) => h.push([k, v]));
  }
  return {
    method: opts.method ? String(opts.method) : undefined,
    headers: h,
    body: typeof opts.body === 'string' || opts.body instanceof ArrayBuffer || ArrayBuffer.isView(opts.body) ? opts.body : undefined,
  };
}

/* fetch 结果由 host 代跑，这里还原成真实 Response */
async function fetchViaHost(url, opts) {
  const r = await call('net.fetch', [url, opts]);
  let body = null;
  if (r?.body) body = r.body;
  return new Response(body, { status: r?.status ?? 0, statusText: r?.statusText || '', headers: r?.headers || [] });
}

function applyTheme(p) {
  if (!p) return;
  document.documentElement.dataset.theme = p.mode === 'light' ? 'light' : 'dark';
  document.documentElement.style.setProperty('--accent', p.accent || '#4cc2ff');
}

/* ---------------- 应用级 AI 方法（list_app_functions / app_call） ---------------- */
/** 只回传 AI 方法清单的元数据；handler 永远留在沙箱内。 */
function aiSchemaOf(def) {
  const ai = def?.ai, methods = ai?.methods;
  if (!ai || typeof ai !== 'object' || !methods || typeof methods !== 'object') return null;
  const blocked = new Set(['__proto__', 'prototype', 'constructor']);
  const out = { summary: typeof ai.summary === 'string' ? ai.summary.slice(0, 300) : '', methods: {} };
  for (const [name, m] of Object.entries(methods)) {
    if (Object.keys(out.methods).length >= 24) break;
    if (!/^[A-Za-z_$][A-Za-z0-9_$]{0,39}$/.test(name) || blocked.has(name)) continue;
    if (!m || typeof m !== 'object' || typeof m.handler !== 'function') continue;
    const item = {
      description: typeof m.description === 'string' ? m.description.slice(0, 500) : '',
      returns: typeof m.returns === 'string' ? m.returns.slice(0, 300) : '',
    };
    const p = m.params;
    if (p && typeof p === 'object' && !Array.isArray(p)) {
      item.params = {};
      for (const k of Object.keys(p).slice(0, 20)) if (!blocked.has(k)) item.params[String(k).slice(0, 60)] = String(p[k]).slice(0, 300);
    }
    out.methods[name] = item;
  }
  return Object.keys(out.methods).length ? out : null;
}
/** 返回值转成可跨 postMessage 的 JSON 数据，避免返回 DOM/函数/循环引用。 */
function aiSafeValue(v) {
  if (v === undefined) return null;
  try { const json = JSON.stringify(v); return json === undefined ? null : JSON.parse(json); }
  catch { return String(v); }
}
async function answerAiCall(id, method, args) {
  try {
    const methods = appDef?.ai?.methods, name = String(method || '');
    const def = methods && Object.prototype.hasOwnProperty.call(methods, name) ? methods[name] : null;
    if (!def || typeof def.handler !== 'function') throw new Error(`应用未声明 AI 方法: ${name}`);
    const value = await def.handler({ args: args && typeof args === 'object' ? args : {}, ctx: activeCtx, api });
    post({ k: 'ai-ret', id, ok: true, v: aiSafeValue(value) });
  } catch (e) {
    post({ k: 'ai-ret', id, ok: false, error: String(e?.message || e).slice(0, 400) });
  }
}

/* ---------------- 消息循环 ---------------- */

addEventListener('message', (e) => {
  const d = e.data;
  if (!d || d.t !== 'nova' || d.protocol !== PROTOCOL) return;
  switch (d.k) {
    case 'init': start(d); break;
    case 'ret': {
      const p = pending.get(d.id);
      if (!p) break;
      pending.delete(d.id);
      if (d.ok) p.resolve(d.v); else p.reject(toError(d.err));
      break;
    }
    case 'store':
      store.clear();
      for (const [k, v] of Object.entries(d.v || {})) store.set(k, v);
      break;
    case 'ipc': {
      /* 命名空间前缀可能被 host 补全，按原名与短名各查一次；两者相同时只投一次 */
      const alt = shortChannel(d.ch);
      const fns = new Set(ipcHandlers.get(d.ch) || []);
      if (alt !== d.ch) for (const fn of ipcHandlers.get(alt) || []) fns.add(fn);
      for (const fn of fns) {
        try { fn(d.data); } catch (err) { console.warn('[nova] ipc handler', err); }
      }
      break;
    }
    case 'theme': applyTheme(d.p); break;
    case 'layout': for (const fn of [...layoutHandlers]) { try { fn(); } catch { /* noop */ } } break;
    case 'close-request': answerVeto(d.id); break;
    case 'ai-call': answerAiCall(d.id, d.method, d.args); break;
    case 'shutdown': teardown(); break;
    default: break;
  }
});

function shortChannel(ch) {
  const app = cfg?.app?.id;
  return app && String(ch).startsWith(`app.${app}/`) ? String(ch).slice(`app.${app}/`.length) : ch;
}

function answerVeto(id) {
  const reply = (v) => post({ k: 'veto', id, v: v === true });
  let r;
  try { r = api?.onCloseRequest?.(); } catch { return reply(false); }
  if (r && typeof r.then === 'function') r.then((v) => reply(v)).catch(() => reply(false));
  else reply(r === true);
}

function teardown() {
  try { api?.destroy?.(); } catch (e) { console.warn('[nova] destroy', e); }
  api = null;
  activeCtx = null;
  appDef = null;
  ipcHandlers.clear();
  layoutHandlers.clear();
}

async function start(d) {
  cfg = d;
  applyTheme(d.theme);
  for (const [k, v] of Object.entries(d.store || {})) store.set(k, v);
  if (d.mode === 'probe') return probeModule(d.code);
  const ctx = buildCtx();
  activeCtx = ctx;
  try {
    const mod = await import(d.code);
    const def = mod?.default;
    if (!def?.id || typeof def.setup !== 'function') throw new Error('应用模块缺少 default 导出或 setup()');
    appDef = def;
    api = (await def.setup(ctx)) || {};
    post({ k: 'started' });
  } catch (e) {
    appDef = null;
    api = null;
    post({ k: 'error', message: String(e?.message || e) });
  }
}

/** 探针模式：只回读元数据，不执行 setup */
async function probeModule(code) {
  try {
    const mod = await import(code);
    const def = mod?.default;
    if (!def || typeof def !== 'object') throw new Error('应用模块没有 default 导出');
    const meta = {};
    for (const k of ['id', 'title', 'version', 'description', 'author', 'icon', 'color', 'width', 'height', 'resizable', 'singleton', 'permissions']) {
      const v = def[k];
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') meta[k] = v;
    else if (Array.isArray(v) && v.every(x => typeof x === 'string')) meta[k] = v;
  }
  if (!meta.id) throw new Error('default 导出缺少 id');
  const ai = aiSchemaOf(def);
  if (ai) meta.ai = ai;
  post({ k: 'meta', meta });
  } catch (e) {
    post({ k: 'error', message: String(e?.message || e) });
  }
}

post({ k: 'ready' });
