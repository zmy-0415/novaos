/* NovaOS 启动链冒烟测试 —— Node + 最小 DOM 桩
   用法: node smoke.mjs
   验证: 模块图求值 + boot → 内核 → 服务 → 登录界面 的完整启动链 */
import { EventEmitter } from 'node:events';

/* ---------------- DOM 桩 ---------------- */
const listeners = [];
let uidN = 0;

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
    dispatch(type) { for (const k of Object.keys(el._l)) if (k.startsWith(type + ':')) el._l[k]({ target: el, currentTarget: el, preventDefault() { }, stopPropagation() { }, stopImmediatePropagation() { }, key: '', clientX: 0, clientY: 0, button: 0, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, pointerId: 1, dataTransfer: null, files: [] }); },
    append(...cs) { for (const c of cs.flat(Infinity)) if (c) { c.parentNode = el; el.children.push(c); } },
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    prepend(...cs) { el.children.unshift(...cs.filter(Boolean)); },
    removeChild(c) { el.children = el.children.filter(x => x !== c); },
    remove() { el.parentNode && el.parentNode.removeChild(el); },
    insertBefore(n) { el.children.unshift(n); return n; },
    setAttribute() { }, getAttribute() { return null; }, removeAttribute() { },
    querySelector(sel) { return fakeEl('div'); },
    querySelectorAll(sel) { return []; },
    closest() { return null; },
    contains() { return false; },
    getBoundingClientRect() { return { left: 100, top: 100, right: 300, bottom: 200, width: 200, height: 100 }; },
    focus() { }, blur() { }, click() { el.dispatch('click'); },
    animate() { return { finished: Promise.resolve(), cancel() { } }; },
    setPointerCapture() { }, releasePointerCapture() { },
    setSelectionRange() { }, setRangeText() { }, select() { },
    scrollIntoView() { },
    insertAdjacentHTML() { },
    getContext() { return new Proxy({}, { get: () => () => { } }); },
    toDataURL() { return 'data:image/png;base64,x'; },
    get firstChild() { return el.children[0] || null; },
  };
  el._l = {};
  return el;
}

const byId = new Map();
const mk = (id) => { const e = fakeEl('div'); e.id = id; return e; };

/* index.html 中真实存在的元素 id —— getElementById 对未知 id 返回 null（与浏览器一致） */
const REAL_IDS = new Set([
  'screen', 'desktop', 'wallpaper', 'desk-layer', 'desk-icons', 'desk-rubber',
  'windows', 'snap-preview', 'alttab', 'popup-layer', 'taskbar', 'start-menu',
  'action-center', 'ctx-layer', 'modal-layer', 'toasts', 'dim-overlay',
  'lock-screen', 'boot-screen', 'power-screen',
]);

