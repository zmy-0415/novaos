/* NovaOS 驱动层 —— 网络驱动（NetPort）
 *
 * 系统层里 fetch 出现的地方（AI 流式请求、宿主桥、浏览器预览）
 * 都走这里：超时、中止、错误归一化只实现一次。
 */

export const meta = { id: 'net.fetch', port: 'net', capabilities: ['fetch', 'stream', 'abort', 'timeout'] };

export function available() {
  return typeof fetch === 'function';
}

export class NetError extends Error {
  constructor(message, { status, url, cause } = {}) {
    super(message);
    this.name = 'NetError';
    this.status = status;
    this.url = url;
    if (cause) this.cause = cause;
  }
}

export function createNet({ defaultTimeout = 0 } = {}) {
  /**
   * @param {string} url
   * @param {RequestInit & {timeout?: number}} [init]
   */
  async function request(url, init = {}) {
    const { timeout = defaultTimeout, signal, ...rest } = init;
    if (!available()) throw new NetError('当前环境没有 fetch', { url });

    let ctrl = null;
    let timer = null;
    if (timeout > 0) {
      ctrl = new AbortController();
      timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeout);
    }
    /* 调用方的 signal 与超时信号合并：任一触发都中止 */
    const merged = ctrl && signal ? anySignal([ctrl.signal, signal]) : (ctrl?.signal || signal);

    try {
      return await fetch(url, { ...rest, signal: merged });
    } catch (e) {
      if (e?.name === 'AbortError') throw new NetError('请求已中止', { url, cause: e });
      throw new NetError(e?.message || '网络请求失败', { url, cause: e });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    fetch: request,
    async json(url, init) {
      const res = await request(url, init);
      if (!res.ok) throw new NetError(`HTTP ${res.status}`, { status: res.status, url });
      return res.json();
    },
    async text(url, init) {
      const res = await request(url, init);
      if (!res.ok) throw new NetError(`HTTP ${res.status}`, { status: res.status, url });
      return res.text();
    },
  };
}

/** 合并多个 AbortSignal（老浏览器没有 AbortSignal.any） */
function anySignal(signals) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any(signals);
  }
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  for (const s of signals) {
    if (!s) continue;
    if (s.aborted) { ctrl.abort(); break; }
    s.addEventListener?.('abort', onAbort, { once: true });
  }
  return ctrl.signal;
}
