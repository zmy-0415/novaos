/* NovaOS 窗口管理进阶 专项测试 —— 虚拟桌面工作区 + 任务栏缩略图 + 会话恢复
   用法: node tools/test_wm.mjs
   覆盖: 4 工作区创建 / 窗口归属 / 切换可见性 / 右键菜单跨工作区移动 /
         任务栏工作区条 / 悬停缩略图 / 会话字段含 workspace 并按其还原 /
         Ctrl+Alt+Delete 与工作区快捷键共存 */
import { EventEmitter } from 'node:events';

/* ---------------- 浏览器环境桩（同 smoke.mjs fakeEl，补 cloneNode/querySelector） ---------------- */
const listeners = [];
const keyHandlers = [];
const errors = [];

function fakeEl(tag = 'div') {
  const el = {
    tagName: String(tag).toUpperCase(),
    nodeType: 1,
    children: [],
    parentNode: null,
    className: '',
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    dataset: {},
    style: new Proxy({ setProperty() { }, removeProperty() { }, getPropertyValue() { return ''; } }, {
      get(t, k) { if (k in t) return t[k]; return ''; },
      set(t, k, v) { t[k] = v; return true; },
    }),
    tabIndex: 0,
    draggable: false,
    classList: {
      add(...c) { el.className = [...new Set([...el.className.split(/\s+/).filter(Boolean), ...c])].join(' '); },
      remove(...c) { el.className = el.className.split(/\s+/).filter(x => !c.includes(x)).join(' '); },
      toggle(c, f) { const has = el.classList.contains(c); const on = f !== undefined ? f : !has; if (on && !has) el.className += (el.className ? ' ' : '') + c; if (!on) el.classList.remove(c); },
      contains(c) { return el.className.split(/\s+/).includes(c); },
    },
    addEventListener(type, fn) { (el._l[`${type}:${fn}`] = fn); },
    removeEventListener() { },
    dispatch(type, extra) {
      for (const k of Object.keys(el._l)) {
        if (k.startsWith(type + ':')) el._l[k]({
          target: el, currentTarget: el,
          preventDefault() { }, stopPropagation() { }, stopImmediatePropagation() { },
          key: '', clientX: 0, clientY: 0, button: 0,
          ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false,
          pointerId: 1, dataTransfer: null, files: [], ...(extra || {}),
        });
      }
    },
    append(...cs) { for (const c of cs.flat(Infinity)) if (c) { c.parentNode = el; el.children.push(c); } },
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    prepend(...cs) { el.children.unshift(...cs.filter(Boolean)); },
    removeChild(c) { el.children = el.children.filter(x => x !== c); },
    remove() { el.parentNode && el.parentNode.removeChild(el); },
    insertBefore(n) { el.children.unshift(n); return n; },
    setAttribute(k, v) { (el._attrs = el._attrs || {})[k] = v; },
    getAttribute(k) { return (el._attrs || {})[k] ?? null; }, removeAttribute() { },
    /* 极简选择器：仅支持 .class / tag，够测试断言用 */
    querySelector(sel) {
      const m = /^\.([\w-]+)$/.exec(String(sel));
      const walk = (n) => {
        for (const c of n.children) {
          if (m ? c.classList.contains(m[1]) : c.tagName === String(sel).toUpperCase()) return c;
          const r = walk(c);
          if (r) return r;
        }
        return null;
      };
      return walk(el);
    },
    querySelectorAll(sel) {
      const m = /^\.([\w-]+)$/.exec(String(sel));
      const out = [];
      const walk = (n) => { for (const c of n.children) { if (m ? c.classList.contains(m[1]) : false) out.push(c); walk(c); } };
      walk(el);
      return out;
    },
    closest() { return null; },
    contains() { return false; },
    getBoundingClientRect() { return { left: 100, top: 100, right: 316, bottom: 200, width: 200, height: 100 }; },
    focus() { }, blur() { }, click() { el.dispatch('click'); },
    animate() { return { finished: Promise.resolve(), cancel() { } }; },
    setPointerCapture() { }, releasePointerCapture() { },
    setSelectionRange() { }, setRangeText() { }, select() { },
    scrollIntoView() { },
    insertAdjacentHTML() { },
    cloneNode() {
      const c = fakeEl(el.tagName.toLowerCase());
      c.className = el.className;
      c.textContent = el.textContent;
      for (const k of el.children) c.appendChild(k.cloneNode ? k.cloneNode(true) : k);
      return c;
    },
    getContext() { return new Proxy({}, { get: () => () => { } }); },
    toDataURL() { return 'data:image/png;base64,x'; },
    get firstChild() { return el.children[0] || null; },
  };
  el._l = {};
  /* innerHTML = '' 应清空子节点（renderApps/renderWs 依赖该语义重建列表） */
  let _html = '';
  Object.defineProperty(el, 'innerHTML', {
    get() { return _html; },
    set(v) { _html = String(v); if (!_html) el.children.length = 0; },
  });
  return el;
}