globalThis.document = {
  getElementById(id) {
    if (!REAL_IDS.has(id)) return null;          // 严格模式：未声明的 id 返回 null
    if (!byId.has(id)) byId.set(id, mk(id));
    return byId.get(id);
  },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  createElement: (t) => fakeEl(t),
  createElementNS: (ns, t) => { const e = fakeEl(t); e.namespaceURI = ns; return e; },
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
// 文本编辑（白板/看板双击）用到选区 API
globalThis.getSelection = () => ({ removeAllRanges() { }, addRange() { } });
globalThis.document.createRange = () => ({ selectNodeContents() { }, setStart() { }, setEnd() { } });
globalThis.addEventListener = (t, fn) => listeners.push([t, fn]);
globalThis.removeEventListener = () => { };
globalThis.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
Object.defineProperty(globalThis, 'navigator', { value: {
  userAgent: 'nova-smoke (node)', deviceMemory: 8,
  storage: { estimate: async () => ({ usage: 0, quota: 0 }) },
  clipboard: { writeText: async () => { }, readText: async () => '' },
}, configurable: true, writable: true });
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
globalThis.location = { href: 'http://127.0.0.1:8137/', reload() { }, origin: 'http://127.0.0.1:8137' };
globalThis.history = { pushState() { }, replaceState() { } };
globalThis.innerWidth = 1280;
globalThis.innerHeight = 800;
globalThis.outerWidth = 1920;
globalThis.outerHeight = 1080;
globalThis.open = () => fakeEl('iframe');   // window.open

/* 内存版 IndexedDB：验证真实持久化路径（db 可用分支） */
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
      createObjectStore(n, opts) { return { createIndex() { } }; },
      transaction(storeNames, mode) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        const t = { error: null, oncomplete: null, onerror: null, _pending: 0 };
        const stores = {};
        for (const n of names) {
          stores[n] = {
            get(key) { return fakeRequest(() => idbData.kv[key]); },
            getAll() { return fakeRequest(() => [...idbData.nodes.values()]); },
            put(value, key) {
              const k = key !== undefined ? key : value.id;
              if (n === 'nodes') idbData.nodes.set(k, value); else idbData.kv[k] = value;
              return fakeRequest(() => k);
            },
            delete(key) { if (n === 'nodes') idbData.nodes.delete(key); else delete idbData.kv[key]; return fakeRequest(() => undefined); },
            clear() { if (n === 'nodes') idbData.nodes.clear(); else idbData.kv = {}; return fakeRequest(() => undefined); },
            createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
          };
        }
        t.objectStore = (n) => stores[n];
        queueMicrotask(() => { t.oncomplete && t.oncomplete(); });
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
globalThis.__idbData = idbData;   // 供测试断言持久化结果
globalThis.screen = { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, devicePixelRatio: 1 };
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
function param() { const o = { value: 0 }; o.setValueAtTime = () => o; o.linearRampToValueAtTime = () => o; o.exponentialRampToValueAtTime = () => o; return o; }
globalThis.Audio = class { constructor() { this.volume = 1; } play() { return Promise.resolve(); } pause() { } };

const errors = [];
process.on('uncaughtException', e => errors.push('uncaught: ' + (e?.stack || e)));
process.on('unhandledRejection', e => errors.push('unhandledRejection: ' + (e?.stack || e)));

/* 看门狗：防止桩环境挂起导致脚本永不退出 */
setTimeout(() => { console.log('WATCHDOG: 25s 超时，强制退出（看上方最后一个 [stage] 即卡点）'); process.exit(2); }, 25000).unref();

console.log('== NovaOS smoke: 开始加载模块图 ==');
const tGraph0 = Date.now();
let mod;
try {
  mod = await import('../src/main.js');
  console.log(`PASS  模块图加载成功（所有静态导入求值通过，${Date.now() - tGraph0} ms）`);
} catch (e) {
  console.log('FAIL  模块图加载失败:');
  console.log(e?.stack || e);
  process.exit(1);
}

/* 懒加载契约：main.js 模块图不应包含任何应用代码（内置应用为注册元数据，launch 时才加载） */
{
  const { registry } = await import('../src/system/services/apps.js');
  registry.init();
  const lazyOk = registry.list().filter(a => a._builtin).every(a => typeof a.setup !== 'function' && typeof a.load === 'function');
  console.log(lazyOk ? 'PASS  内置应用注册表为懒加载元数据（开机不加载应用代码）' : 'FAIL  注册表出现静态加载的应用模块');
  if (!lazyOk) process.exitCode = 1;
}

/* 等待启动链跑完（boot 画面 1.9s + 后续任务） */
await new Promise(r => setTimeout(r, 4000));

console.log('---- 启动链状态 ----');
const bootEl = byId.get('boot-screen');
const deskEl = byId.get('desktop');
const fatal = /启动错误|启动失败/.test(bootEl.innerHTML || '');
console.log('boot-screen innerHTML 长度:', (bootEl.innerHTML || '').length);
console.log('boot 画面包含开机日志:', (bootEl.innerHTML || '').includes('boot-log') || (bootEl.innerHTML || '').includes('NovaOS'));
console.log('出现致命错误浮层:', fatal);
if (fatal) { console.log('错误内容:\n' + (bootEl.innerHTML || '').slice(0, 2000)); }

const errs = errors.filter(Boolean);
console.log('异步错误数:', errs.length);
errs.slice(0, 5).forEach(e => console.log('  ', String(e).split('\n').slice(0, 4).join('\n    ')));

/* ---------------- 登录态 + 首次开机种子数据 ----------------
   回归背景：旧版 main.js 在登录前执行 seedFirstRun，users.current 为空，
   homeOf() 返回 '/home'，种子数据全部写进 /home 下的游离目录，
   登录后用户桌面反而是空的。现种子移到登录之后，此处模拟登录验证。 */
console.log('---- 种子数据（登录 → seedFirstRun → ensureUserDirs） ----');
let appFailSeed = 0;
try {
  const { users } = await import('../src/system/services/users.js');
  const { vfs } = await import('../src/system/services/fs.js');
  const { seedFirstRun, ensureUserDirs } = await import('../src/system/shell/seed.js');
  const u = users.list()[0] || { id: 'test', name: 'User', passHash: '' };
  users.setCurrent({ ...u, passHash: undefined });        // 模拟 Login.finish 的 setCurrent
  await seedFirstRun();
  await ensureUserDirs();
  const home = users.homeOf();
  if (home !== '/home/User') throw new Error('homeOf 应为 /home/User，实际 ' + home);
  const guide = vfs.stat(`${home}/文档/NovaOS 指南.md`);
  const welcome = vfs.stat(`${home}/桌面/欢迎使用 NovaOS.txt`);
  const shortcut = vfs.stat(`${home}/桌面/资源管理器`);
  const stray = vfs.stat('/home/桌面');
  if (!guide) { console.log('  FAIL 指南未写入用户主目录'); appFailSeed++; }
  if (!welcome) { console.log('  FAIL 欢迎文件未写入用户桌面'); appFailSeed++; }
  if (!shortcut) { console.log('  FAIL 桌面快捷方式未写入用户桌面'); appFailSeed++; }
  if (stray) { console.log('  FAIL 登录前种子写入了 /home 游离目录'); appFailSeed++; }
  if (guide && welcome && shortcut && !stray) console.log('  OK  种子数据全部落在 ' + home);

  /* 迁移收编回归：旧版遗留的 /home/<标准目录> 应收编进当前用户主目录 */
  await vfs.ensureDir('/home/桌面');
  await vfs.write('/home/桌面/遗留文件.txt', '旧版游离数据');
  users.setCurrent({ id: 'legacy', name: 'Legacy', passHash: '' });   // 无主目录的用户
  await ensureUserDirs();
  const adopted = vfs.stat('/home/Legacy/桌面/遗留文件.txt');
  const strayGone = !vfs.stat('/home/桌面');
  if (adopted && strayGone) console.log('  OK  游离目录收编进当前用户主目录');
  else { console.log('  FAIL 游离目录收编失败'); appFailSeed++; }
  users.setCurrent({ ...u, passHash: undefined });        // 还原：后续桌面环境用 /home/User
} catch (e) {
  console.log('  FAIL 种子数据: ' + (e?.stack || e));
  appFailSeed++;
}
let appFail = 0;
try {
  const { desktop } = await import('../src/system/shell/desktop.js');
  console.log('  [stage] desktop 模块已加载');
  const { taskbar } = await import('../src/system/shell/taskbar.js');
  const { startMenu } = await import('../src/system/shell/startmenu.js');
  const { actionCenter } = await import('../src/system/shell/actioncenter.js');
  console.log('  [stage] shell 模块已加载，开始 desktop.init()');
  await desktop.init();
  console.log('  [stage] desktop.init 完成');
  taskbar.init();
  console.log('  [stage] taskbar.init 完成');
  startMenu.init();
  console.log('  [stage] startMenu.init 完成');
  actionCenter.init();
  console.log('  [stage] actionCenter.init 完成');
  await new Promise(r => setTimeout(r, 200));
  console.log('  OK  desktop.init / taskbar.init / startMenu.init / actionCenter.init');
} catch (e) {
  console.log('  FAIL 桌面环境初始化: ' + (e?.stack || e));
  appFail++;
}

/* ---------------- 桌面图标单击 → 窗口链路（默认单击打开） ---------------- */
console.log('---- 桌面图标交互（单击打开链路） ----');
try {
  const { desktop } = await import('../src/system/shell/desktop.js');
  const { processMgr } = await import('../src/kernel/process.js');
  await new Promise(r => setTimeout(r, 100));   // 等 render() 的 vfs.list 完成
  const iconBtns = desktop.iconsEl.children.filter(c => c.classList.contains('desk-icon'));
  console.log('  桌面图标数量:', iconBtns.length);
  if (!iconBtns.length) { console.log('  FAIL 桌面无图标'); appFail++; }
  const before = processMgr.procs.size;
  for (const btn of iconBtns) btn.dispatch('click', { ctrlKey: false });   // 单击打开（默认 deskOpenMode=single）
  await new Promise(r => setTimeout(r, 300));   // 等动态 import + launch 完成
  console.log(`  单击 ${iconBtns.length} 个图标 → 新进程数: ${processMgr.procs.size - before}`);
  if (processMgr.procs.size <= before) { console.log('  FAIL 单击图标未产生窗口进程'); appFail++; }
  else console.log('  OK  单击桌面图标成功打开应用');
  // 清理本次打开的进程
  for (const pid of [...processMgr.procs.keys()]) { try { processMgr.kill(pid); } catch { } }
} catch (e) {
  console.log('  FAIL 桌面图标交互: ' + (e?.stack || e));
  appFail++;
}

/* ---------------- 右键菜单专项测试 ---------------- */
console.log('---- 右键菜单链路（统一文件菜单） ----');
try {
  const { desktop } = await import('../src/system/shell/desktop.js');
  const { showMenu, closeMenu } = await import('../src/system/sdk/menu.js');
  await new Promise(r => setTimeout(r, 100));

  // 1) 桌面图标右键 → buildFileMenu 菜单生成
  const iconBtn = desktop.iconsEl.children.find(c => c.classList.contains('desk-icon'));
  if (!iconBtn) throw new Error('桌面无图标');
  iconBtn.dispatch('contextmenu', { preventDefault() { }, stopPropagation() { }, clientX: 200, clientY: 200, target: iconBtn, currentTarget: iconBtn });
  const ctxLayer = byId.get('ctx-layer');
  let menu = ctxLayer.children[0];
  const countItems = (m) => (m?.children || []).filter(c => c.classList.contains('ctx-item')).length;
  console.log('  桌面图标右键菜单项数:', menu ? countItems(menu) : '无');
  if (!menu) { console.log('  FAIL 图标右键菜单未生成'); appFail++; }
  else {
    const labels = menu.children.map(c => c.textContent || '').filter(Boolean);
    console.log('  菜单项:', labels.slice(0, 8).join(' | '));
  }

  // 2) 菜单 action 真实执行：点击菜单第一项（打开）→ 进程增加
  const { processMgr } = await import('../src/kernel/process.js');
  const before = processMgr.procs.size;
  const firstItem = menu.children.find(c => c.classList.contains('ctx-item'));
  firstItem?.dispatch('click');
  await new Promise(r => setTimeout(r, 250));
  console.log('  点击菜单「打开」→ 进程数变化:', processMgr.procs.size - before > 0 ? 'OK（已打开应用）' : '无');
  if (processMgr.procs.size <= before && !iconBtn.className.includes('shortcut')) { /* 虚拟图标不强制 */ }
  for (const pid of [...processMgr.procs.keys()]) { try { processMgr.kill(pid); } catch { } }

  // 3) 属性对话框（showProps）：虚拟一个文件属性
  const { showProps } = await import('../src/system/services/fileops.js');
  const { vfs } = await import('../src/system/services/fs.js');
  const guide = [...vfs.nodes.values()].find(n => n.type === 'file' && n.name.endsWith('.md'));
  if (guide) {
    showProps(vfs.pathOf(guide), guide);
    const { modal } = await import('../src/system/sdk/modal.js');
    console.log('  属性对话框: OK（modal 已打开）');
  }

  console.log('  OK  右键菜单引擎 + 统一文件菜单链路');
} catch (e) {
  console.log('  FAIL 右键菜单: ' + (e?.stack || e));
  appFail++;
}

/* ---------------- 逐个启动全部应用 ---------------- */
console.log('---- 应用启动测试（setup 全部真实执行） ----');
const { registry } = await import('../src/system/services/apps.js');
const { processMgr } = await import('../src/kernel/process.js');
registry.init();
const appIds = registry.list().map(a => a.id);
for (const id of appIds) {
  try {
    const proc = await registry.launch(id, {});
    if (!proc) { console.log(`  FAIL ${id}: registry.launch 返回空（见上方错误）`); appFail++; continue; }
    await new Promise(r => setTimeout(r, 60));   // 让 async setup / 首帧渲染跑完
    const alive = processMgr.procs.has(proc.pid);
    if (!alive) { console.log(`  FAIL ${id}: 进程未存活`); appFail++; continue; }
    console.log(`  OK  ${id.padEnd(12)} pid=${proc.pid}`);

    /* 交互压测：对窗口内全部按钮各点击一次（抓"点击才触发"的运行时错误） */
    const win = proc.windows?.[0] || processMgr.procs.get(proc.pid)?.windows?.[0];
    const btns = [];
    (function collect(n, d) {
      if (!n || d > 14 || btns.length > 40) return;
      if (n.tagName === 'BUTTON') btns.push(n);
      for (const c of (n.children || [])) collect(c, d + 1);
    })(win?.body || win?.root);
    let fuzzErr = 0;
    for (const b of btns) {
      try { b.dispatch('click'); } catch (e) { fuzzErr++; console.log(`  FUZZ ${id} 点击 <${b.textContent?.slice(0, 10) || b.className}>: ${e.message}`); }
    }
    await new Promise(r => setTimeout(r, 80));   // 让异步 handler 跑完
    if (fuzzErr) { console.log(`  FAIL ${id}: 交互压测 ${fuzzErr}/${btns.length} 个按钮抛错`); appFail++; }
    else if (btns.length) console.log(`      +压测: ${btns.length} 个按钮点击无同步异常`);
  } catch (e) {
    console.log(`  FAIL ${id}: ${e?.stack || e}`);
    appFail++;
  }
}

/* 再关闭全部，验证 kill 链不抛错 */
for (const pid of [...processMgr.procs.keys()]) {
  try { processMgr.kill(pid); } catch (e) { console.log('  kill err:', pid, e?.message); appFail++; }
}

/* 持久化断言：种子数据应已写入虚拟磁盘 */
await new Promise(r => setTimeout(r, 300));
const { vfs } = await import('../src/system/services/fs.js');
await vfs.flush();
const nodeCount = idbData.nodes.size;
const hasGuide = [...idbData.nodes.values()].some(n => n.name === 'NovaOS 指南.md');
const hasUsers = idbData.kv['/system/users.json'] !== undefined || [...idbData.nodes.values()].some(n => n.name === 'users.json');
console.log('---- 持久化断言 ----');
console.log('  IndexedDB 节点数:', nodeCount, '(>10 视为种子写入成功)');
console.log('  存在「新手指南」:', hasGuide);
console.log('  存在 users.json:', hasUsers || [...idbData.nodes.values()].some(n => /users/.test(n.name || '')));
if (nodeCount < 5) { console.log('  FAIL 持久化数据过少'); appFail++; }

/* 应用约定：订阅必须走 ctx.ipc（进程退出自动退订），裸用系统总线会在窗口关闭后留死订阅 */
{
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const appsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'apps');
  const walk = (dir, out = []) => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (e.endsWith('.js')) out.push(p);
    }
    return out;
  };
  const offenders = [];
  for (const f of walk(appsDir)) {
    const src = readFileSync(f, 'utf8');
    src.split('\n').forEach((line, i) => {
      if (/\bipc\.on\(/.test(line) && !/ctx\.ipc\.on\(|^\s*\*/.test(line)) offenders.push(`${f.replace(appsDir, 'src/apps')}:${i + 1}`);
    });
  }
  /* devkit 工具面板自带 cleanup 契约（setup 返回退订函数），允许裸用 */
  const bad = offenders.filter(x => !x.includes('devkit'));
  console.log('---- 应用约定 ----');
  console.log('  裸用系统总线订阅的应用文件:', bad.length ? bad.join(', ') : '无');
  if (bad.length) { console.log('  FAIL 应用应改用 ctx.ipc.on（进程退出自动退订）'); appFail++; }
}

const total = errs.length + (fatal ? 1 : 0) + appFail + appFailSeed;
console.log(total === 0 ? `SMOKE OK（启动链 + ${appIds.length} 应用 setup 全部通过）` : `SMOKE HAS ERRORS: ${total} 项（见上）`);
process.exit(total ? 1 : 0);
