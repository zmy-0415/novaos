/* 定时任务服务 专项测试：cron 校验 / 到点触发 / 幂等 / 补发 / 归属隔离 / tablock 协同
 * 运行: node tools/test_scheduler.mjs
 */
import { createHash } from 'node:crypto';

/* ---------------- 浏览器环境桩（同 test_userapps.mjs） ---------------- */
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
Object.defineProperty(globalThis, 'crypto', { value: {
  getRandomValues: (arr) => { const b = randomBytes(arr.byteLength); arr.set(b); return arr; },
  subtle: { digest: async () => new ArrayBuffer(32) },
}, configurable: true, writable: true });
function param() { const o = { value: 0 }; o.setValueAtTime = () => o; o.linearRampToValueAtTime = () => o; o.exponentialRampToValueAtTime = () => o; return o; }
globalThis.AudioContext = class {
  constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
  resume() { return Promise.resolve(); }
  createGain() { return { gain: param(), connect() { }, disconnect() { } }; }
  createOscillator() { return { type: '', frequency: param(), connect() { }, start() { }, stop() { } }; }
};
globalThis.Audio = class { constructor() { this.volume = 1; } play() { return Promise.resolve(); } pause() { } };
import { randomBytes } from 'node:crypto';

/* ---------------- 测试开始 ---------------- */
let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { fail++; process.exitCode = 1; }
}

const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();
const { users } = await import('../src/system/services/users.js');
await users.init();
await users.setCurrent(users.users[0]);
const ME = users.currentUser().name;
const { tabLock } = await import('../src/system/services/tablock.js');
const { scheduler, TASK_TYPES } = await import('../src/system/services/scheduler.js');

check('TASK_TYPES 覆盖四种任务类型', ['notify', 'open', 'command', 'backup'].every(t => TASK_TYPES[t]));

/* 获取存储锁（模拟持锁标签）：未持锁时 tick 必须空转 */
await vfs.ensureDir('/system');
const lock = await tabLock.acquire();
check('测试环境拿到 tabLock（模拟持锁标签）', lock.acquired === true);

await scheduler.init();

/* 1. cron 校验 */
check('validate 拒绝非法表达式', scheduler.validate('bad').ok === false && scheduler.validate('60 * * * *').ok === false);
check('validate 接受标准表达式', scheduler.validate('*/5 9-17 * * 1-5').ok === true);

/* 2. add / list / 持久化 */
const t1 = await scheduler.add({ cron: '*/1 * * * *', type: 'notify', payload: { title: '喝水提醒', body: '记得喝水' } });
check('add 返回任务描述（含下次触发时间）', t1.id && t1.cron === '*/1 * * * *' && typeof t1.next === 'number');
check('任务归属当前用户', t1.owner === ME);
check('cron.json 已持久化', await vfs.exists('/system/cron.json'));
check('list 返回 1 条', scheduler.list().length === 1);

let threw = null;
try { await scheduler.add({ cron: '非法', type: 'notify' }); } catch (e) { threw = e; }
check('add 非法表达式抛错', threw && /无效/.test(threw.message));
threw = null;
try { await scheduler.add({ cron: '*/1 * * * *', type: 'nonsense' }); } catch (e) { threw = e; }
check('add 未知类型抛错', threw && /未知任务类型/.test(threw.message));

/* 3. tick 到点触发（notify）→ 同一分钟内重复 tick 不重复触发 */
const { notify } = await import('../src/system/services/notify.js');
notify.items = [];
/* 对齐到整分钟：否则 "+61s" 与 "+62s" 可能跨分钟边界，
 * "同一分钟不重复触发" 会偶发失败（与实现无关的测试抖动） */
const minute0 = Math.floor(Date.now() / 60000) * 60000;
await scheduler.tick(minute0 + 61000);   // 跨过下一个分钟边界
const firstFire = notify.items.filter(i => i.title === '喝水提醒').length;
check('到期任务触发了一次通知', firstFire === 1);
check('通知来源为「定时任务」', notify.items[0]?.source === '定时任务');
await scheduler.tick(minute0 + 62000);   // 同一分钟内再 tick
check('同一分钟重复 tick 不重复触发', notify.items.filter(i => i.title === '喝水提醒').length === 1);
await scheduler.tick(minute0 + 121000);  // 下一分钟
check('下一个分钟再次触发', notify.items.filter(i => i.title === '喝水提醒').length === 2);

