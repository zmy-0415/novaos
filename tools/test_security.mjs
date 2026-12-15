/* 安全加固 专项测试：PBKDF2 密码哈希 + 旧格式迁移 + 应用权限守卫 + 懒加载解析
 * 运行: node tools/test_security.mjs
 */
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto';

/* ---------------- 浏览器环境桩（同 test_userapps.mjs，crypto 为真实 SHA-256 + 随机源） ---------------- */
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

/* crypto 桩：真实 SHA-256 digest（验证旧格式兼容路径）+ 真随机源；
   不提供 importKey/deriveBits → 强制走纯 JS PBKDF2（与 Node 原生对照） */
Object.defineProperty(globalThis, 'crypto', { value: {
  getRandomValues: (arr) => { const b = randomBytes(arr.byteLength); arr.set(b); return arr; },
  subtle: {
    digest: async (algo, data) => {
      const name = String(algo).replace('-', '').toLowerCase();
      const out = createHash(name).update(Buffer.from(data)).digest();
      const ab = new ArrayBuffer(out.length);
      new Uint8Array(ab).set(out);
      return ab;
    },
  },
}, configurable: true, writable: true });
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

/* ---------------- 开始测试 ---------------- */
let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { fail++; process.exitCode = 1; }
}

const { pbkdf2, hashPassword, verifyPassword } = await import('../src/kernel/auth.js');

/* ===== 1. PBKDF2 纯 JS 实现 vs Node 原生 oracle ===== */
{
  let allOk = true;
  for (const [pw, iter, dkLen] of [['', 1000, 32], ['password', 1000, 32], ['中文密码test', 1000, 32], ['a'.repeat(300), 50, 32], ['pw', 100, 128]]) {
    const salt = randomBytes(16);
    const mine = Buffer.from(await pbkdf2(pw, salt, iter, dkLen));
    const ref = pbkdf2Sync(pw, salt, iter, dkLen, 'sha256');
    if (!mine.equals(ref)) { allOk = false; console.log(`  FAIL 向量 pw=${pw.slice(0, 8)} iter=${iter}`); }
  }
  check('PBKDF2-HMAC-SHA256 与 Node 原生实现字节级一致', allOk);
}

/* ===== 2. hashPassword / verifyPassword ===== */
{
  const entry = await hashPassword('s3cret!');
  check('hashPassword 返回新格式 { algo, salt, iterations, hash }',
    entry.algo === 'PBKDF2-SHA256' && typeof entry.salt === 'string' && entry.salt.length === 32
    && entry.iterations >= 100000 && entry.hash.length === 64);
  check('verifyPassword 正密码通过', await verifyPassword('s3cret!', entry));
  check('verifyPassword 错密码拒绝', !(await verifyPassword('nope', entry)));
  const entry2 = await hashPassword('s3cret!');
  check('随机盐：相同口令两次哈希不同', entry.salt !== entry2.salt && entry.hash !== entry2.hash);
  /* 与 Node 原生 pbkdf2 一致（同一盐可复现） */
  const fixed = await hashPassword('fixedpw', { salt: Buffer.from('0123456789abcdef') });
  const ref = pbkdf2Sync('fixedpw', Buffer.from('0123456789abcdef'), entry2.iterations || 120000, 32, 'sha256');
  check('hashPassword 与 Node pbkdf2Sync 同盐同输出', Buffer.from(fixed.hash.match(/.{2}/g).map(h => parseInt(h, 16))).equals(ref));
}

/* ===== 3. 用户系统：默认用户 + 新格式 + 旧格式迁移 ===== */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();
const { users } = await import('../src/system/services/users.js');

