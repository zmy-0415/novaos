/* NovaOS 服务 —— 宿主机桥接（host bridge）
 * 让 VFS 能挂载真实磁盘目录、终端能执行真实命令。两种适配器，接口一致（全部异步）：
 *   server —— 经本地 start.ps1 的 /host API：读写磁盘 + 执行命令
 *   fsa    —— File System Access API（showDirectoryPicker）：只读写目录，不能执行命令
 *
 * 适配器接口：
 *   stat(p)                    -> { type:'dir'|'file', size, modified, hidden }
 *   list(p)                    -> [{ name, type, size, modified, hidden }]
 *   read(p, { text, mime })    -> string（text=true 为 UTF-8 文本，否则为 data URL）
 *   write(p, content, { binary, mime })  binary 时 content 为 data URL
 *   mkdir(p) / rm(p) / rename(from, to)
 *   exec?(cmdline, { cwd, timeoutMs }) -> { code, stdout, stderr, timedOut }
 *   startJob?(cmdline, { cwd, timeoutMs }) -> jobId      流式任务：立即返回
 *   pollJob?(jobId) -> { done, code, timedOut, out, err }  增量输出
 *   cancelJob?(jobId)                                   中止任务（杀进程树）
 *   toolchains?()                                      JDK / Node / Maven / Gradle / IDEA 扫描
 *   ideaRuns?(path)                                    读取项目 .idea 运行配置原始 XML
 *   db?(payload)                                       宿主数据库执行（SQLite / JDBC）
 *
 * 安全：请求一律带自定义头 X-Nova-Host（同源简单请求无法伪造，跨站会触发预检且服务端不回 CORS 头），
 * 服务端再校验 Origin 与可选的 NOVA_HOST_TOKEN。
 */

import { createHost } from '../../driver/host.http.js';

/* 宿主桥的 HTTP 细节（自定义头 / ok:false / 超时）统一由驱动负责，这里只保留语义 */
const host = createHost();

const b64ToBytes = (b64) => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const bytesToB64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const DATA_URL_RE = /^data:([^;,]*)((?:;[^,]*)*),/;

/** data URL → 字节；不是 data URL 时返回 null */
function dataUrlToBytes(content) {
  const m = DATA_URL_RE.exec(content);
  if (!m) return null;
  const body = content.slice(m[0].length);
  return m[2].includes(';base64') ? b64ToBytes(body) : new TextEncoder().encode(decodeURIComponent(body));
}

/* ---------------- server 适配器 ---------------- */
function createServerAdapter() {
  const post = (url, payload) => host.post(url.replace(/^\/host/, ''), payload);
  return {
    kind: 'server',
    async stat(p) { return (await post('/host/fs', { op: 'stat', path: p })).entry; },
    async list(p) { return (await post('/host/fs', { op: 'list', path: p })).entries; },
    async read(p, { text = true, mime = 'application/octet-stream' } = {}) {
      const d = await post('/host/fs', { op: 'read', path: p });
      const b64 = d.base64 || '';
      return text ? new TextDecoder('utf-8').decode(b64ToBytes(b64)) : `data:${mime};base64,${b64}`;
    },
    async write(p, content, { binary = false } = {}) {
      const bytes = binary ? dataUrlToBytes(String(content ?? '')) : null;
      if (bytes) await post('/host/fs', { op: 'write', path: p, base64: bytesToB64(bytes) });
      else await post('/host/fs', { op: 'write', path: p, text: String(content ?? '') });
    },
    async mkdir(p) { await post('/host/fs', { op: 'mkdir', path: p }); },
    async rm(p) { await post('/host/fs', { op: 'rm', path: p, recursive: true }); },
    async rename(from, to) { await post('/host/fs', { op: 'rename', from, to }); },
    async exec(cmdline, { cwd, timeoutMs } = {}) {
      const d = await post('/host/exec', { cmdline, cwd, timeoutMs });
      return { code: d.code ?? -1, stdout: d.stdout || '', stderr: d.stderr || '', timedOut: !!d.timedOut };
    },
    /* 流式任务：/host/job 只在较新的 start.ps1 上存在，老服务器调用会抛 404（调用方回退到 exec） */
    async startJob(cmdline, { cwd, timeoutMs } = {}) {
      return (await post('/host/job', { op: 'start', cmdline, cwd, timeoutMs })).jobId;
    },
    async pollJob(jobId) {
      const d = await post('/host/job', { op: 'poll', jobId });
      return { done: !!d.done, code: d.code ?? -1, timedOut: !!d.timedOut, out: d.out || '', err: d.err || '' };
    },
    async cancelJob(jobId) { await post('/host/job', { op: 'cancel', jobId }); },
    async listJobs() {
      const d = await post('/host/job', { op: 'list' });
      return Array.isArray(d.jobs) ? d.jobs : [];
    },
    /* 本机 TCP LISTEN 端口：[{ port, address, pid, proc }]（老服务器无此端点会抛 404） */
    async ports() {
      const d = await post('/host/ports', {});
      return Array.isArray(d.ports) ? d.ports : [];
    },
    async toolchains() { return post('/host/toolchains', {}); },
    async ideaRuns(p) { return post('/host/idea-runs', { path: p }); },
    async db(payload) { return post('/host/db', payload); },
  };
}