/* 4. 未持锁标签不触发（多标签只触发一次的关键） */
tabLock.acquired = false;
notify.items = [];
await scheduler.tick(minute0 + 181000);
check('未持锁标签不触发任何任务', notify.items.length === 0);
tabLock.acquired = true;

/* 5. 归属隔离：其他用户的任务对我不触发 */
const tOther = { id: 'cr-other', name: '别人的任务', cron: '*/1 * * * *', type: 'notify', payload: { title: '别人的' }, owner: '别人', createdAt: minute0, lastFired: 0 };
scheduler.tasks.push(tOther);
await scheduler.tick(minute0 + 241000);
check('他人任务不对我触发', !notify.items.some(i => i.title === '别人的'));
scheduler.tasks = scheduler.tasks.filter(t => t.id !== 'cr-other');

/* 6. catch-up：lastFired 落后且在容忍窗口内 → 补发一次；超过窗口 → 跳过并推进游标 */
{
  const t = { id: 'cr-catchup', name: '补发任务', cron: '*/1 * * * *', type: 'notify', payload: { title: '补发' }, owner: ME, createdAt: minute0, lastFired: 0 };
  scheduler.tasks = [t];
  notify.items = [];
  const late = minute0 + 4 * 60000;   // 错过 3 个分钟点（< 10 分钟窗口）
  await scheduler.tick(late);
  check('错过未超窗的任务补发一次（仅一次）', notify.items.filter(i => i.title === '补发').length === 1);
  check('补发后 lastFired 推进', t.lastFired === late);

  const t2 = { id: 'cr-stale', name: '过期任务', cron: '*/1 * * * *', type: 'notify', payload: { title: '过期' }, owner: ME, createdAt: minute0 - 60 * 60000, lastFired: 0 };
  scheduler.tasks = [t2];
  notify.items = [];
  await scheduler.tick(minute0 + 90 * 60000);   // 距可执行点已超过 10 分钟
  check('错过超过容忍窗口的任务被跳过', notify.items.length === 0 && t2.lastFired === minute0 + 90 * 60000);
}

/* 7. backup 类型：到点产生快照文件 */
{
  const t = await scheduler.add({ cron: '*/1 * * * *', type: 'backup', payload: {} });
  const before = (await vfs.list('/system/backups').catch(() => [])).length;
  await scheduler.tick(Date.now() + 61000);
  const after = (await vfs.list('/system/backups').catch(() => [])).length;
  check('backup 任务到点产生系统快照', after >= before && after > 0);
}

/* 8. 持久化 round-trip：清内存重新加载，任务仍在 */
{
  const count = scheduler.tasks.length;
  scheduler.tasks = [];
  await scheduler._load();
  check('重启后任务仍在（/system/cron.json 持久化）', scheduler.tasks.length === count && scheduler.tasks.some(t => t.type === 'notify'));
}

/* 9. rm / runNow */
{
  const bk = scheduler.tasks.find(t => t.type === 'backup');
  await scheduler.remove(bk.id);
  check('remove 删除任务', !scheduler.tasks.some(t => t.id === bk.id));
  threw = null;
  try { await scheduler.remove('no-such-id'); } catch (e) { threw = e; }
  check('remove 不存在的 id 抛错', threw && /不存在/.test(threw.message));
  /* runNow：notify 任务手动触发 */
  const tn = scheduler.tasks.find(t => t.type === 'notify') || await scheduler.add({ cron: '*/1 * * * *', type: 'notify', payload: { title: '手动' } });
  notify.items = [];
  await scheduler.runNow(tn.id);
  check('runNow 立即触发一次', notify.items.length > 0 && tn.lastFired > 0);
}

/* 10. 归属校验：cron.json 全盘可读，id 泄露后也不能跨用户删除/触发 */
{
  scheduler.tasks.push({ id: 'cr-foreign', name: '他人任务', cron: '*/1 * * * *', type: 'notify', payload: { title: '他人' }, owner: '别人', createdAt: Date.now(), lastFired: 0 });
  let e1 = null, e2 = null;
  try { await scheduler.remove('cr-foreign'); } catch (e) { e1 = e; }
  try { await scheduler.runNow('cr-foreign'); } catch (e) { e2 = e; }
  check('remove 他人任务被拒绝', e1 && /无权/.test(e1.message) && scheduler.tasks.some(t => t.id === 'cr-foreign'));
  check('runNow 他人任务被拒绝', e2 && /无权/.test(e2.message));
  scheduler.tasks = scheduler.tasks.filter(t => t.id !== 'cr-foreign');
}

console.log(fail === 0 ? '\nSCHEDULER 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