const byId = new Map();
const mk = (id) => { const e = fakeEl('div'); e.id = id; return e; };
const REAL_IDS = new Set([
  'screen', 'desktop', 'wallpaper', 'desk-layer', 'desk-icons', 'desk-rubber',
  'windows', 'snap-preview', 'alttab', 'popup-layer', 'taskbar', 'start-menu',
  'action-center', 'ctx-layer', 'modal-layer', 'toasts', 'dim-overlay',
  'lock-screen', 'boot-screen', 'power-screen',
]);

globalThis.document = {
  getElementById(id) {
    if (!REAL_IDS.has(id)) return null;
    if (!byId.has(id)) byId.set(id, mk(id));
    return byId.get(id);
  },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  createElement: (t) => fakeEl(t),
  createTextNode: (t) => ({ nodeType: 3, textContent: t }),
  addEventListener() { }, removeEventListener() { },
  documentElement: fakeEl('html'),
  body: fakeEl('body'),
  head: fakeEl('head'),
  title: '',
  activeElement: null,
  visibilityState: 'visible',
};

globalThis.window = globalThis;
globalThis.addEventListener = (t, fn) => {
  listeners.push([t, fn]);
  if (t === 'keydown' || t === 'keyup') keyHandlers.push([t, fn]);
};
globalThis.removeEventListener = () => { };
globalThis.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
Object.defineProperty(globalThis, 'navigator', { value: {
  userAgent: 'nova-test-wm (node)',
  storage: { estimate: async () => ({ usage: 0, quota: 0 }) },
  clipboard: { writeText: async () => { }, readText: async () => '' },
}, configurable: true, writable: true });
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
globalThis.location = { href: 'http://127.0.0.1:8137/', reload() { }, origin: 'http://127.0.0.1:8137' };
globalThis.history = { pushState() { }, replaceState() { } };
globalThis.innerWidth = 1280;
globalThis.innerHeight = 800;
globalThis.screen = { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, devicePixelRatio: 1 };
function param() { const o = { value: 0 }; o.setValueAtTime = () => o; o.linearRampToValueAtTime = () => o; o.exponentialRampToValueAtTime = () => o; return o; }
globalThis.AudioContext = class {
  constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
  resume() { return Promise.resolve(); }
  createGain() { return { gain: param(), connect() { }, disconnect() { } }; }
  createAnalyser() { return { fftSize: 0, frequencyBinCount: 64, connect() { }, disconnect() { }, getByteFrequencyData() { } }; }
  createOscillator() { return { type: '', frequency: param(), connect() { }, start() { }, stop() { } }; }
  createBufferSource() { return { connect() { }, start() { }, stop() { } }; }
  createMediaElementSource() { return { connect() { } }; }
  createBuffer() { return { getChannelData: () => new Float32Array(8) }; }
};
globalThis.Audio = class { constructor() { this.volume = 1; } play() { return Promise.resolve(); } pause() { } };

