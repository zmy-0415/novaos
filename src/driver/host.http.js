/* NovaOS 驱动层 —— 本机桥接驱动（HostPort）
 *
 * 浏览器通过本机 start.ps1 暴露的 /host API 访问真实磁盘与命令执行。
 * 这里只做 HTTP 细节（前缀、超时、错误归一化），挂载策略与权限在系统层。
 */
import { createNet } from './net.fetch.js';

export const meta = { id: 'host.http', port: 'host', capabilities: ['post', 'job', 'ports'] };

const BASE = '/host';
/* 自定义头：同源简单请求无法伪造，跨站会触发预检且服务端不回 CORS 头（见 start.ps1） */
const HOST_HEADERS = { 'Content-Type': 'application/json', 'X-Nova-Host': '1' };

export function available() {
  return typeof fetch === 'function' && typeof location !== 'undefined';
}

/**
 * @param {{timeout?: number, net?: ReturnType<typeof createNet>}} [opts]
 */
export function createHost(opts = {}) {
  const net = opts.net || createNet({ defaultTimeout: opts.timeout || 15000 });
  /* 注入 net 时不依赖浏览器 location（测试/Node 场景），但仍走同一套协议细节 */
  const injected = !!opts.net;

  async function request(method, path, body, { timeout } = {}) {
    if (!injected && !available()) throw new Error('本机桥接不可用（没有 fetch 或 location）');
    const init = { method, headers: HOST_HEADERS, timeout };
    if (method !== 'GET') init.body = JSON.stringify(body ?? {});
    const res = await net.fetch(BASE + path, init);
    const data = await res.json().catch(() => ({}));
    /* 宿主约定：HTTP 200 + {ok:false, error} 也是失败，必须把服务端原因透出 */
    if (!res.ok || data?.ok === false) throw new Error(data?.error || `宿主桥接 ${path} 返回 HTTP ${res.status}`);
    return data;
  }

  return {
    available: available(),
    post: (path, body, opts) => request('POST', path, body, opts),
    get: (path, opts) => request('GET', path, null, opts),
    /** 探测宿主桥是否在线（失败即视为不可用，不抛错） */
    async ping() {
      /* /host/ping 是 GET（见 tools/host-api.ps1） */
      try { const r = await request('GET', '/ping', null); return r || null; } catch { return null; }
    },
  };
}
