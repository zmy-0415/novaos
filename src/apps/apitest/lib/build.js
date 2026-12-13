/* 接口调试台：请求组装（纯函数，浏览器 / Node 均可 import）
 * 负责：URL 拼接与编码、headers 合并、auth 注入、body 序列化。
 * 约定输入为「已做 {{var}} 替换」的请求对象。
 */

/** UTF-8 字符串 → base64（btoa 不存在时用 Buffer 兜底，Node 可直接跑） */
export function b64(s) {
  const bytes = new TextEncoder().encode(String(s));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  if (typeof btoa === 'function') return btoa(bin);
  return Buffer.from(bin, 'binary').toString('base64');
}

const PAIR_ENCODER = (x) => encodeURIComponent(String(x ?? ''));

/** 把 [{k,v,on}] 里启用的、key 非空的条目挑出来 */
export function activePairs(list) {
  const out = [];
  for (const p of list || []) {
    if (!p || p.on === false) continue;
    const k = String(p.k ?? '').trim();
    if (!k) continue;
    out.push({ k, v: String(p.v ?? '') });
  }
  return out;
}

/**
 * URL 组装：把 params 追加到 URL 的 query 上。
 * 处理：已有 query 用 & 追加；空 query（以 ? 结尾）不重复 ?；# 片段永远留在最后；键值均编码。
 * 返回 { url } 或 { error }。相对地址（无 http/https 协议头）直接报错。
 */
export function buildUrl(url, params) {
  const raw = String(url ?? '').trim();
  if (!raw) return { error: 'URL 不能为空' };
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) {
    return { error: '请填写带协议头的完整地址（http:// 或 https://）' };
  }
  const hashAt = raw.indexOf('#');
  const fragment = hashAt >= 0 ? raw.slice(hashAt) : '';
  const noFrag = hashAt >= 0 ? raw.slice(0, hashAt) : raw;
  const qAt = noFrag.indexOf('?');
  const base = qAt >= 0 ? noFrag.slice(0, qAt) : noFrag;
  const existingQuery = qAt >= 0 ? noFrag.slice(qAt + 1) : '';

  const pairs = activePairs(params).map(p => `${PAIR_ENCODER(p.k)}=${PAIR_ENCODER(p.v)}`);
  if (!pairs.length) return { url: raw };

  let query = existingQuery;
  for (const pair of pairs) {
    query = query ? (query.endsWith('&') ? query + pair : query + '&' + pair) : pair;
  }
  return { url: `${base}?${query}${fragment}` };
}

/**
 * headers 合并：跳过禁用/空 key；重复 key（不区分大小写）值用 ", " 合并，保留首次出现的原始大小写。
 * 返回 [[key, value], ...]（保持插入顺序）。
 */
export function mergeHeaders(list) {
  const idx = new Map();      // 小写 key → out 下标
  const out = [];
  for (const p of list || []) {
    if (!p || p.on === false) continue;
    const k = String(p.k ?? '').trim();
    if (!k) continue;
    const v = String(p.v ?? '');
    const key = k.toLowerCase();
    if (idx.has(key)) {
      const i = idx.get(key);
      out[i][1] = out[i][1] ? `${out[i][1]}, ${v}` : v;
    } else {
      idx.set(key, out.length);
      out.push([k, v]);
    }
  }
  return out;
}

/** 按 body mode 自动补 Content-Type（已有同名头则不覆盖）。返回新的 headers 数组。 */
export function withContentType(headers, mode) {
  const ct = mode === 'json' ? 'application/json'
    : mode === 'urlencoded' ? 'application/x-www-form-urlencoded'
      : null;
  if (!ct) return headers.slice();
  if (headers.some(([k]) => k.toLowerCase() === 'content-type')) return headers.slice();
  return [...headers, ['Content-Type', ct]];
}

/** auth → base64("user:pass")（Basic 认证） */
export function basicAuthHeader(user, pass) {
  return 'Basic ' + b64(`${user ?? ''}:${pass ?? ''}`);
}

/** 把 auth 注入到 headers（bearer/basic/apikey 且 in=header）。返回新数组。 */
export function applyAuth(headers, auth) {
  const a = auth || { type: 'none' };
  const out = headers.filter(([k]) => k.toLowerCase() !== 'authorization');
  if (a.type === 'bearer' && String(a.value ?? '').trim()) {
    out.push(['Authorization', 'Bearer ' + String(a.value).trim()]);
  } else if (a.type === 'basic') {
    out.push(['Authorization', basicAuthHeader(a.user, a.pass)]);
  } else if (a.type === 'apikey' && (a.in ?? 'header') === 'header') {
    const k = String(a.key ?? '').trim() || 'X-API-Key';
    if (String(a.value ?? '') !== '') out.push([k, String(a.value ?? '')]);
  }
  return out;
}

/** auth 注入到 query（apikey 且 in=query）：返回要追加的 params 列表 */
export function authQueryParams(auth) {
  const a = auth || { type: 'none' };
  if (a.type === 'apikey' && a.in === 'query') {
    const k = String(a.key ?? '').trim();
    if (k) return [{ k, v: String(a.value ?? ''), on: true }];
  }
  return [];
}

/**
 * body 序列化。返回 { body, note }：
 *   none → body null；json/raw → 原样文本；urlencoded → 把每行 k=v 规范化编码；
 *   form → multipart 由浏览器自动生成 boundary，手工设置会破坏它，故只透传文本并给出说明。
 */
export function serializeBody(mode, text) {
  const t = String(text ?? '');
  if (mode === 'none') return { body: null };
  if (mode === 'urlencoded') {
    const trimmed = t.trim();
    if (!trimmed) return { body: null };
    // 支持按行（a=1\nb=2）或按 & 分隔（a=1&b=2）书写，统一重新编码
    const rawPairs = trimmed.includes('\n')
      ? trimmed.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      : trimmed.split('&').map(s => s.trim()).filter(Boolean);
    const enc = rawPairs.map((pair) => {
      const eq = pair.indexOf('=');
      if (eq < 0) return PAIR_ENCODER(pair);
      return `${PAIR_ENCODER(pair.slice(0, eq))}=${PAIR_ENCODER(pair.slice(eq + 1))}`;
    });
    return { body: enc.join('&') };
  }
  if (mode === 'form') {
    return { body: t || null, note: 'multipart/form-data 的 boundary 由浏览器自动生成，文件上传请改用 urlencoded 或在 header 里手工处理' };
  }
  return { body: t || null };
}

/**
 * 一步组装完整请求（供 UI 与 exporters 共用）。
 * 返回 { method, url, headers: [[k,v]], body, note } 或 { error }。
 */
export function buildRequest(req) {
  const method = String(req?.method || 'GET').toUpperCase();
  const params = [...activePairs(req?.params)];
  const aq = authQueryParams(req?.auth);
  const built = buildUrl(req?.url, [...params, ...aq.map(p => ({ ...p }))]);
  if (built.error) return built;
  let headers = mergeHeaders(req?.headers);
  headers = withContentType(headers, req?.body?.mode || 'none');
  headers = applyAuth(headers, req?.auth);
  const sb = serializeBody(req?.body?.mode || 'none', req?.body?.text);
  return { method, url: built.url, headers, body: sb.body, note: sb.note || '' };
}

/** 判断 header 是否可能含密钥（脱敏用） */
export function isSensitiveHeader(name) {
  return /^(authorization|proxy-authorization|x-api-key|api-key|apikey|cookie|x-auth-token|token)$/i
    .test(String(name || '').trim());
}