/* 内存版 IndexedDB */
const idbData = { nodes: new Map(), kv: {} };
function fakeRequest(getValue) {
  const rq = { result: undefined, error: null, onsuccess: null, onerror: null };
  queueMicrotask(() => { try { rq.result = getValue(); rq.onsuccess && rq.onsuccess(); } catch (e) { rq.error = e; rq.onerror && rq.onerror(); } });
  return rq;
}
globalThis.indexedDB = {
  open(name, version) {
    const rq = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
    const conn = {
      objectStoreNames: { contains: () => true },
      createObjectStore() { return { createIndex() { } }; },
      transaction(storeNames, mode) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        const t = { error: null, oncomplete: null, onerror: null };
        const stores = {};
        for (const n of names) {
          stores[n] = {
            get: (k) => fakeRequest(() => idbData.kv[k]),
            getAll: () => fakeRequest(() => [...idbData.nodes.values()]),
            put(v, k) { if (n === 'nodes') idbData.nodes.set(k !== undefined ? k : v.id, v); else idbData.kv[k !== undefined ? k : v.id] = v; return fakeRequest(() => v.id); },
            delete: (k) => { if (n === 'nodes') idbData.nodes.delete(k); else delete idbData.kv[k]; return fakeRequest(() => undefined); },
            clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); },
            createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
          };
        }
        t.objectStore = (n) => stores[n];
        queueMicrotask(() => t.oncomplete && t.oncomplete());
        return t;
      },
    };
    queueMicrotask(() => {
      rq.result = conn;
      /* 真实 IndexedDB 会传 IDBVersionChangeEvent(oldVersion) 并提供 rq.transaction；桩必须照做 */
      rq.transaction = { objectStore: () => ({ indexNames: { contains: () => false }, createIndex() { } }) };
      rq.onupgradeneeded && rq.onupgradeneeded({ oldVersion: 0 });
      rq.onsuccess && rq.onsuccess();
    });
    return rq;
  },
};

process.on('uncaughtException', e => errors.push('uncaught: ' + (e?.stack || e)));
process.on('unhandledRejection', e => errors.push('unhandledRejection: ' + (e?.stack || e)));
setTimeout(() => { console.log('WATCHDOG: 25s 超时，强制退出（看上方最后一个场景即卡点）'); process.exit(2); }, 25000).unref();

/* ---------------- 模块装载 ---------------- */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();
const { settings } = await import('../src/system/services/settings.js');
await settings.init();
settings.data.session = [];   // 干净会话起点

const { wm, WS_COUNT } = await import('../src/system/services/wm.js');
const { ipc } = await import('../src/kernel/bus.js');
const { processMgr } = await import('../src/kernel/process.js');
const { registry } = await import('../src/system/services/apps.js');
registry.init();
wm.init(document.getElementById('windows'));
/* 内核的窗口/权限/会话端口由系统层注入（与真实启动链一致） */
const { installProcessHost } = await import('../src/system/services/process-host.js');
installProcessHost();
const { taskbar } = await import('../src/system/shell/taskbar.js');
taskbar.init();
const { initHotkeys } = await import('../src/system/services/hotkeys.js');
initHotkeys();

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) process.exitCode = 1, fail++;
}
const tick = (ms) => new Promise(r => setTimeout(r, ms));

/* ---------------- 场景 1：工作区数组 ---------------- */
console.log('---- 场景 1：wm 维护 4 个工作区 ----');
check('wm.workspaces 创建 4 个工作区', wm.workspaces.length === 4 && wm.wsCount === 4 && WS_COUNT === 4);
check('工作区标签为中文（工作区 1..4）', wm.workspaces.map(w => w.label).join(',') === '工作区 1,工作区 2,工作区 3,工作区 4');
check('初始停在当前工作区 0', wm.current === 0);

/* ---------------- 场景 2：窗口归属 ---------------- */
console.log('---- 场景 2：窗口创建归属工作区 ----');
const winA = wm.createWindow({ appId: 'wm-a', title: '窗口A' });
const winB = wm.createWindow({ appId: 'wm-b', title: '窗口B', workspace: 2 });
check('窗口创建时归属当前工作区 0', winA.workspace === 0);
check('当前工作区窗口可见（无 ws-off 隐藏类）', !winA.el.classList.contains('ws-off'));
check('显式 workspace:2 的窗口初始隐藏', winB.el.classList.contains('ws-off'));

/* ---------------- 场景 3：切换工作区 ---------------- */
console.log('---- 场景 3：切换工作区 → 可见性变化 ----');
wm.setWorkspace(2);
check('切到工作区 2：B 可见', !winB.el.classList.contains('ws-off'));
check('切到工作区 2：A 隐藏', winA.el.classList.contains('ws-off'));
check('焦点跟随目标工作区顶窗', wm.active() === winB);
wm.setWorkspace(0);
check('切回工作区 0：A 可见、B 隐藏', !winA.el.classList.contains('ws-off') && winB.el.classList.contains('ws-off'));
wm.setWorkspace(99);
check('setWorkspace(99) 越界收敛到 3', wm.current === 3);
wm.switchWorkspace(-1);
check('switchWorkspace(-1) 从 3 循环回 2（Ctrl+Alt+←）', wm.current === 2);
wm.switchWorkspace(1);
check('switchWorkspace(1) 从 2 回 3（Ctrl+Alt+→）', wm.current === 3);
wm.setWorkspace(0);

