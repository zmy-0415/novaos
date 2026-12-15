/* 宿主桥接专项测试：VFS 挂载委托 + hostfs 客户端 + 挂载服务持久化 + host 权限门
 * 运行: node tools/test_host.mjs
 */
const { EventEmitter } = await import('node:events');

/* ---------------- 浏览器环境桩（同 test_search.mjs） ---------------- */
function fakeEl(tag = 'div') {
  const el = { tagName: String(tag).toUpperCase(), nodeType: 1, children: [], parentNode: null, className: '', innerHTML: '', textContent: '', value: '', hidden: false, dataset: {}, style: {}, classList: { add() { }, remove() { }, toggle() { }, contains() { return false; } }, addEventListener() { }, removeEventListener() { }, append(...cs) { for (const c of cs.flat(Infinity)) if (c) { c.parentNode = el; el.children.push(c); } }, appendChild(c) { c.parentNode = el; el.children.push(c); return c; }, remove() { }, removeChild() { }, querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute() { }, getAttribute() { return null; }, closest() { return null; }, contains() { return false; }, getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }, focus() { }, click() { }, getContext() { return new Proxy({}, { get: () => () => { } }); } };
  return el;
}
globalThis.document = { getElementById: () => fakeEl('div'), querySelector: () => null, querySelectorAll: () => [], createElement: (t) => fakeEl(t), createTextNode: (t) => ({ nodeType: 3, textContent: t }), addEventListener() { }, removeEventListener() { }, documentElement: fakeEl('html'), body: fakeEl('body'), head: fakeEl('head'), title: '', activeElement: null, visibilityState: 'visible' };
globalThis.window = globalThis;
globalThis.addEventListener = () => { };
globalThis.removeEventListener = () => { };
globalThis.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);
globalThis.cancelAnimationFrame = () => { };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test', storage: { estimate: async () => ({ usage: 0, quota: 0 }), persist: async () => true, persisted: async () => true } }, configurable: true, writable: true });
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
globalThis.location = { href: 'http://x/', reload() { }, origin: 'http://x' };
globalThis.history = { pushState() { }, replaceState() { } };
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
            put: (v, k) => { idbData.kv[k] = { v }; return fakeRequest(() => k); }, delete: (k) => { delete idbData.kv[k]; return fakeRequest(() => undefined); }, clear: () => { idbData.kv = {}; return fakeRequest(() => undefined); }, createIndex() { },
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

/* ---------------- 假磁盘：模拟 /host API 后端 ---------------- */
const norm = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '') || '/';
function makeDisk() {
  const entries = new Map();   // 规范化路径 → { type, bytes, modified }
  const put = (p, e) => { entries.set(norm(p), e); };
  put('/host', { type: 'dir', modified: 1 });
  put('/host/proj', { type: 'dir', modified: 1 });
  put('/host/proj/a.txt', { type: 'file', bytes: new TextEncoder().encode('hello 宿主'), modified: 2 });
  put('/host/proj/src', { type: 'dir', modified: 1 });
  put('/host/proj/src/main.js', { type: 'file', bytes: new TextEncoder().encode('console.log(1)'), modified: 3 });
  put('/host/proj/logo.png', { type: 'file', bytes: new Uint8Array([0, 1, 2, 255]), modified: 4 });
  const calls = [];
  const api = {
    entries, calls,
    stat(p) {
      const e = entries.get(norm(p));
      if (!e) throw new Error(`路径不存在: ${p}`);
      return { type: e.type, size: e.bytes ? e.bytes.length : 0, modified: e.modified, hidden: false };
    },
    list(p) {
      const base = norm(p);
      if (entries.get(base)?.type !== 'dir') throw new Error(`不是目录: ${p}`);
      const out = [];
      for (const [k, e] of entries) {
        if (k === base || !k.startsWith(base + '/')) continue;
        const rest = k.slice(base.length + 1);
        if (rest.includes('/')) continue;
        out.push({ name: rest, type: e.type, size: e.bytes ? e.bytes.length : 0, modified: e.modified, hidden: false });
      }
      return out;
    },
    read(p) {
      const e = entries.get(norm(p));
      if (!e || e.type !== 'file') throw new Error(`文件不存在: ${p}`);
      return e.bytes;
    },
    write(p, bytes) { calls.push(['write', norm(p)]); put(p, { type: 'file', bytes, modified: Date.now() }); },
    mkdir(p) { calls.push(['mkdir', norm(p)]); put(p, { type: 'dir', modified: Date.now() }); },
    rm(p) {
      calls.push(['rm', norm(p)]);
      const base = norm(p);
      for (const k of [...entries.keys()]) if (k === base || k.startsWith(base + '/')) entries.delete(k);
    },
    rename(from, to) {
      calls.push(['rename', norm(from), norm(to)]);
      const a = norm(from), b = norm(to);
      if (entries.has(b)) throw new Error(`目标已存在: ${to}`);
      for (const k of [...entries.keys()]) {
        if (k !== a && !k.startsWith(a + '/')) continue;
        const nk = b + k.slice(a.length);
        entries.set(nk, entries.get(k));
        entries.delete(k);
      }
    },
  };
  return api;
}