/* 3a. 全新系统初始化：默认用户密码为新格式 */
await vfs.ensureDir('/system');
await users.init();
{
  const raw = JSON.parse(await vfs.read('/system/users.json'));
  const def = raw[0];
  check('首次初始化默认用户使用 PBKDF2 新格式', def?.pass?.algo === 'PBKDF2-SHA256' && !def.passHash && def.pass.iterations >= 100000 && def.pass.salt.length === 32);
  check('默认空密码可登录', !!(await users.verify('User', '')));
  check('错误密码被拒绝', !(await users.verify('User', 'x')));
  check('list() 不泄露密码字段', users.list().every(u => u.pass === undefined && u.passHash === undefined));
}

/* 3b. 旧格式（裸 SHA-256 hex）登录 → 自动迁移 */
{
  const legacyHex = createHash('sha256').update('oldpw').digest('hex');
  await vfs.write('/system/users.json', JSON.stringify([
    { id: 'u-legacy2', name: 'Legacy2', passHash: legacyHex, avatarHue: 100, created: 1 },
  ]));
  users.users = [];   // 重置内存态
  await users.init();
  /* 先试错误密码：不得触发迁移 */
  const wrongTry = await users.verify('Legacy2', 'wrong');
  let raw = JSON.parse(await vfs.read('/system/users.json'));
  check('旧格式错误密码不触发迁移（仍为旧格式）', !wrongTry && !!raw.find(u => u.name === 'Legacy2')?.passHash);
  /* 正确密码：登录成功并立即迁移 */
  const ok = await users.verify('Legacy2', 'oldpw');
  check('旧格式口令登录成功', !!ok);
  raw = JSON.parse(await vfs.read('/system/users.json'));
  const migrated = raw.find(u => u.name === 'Legacy2');
  check('登录后立即迁移为 PBKDF2 新格式', migrated?.pass?.algo === 'PBKDF2-SHA256' && !migrated.passHash && migrated.pass.salt.length === 32);
  check('迁移后再次登录成功', !!(await users.verify('Legacy2', 'oldpw')));
  check('迁移后错误密码拒绝', !(await users.verify('Legacy2', 'bad')));
}

/* 3c. create / setPassword 走新算法 */
{
  await users.create('Newbie', 'p@ss');
  const raw = JSON.parse(await vfs.read('/system/users.json'));
  const nu = raw.find(u => u.name === 'Newbie');
  check('新建用户密码为新格式', nu?.pass?.algo === 'PBKDF2-SHA256');
  check('新用户登录', !!(await users.verify('Newbie', 'p@ss')));
  await users.setPassword(nu.id, 'newPw!');
  check('改密后新密码登录', !!(await users.verify('Newbie', 'newPw!')));
  check('改密后旧密码失效', !(await users.verify('Newbie', 'p@ss')));
}

/* ===== 4. 权限中心 ===== */
const { perms, PERMISSIONS } = await import('../src/system/services/perms.js');
await perms.init();
const { registry } = await import('../src/system/services/apps.js');
users.setCurrent(users.users.find(u => u.name === 'User') || users.users[0]);   // home = /home/<当前用户>
const HOME = users.homeOf();
await vfs.ensureDir(HOME);
await vfs.ensureDir('/tmp');

/* 4a. normalize：未知权限剔除、去重、缺省最小权限 */
check('normalize：未知权限剔除 + 去重', JSON.stringify(perms.normalize(['net', 'hack', 'net', 'vfs.read'])) === JSON.stringify(['net', 'vfs.read']));
check('normalize：非数组 = 最小权限空数组', JSON.stringify(perms.normalize(undefined)) === '[]');

