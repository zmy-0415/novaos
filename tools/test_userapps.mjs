/* /apps 用户应用动态加载 专项测试（Node 内存 IndexedDB + data: URL import） */
import { EventEmitter } from 'node:events';

/* ---- 浏览器环境桩（同 test_backup_lock.mjs） ---- */
function fakeEl(tag = 'div') {
  const el = {
    tagName: String(tag).toUpperCase(), nodeType: 1, children: [], parentNode: null,
    className: '', innerHTML: '', textContent: '', value: '', hidden: false, disabled: false,
    dataset: {}, tabIndex: 0, draggable: false,
    style: new Proxy({ setProperty() { }, removeProperty() { }, getPropertyValue() { return ''; } }, { get(t, k) { if (k in t) return t[k]; return ''; }, set(t, k, v) { t[k] = v; return true; } }),
    classList: { add() { }, remove() { }, toggle() { }, contains() { return false; } },
    addEventListener() { }, removeEventListener() { },
    append(...cs) { for (const c of cs.flat(Infinity)) if (c) { c.parentNode = el; el.children.push(c); } },
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    remove() { }, removeChild() { }, querySelector() { return null; }, querySelectorAll() { return []; },
    setAttribute() { }, getAttribute() { return null; }, closest() { return null; }, contains() { return false; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    focus() { }, click() { }, select() { }, scrollIntoView() { },
    getContext() { return new Proxy({}, { get: () => () => { } }); },
    get firstChild() { return el.children[0] || null; },
  };
  return el;
}
globalThis.document = {
  getElementById: () => fakeEl('div'), querySelector: () => null, querySelectorAll: () => [],
  createElement: (t) => fakeEl(t), createTextNode: (t) => ({ nodeType: 3, textContent: t }),
  addEventListener() { }, removeEventListener() { },
  documentElement: fakeEl('html'), body: fakeEl('body'), head: fakeEl('head'),
  title: '', activeElement: null, visibilityState: 'visible',
};
globalThis.window = globalThis;
globalThis.addEventListener = () => { };
globalThis.removeEventListener = () => { };
globalThis.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);
globalThis.cancelAnimationFrame = () => { };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test' }, configurable: true, writable: true });
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
globalThis.location = { href: 'http://127.0.0.1:8137/', reload() { }, origin: 'http://127.0.0.1:8137' };
globalThis.history = { pushState() { }, replaceState() { } };
globalThis.innerWidth = 1280; globalThis.innerHeight = 800;

const idbData = { nodes: new Map(), kv: {} };
function fakeRequest(getValue) {
  const rq = { result: undefined, error: null, onsuccess: null, onerror: null };
  queueMicrotask(() => { try { rq.result = getValue(); rq.onsuccess && rq.onsuccess(); } catch (e) { rq.error = e; rq.onerror && rq.onerror(); } });
  return rq;
}
globalThis.indexedDB = {
  open() {
    const rq = { result: null, onsuccess: null, onerror: null };
    const conn = {
      objectStoreNames: { contains: () => true },
      createObjectStore() { return { createIndex() { } }; },
      transaction() {
        const stores = {
          nodes: {
            get: (k) => fakeRequest(() => idbData.nodes.get(k)),
            getAll: () => fakeRequest(() => [...idbData.nodes.values()]),
            put: (v) => { idbData.nodes.set(v.id, v); return fakeRequest(() => v.id); },
            delete: (k) => { idbData.nodes.delete(k); return fakeRequest(() => undefined); },
            clear: () => { idbData.nodes.clear(); return fakeRequest(() => undefined); },
            createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
          },
          kv: {
            get: (k) => fakeRequest(() => (idbData.kv[k] ?? {}).v),
            getAllKeys: () => fakeRequest(() => Object.keys(idbData.kv)),
            clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); },
            put: (v, k) => { idbData.kv[k] = { v }; return fakeRequest(() => k); },
            delete: (k) => { delete idbData.kv[k]; return fakeRequest(() => undefined); },
            clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); },
            createIndex() { }, index() { return { getAll() { return fakeRequest(() => []); } }; },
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
globalThis.navigator.storage = { estimate: async () => ({ usage: 0, quota: 0 }), persist: async () => true, persisted: async () => true };
Object.defineProperty(globalThis, 'crypto', { value: { subtle: { digest: async () => new ArrayBuffer(32) } }, configurable: true, writable: true });
function param() { const o = { value: 0 }; o.setValueAtTime = () => o; o.linearRampToValueAtTime = () => o; o.exponentialRampToValueAtTime = () => o; return o; }
globalThis.AudioContext = class {
  constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
  resume() { return Promise.resolve(); }
  createGain() { return { gain: param(), connect() { }, disconnect() { } }; }
  createOscillator() { return { type: '', frequency: param(), connect() { }, start() { }, stop() { } }; }
  createBufferSource() { return { connect() { }, start() { }, stop() { } }; }
  createMediaElementSource() { return { connect() { } }; }
  createBuffer() { return { getChannelData: () => new Float32Array(8) }; }
};
globalThis.Audio = class { constructor() { this.volume = 1; } play() { return Promise.resolve(); } pause() { } };

/* ipc.emit 桩（sys/vfs-change 通过它广播）——kernel/ipc 的桩环境本身可用则无需替换 */

/* ---------------- 开始测试 ---------------- */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();
const { registry } = await import('../src/system/services/apps.js');
registry.init();

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) process.exitCode = 1, fail++;
}