const disk = makeDisk();
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const fromB64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));

/* fetch 桩：按 start.ps1 的 /host 协议应答（缺 X-Nova-Host 头一律 403） */
const fetchLog = [];
const jobs = new Map();   // 模拟 /host/job 的任务表
let portsNow = [
  { port: 3000, address: '127.0.0.1', pid: 101, proc: 'node' },
  { port: 445, address: '0.0.0.0', pid: 4, proc: 'System' },
  { port: 8080, address: '192.168.1.7', pid: 55, proc: 'srv' },
];
globalThis.fetch = async (url, opts = {}) => {
  const headers = opts.headers || {};
  fetchLog.push({ url, headers, body: opts.body });
  const resp = (status, obj) => ({ ok: status < 400, status, json: async () => obj });
  if (headers['X-Nova-Host'] !== '1') return resp(403, { ok: false, error: 'forbidden' });
  if (url === '/host/ping') return resp(200, { ok: true, version: 1, platform: 'test', home: '/host' });
  if (url === '/host/ports') return resp(200, { ok: true, ports: portsNow });
  if (url === '/host/toolchains') return resp(200, {
    ok: true, platform: 'test', home: '/host', agentRoot: '/host/repo', gradleInit: '/host/repo/tools/gradle.init.gradle',
    jdks: [{ home: '/host/jdk', version: '17', hasJavac: true, source: 'JAVA_HOME' }],
    nodes: [{ path: '/host/node', exe: '/host/node/node', version: '22' }],
    maven: [], gradle: [], packageManagers: [], recentProjects: [{ name: 'demo', path: '/host/proj' }],
  });
  if (url === '/host/idea-runs') {
    const payload = JSON.parse(opts.body);
    return resp(200, {
      ok: true, projectPath: payload.path, name: 'proj', hasIdea: true,
      workspace: '<component name="RunManager"/>', runConfigurations: [], meta: { hasPom: false },
    });
  }
  if (url === '/host/db') {
    const payload = JSON.parse(opts.body);
    return resp(200, { ok: true, echoEngine: payload.engine, echoSql: payload.sql, columns: [{ name: 'n', type: 'INTEGER' }], rows: [[1]], rowCount: 1 });
  }
  if (url === '/host/exec') {
    const payload = JSON.parse(opts.body);
    return resp(200, { ok: true, code: 0, stdout: `ran:${payload.cmdline}`, stderr: '', timedOut: false });
  }
  if (url === '/host/job') {
    const payload = JSON.parse(opts.body);
    if (payload.op === 'start') {
      const id = `job${jobs.size + 1}`;
      jobs.set(id, { cmdline: payload.cmdline, cwd: payload.cwd, cancelled: false, polls: 0 });
      return resp(200, { ok: true, jobId: id });
    }
    if (payload.op === 'list') {
      const rows = [...jobs.entries()].map(([id, j]) => ({
        jobId: id, cmdline: j.cmdline, cwd: j.cwd || '', startedMs: 1, ageSec: 2,
        done: !!j.removed, running: !j.removed && !j.cancelled,
      }));
      return resp(200, { ok: true, jobs: rows });
    }
    const job = jobs.get(payload.jobId);
    if (!job || job.removed) return resp(404, { ok: false, error: `任务不存在或已回收: ${payload.jobId}` });
    if (payload.op === 'cancel') { job.cancelled = true; return resp(200, { ok: true }); }
    job.polls++;
    const done = job.polls >= 2 || job.cancelled;
    const body = {
      ok: true, done, code: job.cancelled ? -1 : 0, timedOut: false,
      out: job.polls === 1 ? `第一段:${job.cmdline}\n` : (done ? '第二段\n' : ''),
      err: job.polls === 1 ? 'warn\n' : '',
    };
    if (done) job.removed = true;   // 服务端：done 之后回收任务
    return resp(200, body);
  }
  if (url === '/host/fs') {
    const payload = JSON.parse(opts.body);
    try {
      switch (payload.op) {
        case 'list': return resp(200, { ok: true, entries: disk.list(payload.path) });
        case 'stat': return resp(200, { ok: true, entry: disk.stat(payload.path) });
        case 'read': return resp(200, { ok: true, base64: b64(disk.read(payload.path)) });
        case 'write': {
          const bytes = payload.base64 ? fromB64(payload.base64) : new TextEncoder().encode(payload.text || '');
          disk.write(payload.path, bytes);
          return resp(200, { ok: true, size: bytes.length });
        }
        case 'mkdir': disk.mkdir(payload.path); return resp(200, { ok: true });
        case 'rm': disk.rm(payload.path); return resp(200, { ok: true });
        case 'rename': disk.rename(payload.from, payload.to); return resp(200, { ok: true });
        default: return resp(400, { ok: false, error: `未知操作: ${payload.op}` });
      }
    } catch (e) { return resp(404, { ok: false, error: e.message }); }
  }
  return resp(404, { ok: false, error: 'not found' });
};