/* 4b. 无声明应用：主目录外默认拒绝 */
{
  const def = { id: 'app-noperm', title: '无权限应用', setup() { }, permissions: undefined };
  def._user = true;
  const ctx = perms.ctxFor(def);
  let threw = null;
  try { await ctx.vfs.read('/tmp/whatever.txt'); } catch (e) { threw = e; }
  check('无声明应用读主目录外被拒（EPERM_PERMS）', threw?.code === 'EPERM_PERMS' && threw.perm === 'vfs.read');
  check('拒绝日志包含权限名与应用名', threw?.message.includes('vfs.read') && threw?.message.includes('app-noperm'));
  threw = null;
  try { await ctx.vfs.write('/system/evil.json', 'x'); } catch (e) { threw = e; }
  check('无声明应用写 /system 被拒（系统保护区）', threw?.code === 'EPERM_PERMS');
  threw = null;
  try { await ctx.vfs.write('/apps/self.js', 'x'); } catch (e) { threw = e; }
  check('无声明应用写 /apps 被拒（防自我覆写）', threw?.code === 'EPERM_PERMS');
  threw = null;
  try { await ctx.notify.push({ title: '伪造通知' }); } catch (e) { threw = e; }
  check('无声明应用弹通知被拒', threw?.code === 'EPERM_PERMS' && threw.perm === 'notify');
  threw = null;
  try { await ctx.net.fetch('http://example.com'); } catch (e) { threw = e; }
  check('无声明应用 fetch 被拒', threw?.code === 'EPERM_PERMS' && threw.perm === 'net');
  threw = null;
  try { await ctx.clipboard.writeText('x'); } catch (e) { threw = e; }
  check('无声明应用写剪贴板被拒', threw?.code === 'EPERM_PERMS' && threw.perm === 'clipboard');
  /* 主目录内自由 */
  await ctx.vfs.write(`${HOME}/inner.txt`, 'ok');
  const got = await ctx.vfs.read(`${HOME}/inner.txt`);
  check('主目录内读写自由', got === 'ok');
  check('ctx.has 反映授权', ctx.has('net') === false && ctx.has('vfs.read') === false);
}

/* 4c. 声明权限 + 授权对话框（测试桩 handler 自动允许）→ 守卫放行 */
{
  const def = { id: 'app-reader', title: '读文件应用', setup() { }, permissions: ['vfs.read', 'net'] };
  def._user = true;
  perms.setUIHandler(async ({ app, requested }) => {
    check('授权对话框收到正确的申请列表', app.id === 'app-reader' && JSON.stringify(requested) === JSON.stringify(['vfs.read', 'net']));
    return 'allow';
  });
  const granted = await perms.authorize(def);
  check('authorize(允许) 后授权生效', granted.has('vfs.read') && granted.has('net'));
  const ctx = perms.ctxFor(def);
  await vfs.write('/tmp/target.txt', '机密内容');
  const got = await ctx.vfs.read('/tmp/target.txt');
  check('授权 vfs.read 后可读主目录外文件', got === '机密内容');
  check('ctx.has 放行已授权项', ctx.has('vfs.read') && ctx.has('net') && !ctx.has('vfs.write'));
  let threw = null;
  try { await ctx.vfs.write('/tmp/out.txt', 'x'); } catch (e) { threw = e; }
  check('未授权 vfs.write 时写主目录外仍被拒', threw?.code === 'EPERM_PERMS');
  /* 授权持久化（写入有 300ms 防抖） */
  await new Promise(r => setTimeout(r, 450));
  await vfs.flush();
  const raw = JSON.parse(await vfs.read('/system/appperms.json'));
  check('授权结果持久化于 /system/appperms.json', JSON.stringify(raw['app-reader']?.granted) === JSON.stringify(['vfs.read', 'net']));
}

/* 4d. 权限变更 → 待确认；拒绝则维持最小权限 */
{
  const def = { id: 'app-reader', title: '读文件应用 v2', setup() { }, permissions: ['vfs.read', 'net', 'notify'] };
  def._user = true;
  check('声明变更是待授权状态', JSON.stringify(perms.pendingOf(def.id, perms.normalize(def.permissions))) === JSON.stringify(['notify']));
  perms.setUIHandler(async () => 'deny');
  const granted = await perms.authorize(def);
  check('拒绝后新增权限未授予', granted.has('vfs.read') && granted.has('net') && !granted.has('notify'));
  const ctx = perms.ctxFor(def);
  let threw = null;
  try { await ctx.notify.push({ title: 'x' }); } catch (e) { threw = e; }
  check('拒绝后 notify 守卫仍生效', threw?.perm === 'notify');
  perms.setUIHandler(null);
  const again = await perms.authorize(def);
  check('无 UI 环境 authorize 不阻塞且保持最小权限', !again.has('notify'));
}