const before = registry.list().length;

/* 场景 1：写入合法用户应用 → 即时安装（vfs-change 防抖 800ms） */
await vfs.ensureDir('/apps');
await vfs.write('/apps/计算器pro.js', `export default {
  id: 'calc-pro', title: '计算器 Pro', width: 300, height: 400,
  setup(ctx) { const { win } = ctx; win.body.textContent = 'demo'; return { destroy() {} }; },
}`);
await new Promise(r => setTimeout(r, 1000));
check('用户应用：写入 /apps 后自动安装', !!registry.get('calc-pro') && registry.list().length === before + 1);

/* 场景 2：更新文件内容 → 重新加载（revision 变化） */
await vfs.write('/apps/计算器pro.js', `export default {
  id: 'calc-pro', title: '计算器 Pro v2', width: 320, height: 420,
  setup(ctx) { const { win } = ctx; win.body.textContent = 'v2'; return { destroy() {} }; },
}`);
await new Promise(r => setTimeout(r, 1000));
check('用户应用：文件更新后重载（替换）', registry.get('calc-pro')?.title === '计算器 Pro v2');
check('用户应用：数量不因更新而增加', registry.list().length === before + 1);

/* 场景 3：与内置应用 id 冲突 → 跳过且不影响内置 */
await vfs.write('/apps/坏应用.js', `export default { id: 'explorer', title: '冒牌资源管理器', setup(ctx) {} }`);
await new Promise(r => setTimeout(r, 1000));
check('用户应用：id 冲突被拒绝，内置不受影响', registry.get('explorer')?.title === '文件资源管理器' && !!registry.get('calc-pro'));

/* 场景 4：非法模块（无 default）→ 加载失败但不影响其他应用 */
await vfs.write('/apps/坏文件.js', `throw new Error('语法都懒得装'); `);
await new Promise(r => setTimeout(r, 1000));
check('用户应用：非法文件被安全跳过', registry.get('calc-pro') && !!registry.get('explorer'));

/* 场景 5：删除文件 → 应用注销（手动重扫；事件防抖路径已在场景 1/2 隐式验证） */
await vfs.rm('/apps/计算器pro.js', { toTrash: false });
check('前置：文件已从 /apps 删除', !vfs.stat('/apps/计算器pro.js'));
await registry.loadUserApps();
check('用户应用：删除文件后自动注销', !registry.get('calc-pro'));

/* 场景 5b：rescan() 也必须识别删除（曾经先清映射导致幽灵应用） */
await vfs.write('/apps/临时重扫.js', `export default { id: 'rescan-tmp', title: '重扫临时', setup() { return {}; } };`);
await registry.rescan();
check('rescan：新文件被登记', !!registry.get('rescan-tmp'));
await vfs.rm('/apps/临时重扫.js', { toTrash: false });
await registry.rescan();
check('rescan：删除文件后幽灵应用被注销', !registry.get('rescan-tmp'));

/* 场景 6：seed 的示例番茄钟应用可被加载 */
const { seedFirstRun } = await import('../src/system/shell/seed.js');
await seedFirstRun();
await registry.loadUserApps();
check('用户应用：seed 示例（番茄钟）可安装', registry.get('pomodoro')?.title === '番茄钟');

console.log(fail === 0 ? '\nUSER-APPS 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