/* ---------------- 开始 ---------------- */
const { db } = await import('../src/driver/storage.idb.js');
await db.init();
const { vfs } = await import('../src/system/services/fs.js');
await vfs.init();
const { hostfs } = await import('../src/system/services/hostfs.js');
const { mounts } = await import('../src/system/services/mounts.js');
const { perms } = await import('../src/system/services/perms.js');
await perms.init();

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { process.exitCode = 1; fail++; }
}
const throws = async (fn) => { try { await fn(); return false; } catch { return true; } };

/* ---- 1. hostfs 探测与适配器 ---- */
const info = await hostfs.probe();
check('probe：识别到 /host API', hostfs.available && info?.platform === 'test');
check('probe：请求带 X-Nova-Host 头', fetchLog.at(-1).headers['X-Nova-Host'] === '1');

const ad = hostfs.adapter();
const st = await ad.stat('/host/proj');
check('适配器 stat：目录', st.type === 'dir');
const list = await ad.list('/host/proj');
check('适配器 list：返回条目', list.length === 3 && list.some(e => e.name === 'a.txt' && e.type === 'file'));
check('适配器 read：UTF-8 文本', await ad.read('/host/proj/a.txt') === 'hello 宿主');
check('适配器 read：二进制 → data URL', (await ad.read('/host/proj/logo.png', { text: false, mime: 'image/png' })) === 'data:image/png;base64,AAEC/w==');
await ad.write('/host/proj/new.txt', '写回的文本');
check('适配器 write：文本直写', new TextDecoder().decode(disk.entries.get('/host/proj/new.txt').bytes) === '写回的文本');
await ad.write('/host/proj/b.bin', 'data:application/octet-stream;base64,AAEC/w==', { binary: true });
check('适配器 write：data URL → 字节', disk.entries.get('/host/proj/b.bin').bytes.length === 4);
const ex = await ad.exec('node -v', { cwd: '/host/proj' });
check('适配器 exec：返回 stdout/退出码', ex.code === 0 && ex.stdout === 'ran:node -v' && ex.timedOut === false);
check('适配器：错误响应抛中文原因', await throws(() => ad.stat('/host/不存在')));
const tc = await ad.toolchains();
check('适配器 toolchains：扫描结果与最近项目', tc.ok === true && tc.jdks.length === 1 && tc.recentProjects[0].path === '/host/proj');
const idea = await ad.ideaRuns('/host/proj');
check('适配器 ideaRuns：返回 workspace 与 meta', idea.ok === true && idea.projectPath === '/host/proj' && idea.meta.hasPom === false);
const dbRes = await ad.db({ engine: 'sqlite', action: 'query', sql: 'select 1 as n' });
check('适配器 db：透传 SQL 并返回结果', dbRes.ok === true && dbRes.echoSql === 'select 1 as n' && dbRes.rows[0][0] === 1);
check('适配器 db：POST 请求体正确', JSON.parse(fetchLog.find(f => f.url === '/host/db').body).action === 'query');