/* 4e. grant vfs.write：/tmp 可写、/system 仍保护 */
{
  const def = { id: 'app-writer', title: '写文件应用', setup() { }, permissions: ['vfs.write'] };
  def._user = true;
  perms.setUIHandler(async () => 'allow');
  await perms.authorize(def);
  const ctx = perms.ctxFor(def);
  await ctx.vfs.write('/tmp/w.txt', 'data');
  check('授权 vfs.write 后可写 /tmp', (await vfs.read('/tmp/target.txt')) === '机密内容');
  let threw = null;
  try { await ctx.vfs.write('/system/users.json', 'evil'); } catch (e) { threw = e; }
  check('持有 vfs.write 仍不可写 /system', threw?.code === 'EPERM_PERMS');
  let threw2 = null;
  try { await ctx.vfs.read('/system/users.json'); } catch (e) { threw2 = e; }
  check('仅 vfs.write 无 vfs.read 时读主目录外被拒', threw2?.perm === 'vfs.read');
  perms.setUIHandler(null);
}

/* 4f. 内置应用隐式全授权 */
{
  const ctx = perms.ctxFor({ id: 'explorer', setup() { } });   // 无 _user 标记
  check('内置应用（非 _user）拥有全部权限', ctx.has('vfs.read') && ctx.has('vfs.write') && ctx.has('net'));
  const rec = await ctx.vfs.read('/system/users.json');
  check('内置应用可读系统区', typeof rec === 'string' && rec.includes('Legacy'));
}

/* 4g. registry 安装用户应用：permissions 归一化 */
{
  await vfs.ensureDir('/apps');
  await vfs.write('/apps/侦察兵.js', `export default {
    id: 'app-scout', title: '侦察兵', permissions: ['vfs.read', 'bogus', 'vfs.read'],
    setup(ctx) { return {}; },
  }`);
  await registry.loadUserApps();
  const def = registry.get('app-scout');
  check('registry 安装时归一化 permissions（未知权限剔除）', def && JSON.stringify(def.permissions) === JSON.stringify(['vfs.read']));
  check('registry 记录应用源文件路径', def?._srcFile === '/apps/侦察兵.js');
  await new Promise(r => setTimeout(r, 450));
  await vfs.flush();
  const raw = JSON.parse(await vfs.read('/system/appperms.json'));
  check('声明同步到权限中心持久化', JSON.stringify(raw['app-scout']?.declared) === JSON.stringify(['vfs.read']));
}

/* 4h. 内置应用懒加载解析（开机只登记元数据） */
{
  registry.init();
  const lite = registry.get('terminal');
  check('内置应用注册表为懒加载元数据（未加载 setup）', lite && typeof lite.setup !== 'function' && typeof lite.load === 'function');
  const full = await registry.resolve('terminal');
  check('resolve() 按需加载完整模块', full?.id === 'terminal' && typeof full.setup === 'function');
  check('resolve() 结果缓存回注册表', typeof registry.get('terminal').setup === 'function');
}

/* 4i. 用户应用安装不受授权影响（安装 ≠ 授权，授权在 launch） */
{
  const before = registry.list().length;
  await vfs.write('/apps/安静的应用.js', `export default { id: 'app-quiet', title: '安静', setup() { return {}; } }`);
  await registry.loadUserApps();
  check('无权限声明的用户应用可正常安装', !!registry.get('app-quiet'));
  const { BUILTIN } = await import('../src/apps/catalog.js');
  check('应用总数正确', registry.list().length === BUILTIN.length + 1 + 1);   // 全部内置 + 侦察兵 + 安静
}

console.log(fail === 0 ? '\nSECURITY 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