/* ---------------- 场景 4：右键菜单移动窗口 ---------------- */
console.log('---- 场景 4：窗口右键菜单 → 移动到其他工作区 ----');
/* 桩元素的 textContent 不向子节点聚合，菜单文案统一从 .ctx-label 取 */
const rowText = (c) => {
  const lbl = c.querySelector('.ctx-label');
  return (lbl && lbl.textContent) || c.textContent || '';
};
const winC = wm.createWindow({ appId: 'wm-c', title: '窗口C' });
winC.titlebar.dispatch('contextmenu', { clientX: 10, clientY: 10 });
const ctxLayer = byId.get('ctx-layer');
const rootMenu = ctxLayer.children[ctxLayer.children.length - 1];
const moveRow = (rootMenu.children || []).find(c => rowText(c).includes('移动到工作区'));
check('标题栏右键出现「移动到工作区」菜单项', !!moveRow);
moveRow.dispatch('pointerenter');
const sub = ctxLayer.children[ctxLayer.children.length - 1];
const subItems = (sub.children || []).filter(c => c.classList.contains('ctx-item'));
check('子菜单列出 4 个工作区', subItems.length === 4 && subItems.every(c => rowText(c).includes('工作区')));
const target = subItems.find(c => rowText(c) === '工作区 3');
target.dispatch('click');
await tick(20);
check('菜单点击后窗口归属工作区 2（下标）', winC.workspace === 2);
check('窗口移出当前工作区 0 后隐藏', winC.el.classList.contains('ws-off'));
wm.setWorkspace(2);
check('切到工作区 2 后移入的窗口可见', !winC.el.classList.contains('ws-off'));
wm.setWorkspace(0);

/* ---------------- 场景 5：任务栏工作区条 ---------------- */
console.log('---- 场景 5：任务栏工作区切换条 ----');
check('任务栏渲染 4 个工作区按钮', taskbar.wsEl.children.length === 4);
check('当前工作区按钮高亮（on）', taskbar.wsEl.children[0].classList.contains('on'));
taskbar.wsEl.children[2].dispatch('click');
check('点击第 3 个工作区按钮 → 切换成功', wm.current === 2);
check('高亮随切换更新', taskbar.wsEl.children[2].classList.contains('on') && !taskbar.wsEl.children[0].classList.contains('on'));
wm.setWorkspace(0);   // 还原到工作区 1，供后续会话场景使用

/* ---------------- 场景 6：会话持久化纳入工作区编号 ---------------- */
console.log('---- 场景 6：会话持久化纳入工作区编号 ----');
const fakeApp = {
  id: 'wmx-session', title: '会话测试应用', width: 500, height: 380,
  async setup(ctx) { ctx.win.body.textContent = 'session'; return {}; },
};
const proc = await processMgr.spawn(fakeApp, { from: 'test' }, { rect: { x: 40, y: 60, w: 500, h: 380 } });
const sWin = proc.windows[0];
check('spawn 后窗口归属当前工作区 0', sWin.workspace === 0);
wm.setWorkspace(2);
wm.moveToWorkspace(sWin, 1);
wm.setWorkspace(0);
processMgr._saveSession.now();
const session = settings.get('session', []);
check('会话条目写入 workspace=1', session.length === 1 && session[0].workspace === 1);
check('会话条目保留 rect/state', session[0].rect?.w === 500 && session[0].state === 'normal');
await tick(400);   // settings.set 落盘防抖 300ms
const raw = JSON.parse(await vfs.read('/system/settings.json'));
check('settings.json 持久化包含工作区编号', (raw.session || []).some(s => s.appId === 'wmx-session' && s.workspace === 1));

/* ---------------- 场景 6b：模拟重启 → 按保存的工作区还原 ---------------- */
console.log('---- 场景 6b：重启后按保存的工作区还原 ----');
processMgr._sessionPool = null;   // 重启：会话池失效重建
const savedList = settings.get('session', []);
const proc2 = await processMgr.spawn(fakeApp, savedList[0].args || {}, { rect: savedList[0].rect, state: savedList[0].state });
check('恢复的窗口还原到工作区 1', proc2.windows[0].workspace === 1);
check('恢复窗口在当前工作区（0）下隐藏', proc2.windows[0].el.classList.contains('ws-off'));
wm.setWorkspace(1);
check('切到工作区 1 后恢复窗口可见', !proc2.windows[0].el.classList.contains('ws-off'));
wm.setWorkspace(0);
const proc3 = await processMgr.spawn(fakeApp, {}, { workspace: 2 });
check('显式 opts.workspace 直接生效（落在工作区 2）', proc3.windows[0].workspace === 2);

