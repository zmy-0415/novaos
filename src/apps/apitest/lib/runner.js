/* 接口调试台：请求执行引擎（无 DOM）
 * 网络、宿主桥接、base64 转换、时钟全部注入，便于 Node 里用假 fetch / 假适配器单测。
 * 产出的响应视图模型与旧版 UI 完全一致（正文/字节/截断/耗时/来源）。
 */
import { DEFAULT_TIMEOUT, MAX_BODY, now } from './model.js';
import { kindOf, parseCurlOutput } from './resp.js';
import { buildCurlExec } from './exporters.js';

/** 响应视图：fetch 路径（text/bytes 由调用方读好，这里只做模型与截断后的尺寸） */
export function fetchView({
  status, statusText, headers, text = null, bytes = null, dataUrl = null,
  ct = '', ms = 0, truncated = false, fullSize = 0, note = '', request = null,
}) {
  return {
    via: 'fetch', aborted: false, status, statusText,
    headers, bodyText: text, bytes,
    dataUrl, ct, kind: kindOf(ct), ms,
    size: bytes ? bytes.length : new TextEncoder().encode(text || '').length,
    fullSize, truncated, note, request,
  };
}

/** 响应视图：经本机 curl 路径（parsed 为 parseCurlOutput 的结果） */
export function curlView({ parsed, ct = '', ms = 0, request = null, toDataUrl }) {
  const kind = kindOf(ct);
  const bytes = new TextEncoder().encode(parsed.body);
  const big = bytes.length > MAX_BODY;
  const shown = big ? bytes.subarray(0, MAX_BODY) : bytes;
  return {
    via: 'curl', aborted: false, status: parsed.status, statusText: parsed.statusText,
    headers: parsed.headers,
    bodyText: kind === 'binary' || kind === 'image' ? null : (big ? parsed.body.slice(0, MAX_BODY) : parsed.body),
    bytes: shown,
    dataUrl: toDataUrl(shown, ct || 'application/octet-stream'),
    ct, kind, ms, size: bytes.length, fullSize: bytes.length, truncated: big,
    note: '', request,
  };
}

/** 响应视图：被用户中止 / 超时中止 */
export function abortedView({ timedOut = false, ms = 0, request = null }) {
  return { via: 'fetch', aborted: true, timeout: timedOut, ms, status: 0, headers: [], request };
}

/** 失败分类：CORS/网络不可达（可提示 curl 兜底）vs 其它请求错误 */
export function failureOf(err, { hostOk = false } = {}) {
  if (err instanceof TypeError || /failed to fetch|networkerror|network request failed/i.test(String(err?.message))) {
    return {
      error: {
        title: '网络请求失败（未收到任何响应）',
        detail: '常见原因：目标服务未开启、地址不可达，或浏览器 CORS 策略拦截（对方没有返回 Access-Control-Allow-Origin）。若宿主桥接可用且本机装有 curl，可尝试右下方按钮绕过 CORS 重试。',
        curl: hostOk,
      },
    };
  }
  return { error: { title: '请求出错', detail: String(err?.message || err) } };
}

export function createRunner({ netFetch, adapter, toDataUrl, hasHost = () => false, clock = now }) {
  let abortCtrl = null;
  let timer = 0;
  let timedOut = false;

  const r = {
    lastResp: null,
    error: null,
    running: false,
  };

  const stopTimer = () => { clearTimeout(timer); timer = 0; };

  r.abort = () => { try { abortCtrl?.abort(); } catch { /* 忽略 */ } };
  r.cancel = () => { stopTimer(); r.abort(); };

  /** 浏览器 fetch 发送；总是 resolve { lastResp, error, ms }（异常已归类为视图错误） */
  r.send = async (built, timeoutMs) => {
    if (r.running) return null;
    r.running = true;
    timedOut = false;
    abortCtrl = new AbortController();
    const tMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TIMEOUT;
    stopTimer();
    timer = setTimeout(() => { timedOut = true; try { abortCtrl.abort(); } catch { /* 忽略 */ } }, tMs);
    const t0 = clock();
    try {
      const withBody = built.body != null && !['GET', 'HEAD'].includes(built.method);
      const resp = await netFetch(built.url, {
        method: built.method,
        headers: built.headers.length ? built.headers : undefined,
        body: withBody ? built.body : undefined,
        signal: abortCtrl.signal,
        redirect: 'follow',
      });
      const ms = Math.max(0, clock() - t0);
      const ct = resp.headers.get('content-type') || '';
      const kind = kindOf(ct);
      let text = null, bytes = null, truncated = false, fullSize = 0;
      if (kind === 'image' || kind === 'binary') {
        bytes = new Uint8Array(await resp.arrayBuffer());
        fullSize = bytes.length;
        if (bytes.length > MAX_BODY) { bytes = bytes.subarray(0, MAX_BODY); truncated = true; }
      } else {
        text = await resp.text();
        fullSize = new TextEncoder().encode(text).length;
        if (fullSize > MAX_BODY) { text = text.slice(0, MAX_BODY); truncated = true; }
        bytes = new TextEncoder().encode(text);
      }
      r.lastResp = fetchView({
        status: resp.status, statusText: resp.statusText,
        headers: [...resp.headers.entries()],
        text, bytes,
        dataUrl: bytes ? toDataUrl(bytes, ct || 'application/octet-stream') : null,
        ct, ms, truncated, fullSize, note: built.note || '', request: built,
      });
      r.error = null;
      return { lastResp: r.lastResp, error: null, ms };
    } catch (e) {
      const ms = Math.max(0, clock() - t0);
      if (e?.name === 'AbortError') {
        r.lastResp = abortedView({ timedOut, ms, request: built });
        r.error = null;
      } else {
        r.error = failureOf(e, { hostOk: hasHost() }).error;
        r.lastResp = null;
      }
      return { lastResp: r.lastResp, error: r.error, ms };
    } finally {
      stopTimer();
      r.running = false;
      abortCtrl = null;
    }
  };

  /** 经宿主桥接跑本机 curl（绕 CORS）；总是 resolve { lastResp, error, ms } */
  r.viaCurl = async (built, { timeoutMs = DEFAULT_TIMEOUT, follow = true, shell = 'posix' } = {}) => {
    const tMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TIMEOUT;
    const cmd = buildCurlExec(built, { follow, timeoutMs: tMs, shell });
    const ad = adapter();
    const t0 = clock();
    try {
      const out = await ad.exec(cmd, { timeoutMs: tMs + 5000 });
      const ms = clock() - t0;
      const parsed = parseCurlOutput(String(out.stdout || '') + (out.stderr && !out.stdout ? '\n' + out.stderr : ''));
      if (out.timedOut) {
        r.error = { title: 'curl 执行超时', detail: `超过 ${tMs}ms 未返回` };
        return { lastResp: r.lastResp, error: r.error, ms };
      }
      if (!parsed.status) {
        r.error = { title: 'curl 未能完成请求', detail: `退出码 ${out.code}\n${(out.stderr || out.stdout || '').slice(0, 800)}`, curl: false };
        return { lastResp: r.lastResp, error: r.error, ms };
      }
      const ct = parsed.headerMap['content-type']?.[0] || '';
      r.lastResp = curlView({ parsed, ct, ms, request: built, toDataUrl });
      r.error = null;
      return { lastResp: r.lastResp, error: null, ms };
    } catch (e) {
      r.error = { title: '宿主桥接调用失败', detail: String(e?.message || e) };
      return { lastResp: r.lastResp, error: r.error, ms: -1 };
    }
  };

  return r;
}