/* ---------------- File System Access 适配器 ---------------- */
function createFsaAdapter(root) {
  const segs = (p) => String(p || '').split(/[\\/]/).filter(Boolean);
  const resolve = async (p, { dir = false, create = false } = {}) => {
    const parts = segs(p);
    let cur = root;
    for (let i = 0; i < parts.length; i++) {
      const last = i === parts.length - 1;
      cur = (last && !dir)
        ? await cur.getFileHandle(parts[i], { create })
        : await cur.getDirectoryHandle(parts[i], { create });
    }
    return cur;
  };
  const parentOf = async (p) => {
    const parts = segs(p);
    return { dir: await resolve(parts.slice(0, -1).join('/'), { dir: true }), name: parts[parts.length - 1] };
  };
  const entryOf = async (name, handle) => {
    if (handle.kind === 'directory') return { name, type: 'dir', size: 0, modified: 0, hidden: false };
    const f = await handle.getFile();
    return { name, type: 'file', size: f.size, modified: f.lastModified, hidden: false };
  };
  return {
    kind: 'fsa',
    async stat(p) {
      const parts = segs(p);
      if (!parts.length) return { type: 'dir', size: 0, modified: 0, hidden: false };
      const { dir, name } = await parentOf(p);
      for await (const [n, h] of dir.entries()) if (n === name) return entryOf(n, h);
      throw new Error(`路径不存在: ${p}`);
    },
    async list(p) {
      const dir = await resolve(p, { dir: true });
      const out = [];
      for await (const [name, h] of dir.entries()) out.push(await entryOf(name, h));
      return out;
    },
    async read(p, { text = true, mime = 'application/octet-stream' } = {}) {
      const file = await (await resolve(p)).getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());
      return text ? new TextDecoder('utf-8').decode(bytes) : `data:${mime};base64,${bytesToB64(bytes)}`;
    },
    async write(p, content, { binary = false } = {}) {
      const bytes = binary ? dataUrlToBytes(String(content ?? '')) : null;
      const fh = await resolve(p, { create: true });
      const w = await fh.createWritable();
      await w.write(bytes || new TextEncoder().encode(String(content ?? '')));
      await w.close();
    },
    async mkdir(p) { await resolve(p, { dir: true, create: true }); },
    async rm(p) { const { dir, name } = await parentOf(p); await dir.removeEntry(name, { recursive: true }); },
    async rename(from, to) {
      /* FSA 没有原生改名：读 → 写 → 删 */
      const bytes = new Uint8Array(await (await resolve(from)).getFile().then(f => f.arrayBuffer()));
      const fh = await resolve(to, { create: true });
      const w = await fh.createWritable();
      await w.write(bytes);
      await w.close();
      const { dir, name } = await parentOf(from);
      await dir.removeEntry(name, { recursive: true });
    },
  };
}

export const hostfs = {
  info: null,        // /host/ping 的返回（不可用时为 null）
  _probe: null,

  get available() { return !!this.info; },
  get canExec() { return !!this.info; },
  canPickDirectory() { return typeof globalThis.showDirectoryPicker === 'function'; },

  /** 探测本地服务器是否提供 /host API；结果缓存（force 可重新探测） */
  probe({ force = false } = {}) {
    if (!force && this._probe) return this._probe;
    this._probe = (async () => {
      try {
        const d = await host.ping();
        if (!d) throw new Error('宿主桥不可用');
        this.info = d;
        return d;
      } catch {
        this.info = null;
        return null;
      }
    })();
    return this._probe;
  },

  adapter() { return createServerAdapter(); },

  /** 弹出目录选择器并返回 fsa 适配器（仅浏览器支持时可用） */
  async pickDirectory() {
    const handle = await globalThis.showDirectoryPicker({ mode: 'readwrite' });
    return { adapter: createFsaAdapter(handle), name: handle.name };
  },
};
