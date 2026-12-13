/* NovaOS 开发者工具箱：URL 解析纯算法（WHATWG URL，node 14 可用）
 * 解析失败不抛异常，返回 { ok:false, error }。
 */

function errMsg(e) { return String((e && e.message) || e || 'unknown error'); }

function rawParams(search) {
  const q = String(search || '').replace(/^\?/, '');
  const out = [];
  if (!q) return out;
  for (const part of q.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    out.push({ name: i < 0 ? part : part.slice(0, i), value: i < 0 ? '' : part.slice(i + 1) });
  }
  return out;
}

/**
 * 解析 URL。opts.decode=false 时 query 参数与 pathname 保持原始编码。
 * 返回 { ok, href, scheme, username, password, host, hostname, port, pathname, search, hash, origin, params:[{name,value}] }
 */
export function parseUri(input, opts) {
  const decode = !opts || opts.decode !== false;
  const s = String(input == null ? '' : input).trim();
  if (!s) return { ok: false, error: '输入为空' };
  let u;
  try { u = new URL(s); } catch (e) { return { ok: false, error: '非法 URL：' + errMsg(e) }; }
  let params;
  let pathname = u.pathname;
  if (decode) {
    params = [];
    u.searchParams.forEach((v, k) => params.push({ name: k, value: v }));
  } else {
    params = rawParams(u.search);
    try { pathname = decodeURIComponent(pathname); } catch (e) { /* 保留原样 */ }
  }
  return {
    ok: true,
    href: u.href,
    scheme: u.protocol.replace(/:$/, ''),
    username: u.username,
    password: u.password,
    host: u.host,
    hostname: u.hostname,
    port: u.port,
    pathname: pathname,
    search: u.search,
    hash: u.hash,
    origin: u.origin,
    params: params,
  };
}

/**
 * 从各部分重建 URL。parts: { scheme, username, password, host|hostname, port, pathname, query, hash }
 * query 可以是字符串（已含或不含 ?）或 [{name,value}, ...]。
 * 返回 { ok:true, url } 或 { ok:false, error }
 */
export function buildUri(parts) {
  const p = parts || {};
  try {
    const scheme = String(p.scheme || 'https').trim().replace(/:$/, '').toLowerCase();
    if (!/^[a-z][a-z0-9+.-]*$/.test(scheme)) return { ok: false, error: '非法 scheme：' + scheme };
    let auth = '';
    const user = String(p.username == null ? '' : p.username);
    const pass = String(p.password == null ? '' : p.password);
    if (user) auth = encodeURIComponent(user) + (pass ? ':' + encodeURIComponent(pass) : '') + '@';
    const host = String(p.host != null && p.host !== '' ? p.host : (p.hostname == null ? '' : p.hostname)).trim();
    if (!host) return { ok: false, error: '缺少 host' };
    let port = '';
    const portRaw = p.port == null ? '' : String(p.port).trim();
    if (portRaw !== '') {
      if (!/^\d{1,5}$/.test(portRaw)) return { ok: false, error: '非法端口：' + portRaw };
      port = ':' + portRaw;
    }
    let path = p.pathname == null ? '' : String(p.pathname);
    if (path && path.charAt(0) !== '/') path = '/' + path;
    let query = '';
    if (p.query != null && p.query !== '') {
      if (Array.isArray(p.query)) {
        const segs = [];
        for (const it of p.query) {
          if (!it) continue;
          segs.push(encodeURIComponent(String(it.name == null ? '' : it.name)) + '=' + encodeURIComponent(String(it.value == null ? '' : it.value)));
        }
        if (segs.length) query = '?' + segs.join('&');
      } else {
        query = String(p.query);
        if (query.charAt(0) !== '?') query = '?' + query;
      }
    }
    let hash = p.hash == null ? '' : String(p.hash);
    if (hash && hash.charAt(0) !== '#') hash = '#' + hash;
    const url = scheme + '://' + auth + host + port + path + query + hash;
    const u = new URL(url); // 再校验一次
    return { ok: true, url: u.href };
  } catch (e) {
    return { ok: false, error: '重建失败：' + errMsg(e) };
  }
}