/* ---- 流式任务（/host/job） ---- */
const jobId = await ad.startJob('npm test', { cwd: '/host/proj', timeoutMs: 5000 });
check('startJob：立即返回 jobId', typeof jobId === 'string' && jobs.get(jobId)?.cmdline === 'npm test');
const p1 = await ad.pollJob(jobId);
check('pollJob：未完成时给增量输出', p1.done === false && p1.out.includes('第一段:npm test') && p1.err.includes('warn'));
const p2 = await ad.pollJob(jobId);
check('pollJob：完成后带退出码', p2.done === true && p2.code === 0 && p2.out === '第二段\n');
check('pollJob：任务回收后再查 404', await throws(() => ad.pollJob(jobId)));
const job2 = await ad.startJob('ping -n 99 127.0.0.1', {});
await ad.cancelJob(job2);
const p3 = await ad.pollJob(job2);
check('cancelJob：取消后 poll 直接结束', p3.done === true && jobs.get(job2)?.cancelled === true);

/* ---- 端口表 / 任务列表 / devports 服务 ---- */
const { isPreviewable, normalizePorts, devports } = await import('../src/system/services/devports.js');
check('isPreviewable：回环与全网卡可预览，局域网地址不可', isPreviewable('127.0.0.1') && isPreviewable('::1') && isPreviewable('0.0.0.0') && !isPreviewable('192.168.1.7'));
const np = normalizePorts([
  { port: 5173, address: '0.0.0.0', pid: 1, proc: 'vite' },
  { port: 5173, address: '127.0.0.1', pid: 1, proc: 'vite' },
  { port: 8080, address: '192.168.1.7', pid: 2, proc: 'x' },
  { port: 3000, address: '::1', pid: 3, proc: 'node' },
]);
check('normalizePorts：按端口去重+回环优先+过滤+升序+带 url', np.length === 2 && np[0].port === 3000 && np[1].port === 5173 && np[1].url === 'http://127.0.0.1:5173/');
const ports = await ad.ports();
check('适配器 ports：返回 LISTEN 表', Array.isArray(ports) && ports.some(p => p.port === 3000 && p.proc === 'node'));
const jl = await ad.listJobs();
check('适配器 listJobs：任务表带 cmdline/running', jl.length >= 2 && jl.every(j => typeof j.cmdline === 'string') && jl.some(j => j.cmdline === 'npm test'));
const first = await devports.refresh();
check('devports：首次 refresh 建基线、不上报', first.length === 0 && devports.ports.some(p => p.port === 3000) && !devports.ports.some(p => p.port === 8080) && devports.ports.length === 2);
portsNow = [...portsNow, { port: 5173, address: '127.0.0.1', pid: 42, proc: 'vite' }];
const second = await devports.refresh();
check('devports：新增回环端口被上报', second.length === 1 && second[0].port === 5173 && second[0].url === 'http://127.0.0.1:5173/');
check('devports：devs 只含基线后新端口（任务栏展示集）', devports.devs.length === 1 && devports.devs[0].port === 5173);
const third = await devports.refresh();
check('devports：无变化时不重复上报', third.length === 0 && devports.ports.length === 3);

