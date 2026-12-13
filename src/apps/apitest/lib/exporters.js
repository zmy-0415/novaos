/* 接口调试台：代码片段导出（纯函数，浏览器 / Node 均可 import）
 * 输入统一为 lib/build.js 组装后的 { method, url, headers: [[k,v]], body }。
 * redact 为真时，Authorization / api key 等敏感头的值替换成占位符。
 */
import { isSensitiveHeader } from './build.js';

export const REDACTED = '<替换为真实密钥>';

/** 敏感头判定：标准敏感名，或名字与请求里配置的 apikey header 名一致 */
export function sensitiveNames(auth) {
  const extra = [];
  if (auth?.type === 'apikey' && (auth.in ?? 'header') === 'header') {
    const k = String(auth.key ?? '').trim();
    if (k) extra.push(k.toLowerCase());
  }
  return extra;
}

/** 计算导出用 headers：按需脱敏，返回 [[k, v]] */
export function exportHeaders(headers, { redact = true, auth = null } = {}) {
  const extra = sensitiveNames(auth);
  return (headers || []).map(([k, v]) => {
    const lk = k.toLowerCase();
    const hide = redact && (isSensitiveHeader(k) || extra.includes(lk));
    return [k, hide ? REDACTED : v];
  });
}

/* ---------------- shell ---------------- */

/** POSIX 单引号安全包裹：内部的 ' 改写为 '\'' */
export function shQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

export function toCurl(req, opts = {}) {
  const { method = 'GET', url = '', body = null } = req;
  const headers = exportHeaders(req.headers, opts);
  const parts = [`curl -X ${method} ${shQuote(url)}`];
  for (const [k, v] of headers) parts.push(`  -H ${shQuote(`${k}: ${v}`)}`);
  if (body != null && body !== '') parts.push(`  --data-raw ${shQuote(body)}`);
  return parts.join(' \\\n');
}

/**
 * 供宿主桥接直接执行的单行 curl（带 -i，便于解析回状态/头/正文）。
 * shell='cmd'：Windows cmd.exe 语义（双引号包裹，内部引号转 \"，压掉换行）；
 * shell='posix'：单引号语义。不脱敏（本机自用），follow=false 时禁止重定向。
 */
export function buildCurlExec(req, { follow = true, timeoutMs = 15000, shell = 'posix' } = {}) {
  const q = shell === 'cmd' ? cmdQuote : shQuote;
  const parts = ['curl', '-i', '-sS', '--compressed'];
  parts.push('-X', req.method || 'GET');
  if (!follow) parts.push('--max-redirs', '0');
  if (timeoutMs > 0) parts.push('--max-time', String(Math.ceil(timeoutMs / 1000)));
  for (const [k, v] of req.headers || []) parts.push('-H', q(`${k}: ${v}`));
  if (req.body != null && req.body !== '') parts.push('--data-raw', q(req.body));
  parts.push(q(req.url || ''));
  return parts.join(' ');
}

/** cmd.exe 双引号包裹：内部 " 转 \"，换行压成空格（cmd 引号内 &|^<> 为字面量，无需处理） */
export function cmdQuote(s) {
  const cleaned = String(s)
    .replace(/\r?\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
  return `"${cleaned}"`;
}

/** URL 里 query 键命中敏感名（token/key/secret/pass 等）时把值打码：历史列表展示用 */
export function maskUrl(url) {
  const s = String(url ?? '');
  const qAt = s.indexOf('?');
  if (qAt < 0) return s;
  const hashAt = s.indexOf('#', qAt);
  const head = s.slice(0, qAt + 1);
  const tail = hashAt >= 0 ? s.slice(hashAt) : '';
  const query = hashAt >= 0 ? s.slice(qAt + 1, hashAt) : s.slice(qAt + 1);
  const masked = query.split('&').map((pair) => {
    const eq = pair.indexOf('=');
    if (eq < 0) return pair;
    const k = pair.slice(0, eq);
    return /^(?:[a-z0-9_-]*(?:token|key|secret|password|passwd|pwd|sig|signature|auth))[a-z0-9_-]*$/i.test(k)
      ? `${k}=***`
      : pair;
  }).join('&');
  return head + masked + tail;
}

/* ---------------- JavaScript fetch ---------------- */

/** JS 字符串字面量（单引号，转义反斜杠/单引号/换行/制表符） */
export function jsStr(s) {
  const esc = String(s)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  return `'${esc}'`;
}

export function toFetch(req, opts = {}) {
  const headers = exportHeaders(req.headers, opts);
  const lines = ['const res = await fetch(' + jsStr(req.url) + ', {'];
  lines.push(`  method: ${jsStr(req.method || 'GET')},`);
  if (headers.length) {
    lines.push('  headers: {');
    for (const [k, v] of headers) lines.push(`    ${jsStr(k)}: ${jsStr(v)},`);
    lines.push('  },');
  }
  if (req.body != null && req.body !== '') lines.push(`  body: ${jsStr(req.body)},`);
  lines.push('});');
  lines.push('const data = await res.text();');
  lines.push('console.log(res.status, data);');
  return lines.join('\n');
}

/* ---------------- Python requests ---------------- */

/** Python 字符串字面量（双引号，转义反斜杠/引号/换行/制表符，非可打印字符转 \\xNN） */
export function pyStr(s) {
  let out = '"';
  for (const ch of String(s)) {
    const code = ch.codePointAt(0);
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20 || code === 0x7f) out += '\\x' + code.toString(16).padStart(2, '0');
    else out += ch;
  }
  return out + '"';
}

export function toPython(req, opts = {}) {
  const headers = exportHeaders(req.headers, opts);
  const lines = ['import requests'];
  lines.push('');
  lines.push(`url = ${pyStr(req.url)}`);
  if (headers.length) {
    lines.push('headers = {');
    for (const [k, v] of headers) lines.push(`    ${pyStr(k)}: ${pyStr(v)},`);
    lines.push('}');
  }
  if (req.body != null && req.body !== '') lines.push(`payload = ${pyStr(req.body)}`);
  const argHeaders = headers.length ? ', headers=headers' : '';
  const argBody = (req.body != null && req.body !== '') ? ', data=payload' : '';
  lines.push('');
  lines.push(`resp = requests.request(${pyStr(req.method || 'GET')}, url${argHeaders}${argBody})`);
  lines.push('print(resp.status_code, resp.text)');
  return lines.join('\n');
}