/* ---------------- 场景 7：任务栏缩略图 ---------------- */
console.log('---- 场景 7：任务栏缩略图（悬停约 400ms 弹出 / 移开消失） ----');
wm.createWindow({ appId: 'wm-thumb', title: '缩略图窗口' });
wm.setWorkspace(0);
const fakeBtn = fakeEl('button');
fakeBtn.className = 'tb-btn tb-app';
taskbar._scheduleThumb(fakeBtn, 'wm-thumb');
await tick(500);
let pop = [...byId.get('popup-layer').children].find(c => c.classList.contains('tb-thumbs'));
check('悬停约 400ms 后弹出预览容器', !!pop);
if (pop) {
  const card = pop.querySelector('.tb-thumb');
  const holder = pop.querySelector('.thumb-scale');
  check('预览卡内含窗口 DOM 克隆（thumb-scale 容器）', !!card && !!holder);
  const cloneWin = holder ? holder.children[0] : null;
  check('克隆体保留 .win 窗口结构（DOM 克隆成立）', !!cloneWin && cloneWin.classList.contains('win'));
  check('克隆体尺寸样式按窗口 rect 内联（缩略图 780 宽）', !!cloneWin && /width:\s*780px/.test(String(cloneWin.getAttribute('style') || '')));
}
taskbar._closeThumb();
check('closeThumb 后预览移除', ![...byId.get('popup-layer').children].some(c => c.classList.contains('tb-thumbs')));
taskbar._scheduleThumb(fakeBtn, 'wm-thumb');
await tick(50);
taskbar._cancelThumb();   // 未满 400ms 即移开
await tick(500);
check('未满悬停时长即移开 → 不弹出', ![...byId.get('popup-layer').children].some(c => c.classList.contains('tb-thumbs')));

/* ---------------- 场景 8：快捷键共存（不覆盖 Ctrl+Alt+Delete） ---------------- */
console.log('---- 场景 8：快捷键共存，不覆盖 Ctrl+Alt+Delete ----');
const launched = [];
const realLaunch = registry.launch;
registry.launch = (id, ...a) => { launched.push(id); return Promise.resolve(null); };
function fireKey(key, mods = {}) {
  const ev = {
    key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, repeat: false,
    preventDefault() { }, stopPropagation() { }, stopImmediatePropagation() { },
    target: document.body, ...mods,
  };
  for (const [t, fn] of keyHandlers) if (t === 'keydown') fn(ev);
}
wm.setWorkspace(0);
fireKey('Delete', { ctrlKey: true, altKey: true });
await tick(30);
check('Ctrl+Alt+Delete 仍注册并拉起任务管理器', launched.includes('taskmgr'));
const before = wm.current;
fireKey('ArrowRight', { ctrlKey: true, altKey: true });
check('Ctrl+Alt+→ 切到下一工作区', wm.current === (before + 1) % wm.wsCount);
fireKey('4', { ctrlKey: true, altKey: true });
check('Ctrl+Alt+4 直达工作区 4', wm.current === 3);
registry.launch = realLaunch;

/* ---------------- 场景 9：清理链路 ---------------- */
console.log('---- 场景 9：关闭窗口后会话收敛 ----');
for (const p of [proc, proc2, proc3]) { try { processMgr.kill(p.pid); } catch { } }
await tick(700);
check('窗口全部关闭后会话为空', settings.get('session', []).length === 0);

const errs = errors.filter(Boolean);
if (errs.length) {
  console.log(`FAIL 异步错误 ${errs.length} 项`);
  errs.slice(0, 3).forEach(e => console.log('  ', String(e).split('\n').slice(0, 3).join('\n    ')));
  fail++;
}

console.log(fail === 0 ? '\nWM 测试全部通过（工作区 + 任务栏条 + 缩略图 + 会话恢复 + 快捷键共存）' : `\n${fail} 项失败`);
process.exit(fail === 0 && errs.length === 0 ? 0 : 1);