/* ---- 2. VFS 挂载委托 ---- */
await vfs.ensureDir('/mnt');
await vfs.mount('/mnt/proj', ad, '/host/proj');
check('挂载后 isHostPath', vfs.isHostPath('/mnt/proj') && vfs.isHostPath('/mnt/proj/src/main.js') && !vfs.isHostPath('/mnt'));
check('hostPathOf 映射回本机路径', vfs.hostPathOf('/mnt/proj/src/main.js') === '/host/proj/src/main.js');
check('listMounts 可见', vfs.listMounts().some(m => m.vfsPath === '/mnt/proj' && m.hostPath === '/host/proj'));

const nodes = await vfs.list('/mnt/proj');
check('vfs.list：走磁盘', nodes.length === 5 && nodes.some(n => n.name === 'a.txt' && n.host === true));
check('vfs.list：目录排在文件前', nodes[0].type === 'dir');
check('vfs.list：合成节点不写进内存树', ![...vfs.nodes.values()].some(n => n.name === 'a.txt'));
check('vfs.read：宿主文本', await vfs.read('/mnt/proj/a.txt') === 'hello 宿主');
check('vfs.read：宿主二进制 → data URL', (await vfs.read('/mnt/proj/logo.png')).startsWith('data:image/png;base64,'));
check('vfs.statAsync：未列出的子路径也能查到', (await vfs.statAsync('/mnt/proj/src/main.js'))?.name === 'main.js');
check('同步 stat：命中缓存', vfs.stat('/mnt/proj/a.txt')?.type === 'file');
check('同步 exists：命中缓存', vfs.exists('/mnt/proj/a.txt') === true);

await vfs.write('/mnt/proj/w.txt', 'vfs 写入');
check('vfs.write：落到磁盘', new TextDecoder().decode(disk.entries.get('/host/proj/w.txt').bytes) === 'vfs 写入');
await vfs.write('/mnt/proj/pic.png', 'data:image/png;base64,AAEC/w==', { mime: 'image/png' });
check('vfs.write：二进制按 data URL 解码', disk.entries.get('/host/proj/pic.png').bytes.length === 4);
await vfs.mkdir('/mnt/proj/deep');
check('vfs.mkdir：落盘', disk.entries.get('/host/proj/deep')?.type === 'dir');
await vfs.rename('/mnt/proj/w.txt', 'w2.txt');
check('vfs.rename：落盘且缓存改键', !!disk.entries.get('/host/proj/w2.txt') && !disk.entries.get('/host/proj/w.txt') && vfs.stat('/mnt/proj/w2.txt')?.name === 'w2.txt');
await vfs.cp('/mnt/proj/a.txt', '/mnt/proj/src');
check('vfs.cp：宿主 → 宿主', disk.entries.has('/host/proj/src/a.txt'));
await vfs.ensureDir('/home/User/文档');
await vfs.cp('/mnt/proj/a.txt', '/home/User/文档');
check('vfs.cp：宿主 → VFS（内容进内存树）', (await vfs.read('/home/User/文档/a.txt')) === 'hello 宿主');
await vfs.mv('/mnt/proj/new.txt', '/mnt/proj/src');
check('vfs.mv：宿主目录内移动', disk.entries.has('/host/proj/src/new.txt') && !disk.entries.has('/host/proj/new.txt'));
check('vfs.search：按名命中宿主缓存', vfs.search('main.js', '/mnt/proj').some(r => r.node.name === 'main.js'));

await vfs.rm('/mnt/proj/pic.png');
check('vfs.rm：宿主文件直接删除（不进回收站）', !disk.entries.has('/host/proj/pic.png') && (await vfs.trashList()).every(n => n.name !== 'pic.png'));

/* 只读标签页不得改本机文件 */
vfs.readOnly = true;
check('只读模式：宿主写入被拒', await throws(() => vfs.write('/mnt/proj/ro.txt', 'x')));
check('只读模式：宿主删除被拒', await throws(() => vfs.rm('/mnt/proj/a.txt')));
vfs.readOnly = false;
check('只读解除后可写', !(await throws(() => vfs.write('/mnt/proj/ro.txt', 'x'))));

/* 挂载点必须为空 */
await vfs.write('/mnt/occupied/keep.txt', 'x').catch(() => { });
await vfs.ensureDir('/mnt/occupied');
await vfs.write('/mnt/occupied/keep.txt', 'x');
check('挂载非空目录被拒', await throws(() => vfs.mount('/mnt/occupied', ad, '/host/proj')));

/* ---- 3. host 权限门（用户应用） ---- */
perms.grants['hostapp'] = { declared: ['vfs.read', 'vfs.write'], granted: ['vfs.read', 'vfs.write'], decidedAt: Date.now() };
const denied = perms.ctxFor({ id: 'hostapp', _user: true });
check('未授 host 权限：读挂载路径被拒', await throws(() => denied.vfs.read('/mnt/proj/a.txt')));
check('未授 host 权限：写挂载路径被拒', await throws(() => denied.vfs.write('/mnt/proj/x.txt', 'x')));
check('未授 host 权限：主目录内仍可读', !(await throws(() => denied.vfs.read('/home/User/文档/a.txt'))));
perms.grants['hostapp'].granted.push('host');
const allowed = perms.ctxFor({ id: 'hostapp', _user: true });
check('授 host 权限后：读挂载路径放行', !(await throws(() => allowed.vfs.read('/mnt/proj/a.txt'))));
check('内置应用（*）不受限', !(await throws(() => perms.ctxFor({ id: 'explorer' }).vfs.read('/mnt/proj/a.txt'))));
check('权限目录含 host', !!perms.constructor && Object.keys((await import('../src/system/services/perms.js')).PERMISSIONS).includes('host'));

/* ---- 4. 挂载服务：持久化与恢复 ---- */
await vfs.unmount('/mnt/proj');
check('卸载后挂载点回收', !vfs.exists('/mnt/proj') && vfs.listMounts().length === 0);

const target = await mounts.mount('/host/proj', { adapter: ad });
check('mounts.mount：默认挂到 /mnt/<目录名>', target === '/mnt/proj');
const saved = await db.getKV('host.mounts');
check('挂载记录写入 KV', Array.isArray(saved) && saved.some(m => m.vfsPath === '/mnt/proj' && m.kind === 'server'));

await vfs.unmount('/mnt/proj');
await mounts.init();   // 开机恢复：按 KV 重新挂上（走 server 适配器）
check('mounts.init：按 KV 恢复挂载', vfs.listMounts().some(m => m.vfsPath === '/mnt/proj'));
check('恢复后内容可读', (await vfs.read('/mnt/proj/a.txt')) === 'hello 宿主');

/* fsa 挂载不进持久化（目录句柄无法跨刷新复用） */
await vfs.mount('/mnt/fsa', { ...ad, kind: 'fsa' }, '');
await mounts._persist();
check('fsa 挂载不持久化', !(await db.getKV('host.mounts')).some(m => m.kind === 'fsa'));

await mounts.unmount('/mnt/fsa');
await mounts.unmount('/mnt/proj');
check('全部卸载后记录清空', (await db.getKV('host.mounts')).length === 0);

console.log(fail === 0 ? '\nHOST 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
