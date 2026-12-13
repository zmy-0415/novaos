/* 接口调试台：响应处理（纯函数，浏览器 / Node 均可 import）
 * content-type 路由、字节格式化、JSON 树模型、curl -i 文本解析。
 */

/** content-type → 展示路由：'json' | 'image' | 'text' | 'binary' */
export function kindOf(contentType) {
  const ct = String(contentType || '').toLowerCase().split(';')[0].trim();
  if (!ct) return 'binary';
  if (ct === 'application/json' || ct === 'text/json' || ct.endsWith('+json')) return 'json';
  if (ct.startsWith('image/')) return 'image';
  if (ct.startsWith('text/') || ct === 'application/xml' || ct === 'text/xml'
    || ct.endsWith('+xml') || ct === 'application/javascript' || ct === 'application/x-javascript'
    || ct === 'application/json5' || ct === 'application/yaml' || ct.endsWith('+yaml')
    || ct === 'application/x-www-form-urlencoded') return 'text';
  return 'binary';
}

/** 字节数 → 人类可读（<1KB 用整数 B，其余保留 1 位小数） */
export function formatBytes(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return '--';
  if (v < 1024) return `${v} B`;
  const units = ['KB', 'MB', 'GB'];
  let i = -1;
  let x = v;
  do { x /= 1024; i++; } while (x >= 1024 && i < units.length - 1);
  return `${x >= 100 ? Math.round(x) : x.toFixed(1)} ${units[i]}`;
}

/** 状态码 → 配色档位（供 CSS pill 类名用） */
export function statusClass(status) {
  const s = Number(status);
  if (!Number.isFinite(s) || s <= 0) return 'err';
  if (s < 300) return 'ok';
  if (s < 400) return 'redirect';
  if (s < 500) return 'client';
  return 'server';
}

/** 状态码 → 中文短语 */
export function statusPhrase(status) {
  const map = {
    200: 'OK', 201: '已创建', 204: '无内容', 301: '永久重定向', 302: '临时重定向',
    304: '未修改', 400: '请求错误', 401: '未认证', 403: '禁止访问', 404: '未找到',
    405: '方法不允许', 408: '请求超时', 409: '冲突', 422: '无法处理', 429: '请求过多',
    500: '服务器错误', 502: '网关错误', 503: '服务不可用', 504: '网关超时',
  };
  return map[Number(status)] || '';
}

/* ---------------- JSON 树模型 ---------------- */

export const TREE_DEFAULTS = { maxDepth: 8, maxEntries: 120 };

/**
 * 把已 JSON.parse 的值转成可折叠树模型。
 * 节点：{ type:'obj'|'arr'|'prim'|'circular'|'deep', key, path, preview, count, countLabel,
 *        children:[], truncated, more }
 * 保护：循环引用（祖先链检测）标 circular；超过 maxDepth 标 deep 不再下钻；
 *       每层最多展示 maxEntries 个子节点，多余合并成 more 节点。
 */
export function buildJsonTree(value, opts = {}) {
  const { maxDepth, maxEntries } = { ...TREE_DEFAULTS, ...opts };
  const makePrim = (v, key, path) => ({
    type: 'prim',
    key,
    path,
    primType: v === null ? 'null' : typeof v,
    preview: typeof v === 'string' ? JSON.stringify(v) : String(v),
    children: [],
  });
  const walk = (v, key, path, depth, ancestors) => {
    if (v === null || typeof v !== 'object') return makePrim(v, key, path);
    if (ancestors.includes(v)) {
      return { type: 'circular', key, path, preview: '[循环引用]', children: [] };
    }
    const isArr = Array.isArray(v);
    const keys = isArr ? v.map((_, i) => i) : Object.keys(v);
    const node = {
      type: isArr ? 'arr' : 'obj',
      key,
      path,
      preview: isArr ? `[${keys.length}]` : `{${keys.length}}`,
      count: keys.length,
      countLabel: isArr ? `数组长度 ${keys.length}` : `${keys.length} 个键`,
      children: [],
      truncated: false,
      more: null,
    };
    if (depth >= maxDepth && keys.length) {
      node.truncated = true;
      node.more = { type: 'deep', key: '…', path, preview: `已达深度上限 ${maxDepth}，未展开 ${keys.length} 项`, children: [] };
      return node;
    }
    const nextAncestors = [...ancestors, v];
    const shown = keys.slice(0, maxEntries);
    for (const k of shown) {
      const childPath = path ? `${path}.${k}` : String(k);
      node.children.push(walk(v[k], String(k), childPath, depth + 1, nextAncestors));
    }
    if (keys.length > shown.length) {
      node.truncated = true;
      node.more = { type: 'deep', key: '…', path, preview: `省略 ${keys.length - shown.length} 项（条目上限 ${maxEntries}）`, children: [] };
    }
    return node;
  };
  return walk(value, null, '', 0, []);
}

/** 树节点路径 → 可用于复制的 JSON Pointer 风格片段（a.b.0.c） */
export function nodePath(node) {
  return node?.path ?? '';
}

/* ---------------- curl -i 输出解析 ---------------- */

const STATUS_RE = /^HTTP\/(\d(?:\.\d)?)\s+(\d{3})\b[ \t]*(.*)$/;

/**
 * 解析 `curl -i` 的合并输出（stdout，或 stdout+stderr 拼接）。
 * 支持：HTTP/2 与 HTTP/1.1 状态行、CRLF、多组响应（-L 重定向链取最后一组）、
 *       多行折叠头（后续行以空白开头续接上一头）、同名多头（如多个 Set-Cookie）全保留。
 * 返回 { status, statusText, httpVersion, headers: [[k,v]], headerMap: {小写k: [v...]}, body }。
 * 解析不出状态行时 status=0，body 放全文。
 */
export function parseCurlOutput(text) {
  const norm = String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = norm.split('\n');
  const result = { status: 0, statusText: '', httpVersion: '', headers: [], headerMap: {}, body: '' };

  let i = 0;
  let first = -1;
  for (let j = 0; j < lines.length; j++) {
    if (STATUS_RE.test(lines[j])) { first = j; break; }
  }
  if (first < 0) { result.body = norm.trim(); return result; }
  i = first;

  const applyBlock = (block) => {
    result.status = block.status;
    result.statusText = block.statusText;
    result.httpVersion = 'HTTP/' + block.version;
    result.headers = block.headers;
    result.body = block.body ?? '';
    result.headerMap = {};
    for (const [k, v] of block.headers) {
      const lk = k.toLowerCase();
      if (!result.headerMap[lk]) result.headerMap[lk] = [];   // Node 14 兼容：不用 ||=
      result.headerMap[lk].push(v);
    }
  };
  const looksLikeStatus = (idx) => idx < lines.length && STATUS_RE.test(lines[idx]);

  while (i < lines.length) {
    const m = STATUS_RE.exec(lines[i]);
    if (!m) { i++; continue; }
    const block = { version: m[1], status: Number(m[2]), statusText: m[3].trim(), headers: [], bodyLines: [] };
    i++;
    // 头部区：直到空行 / 新状态行 / 结束
    while (i < lines.length && lines[i] !== '' && !looksLikeStatus(i)) {
      const line = lines[i];
      if (/^[ \t]/.test(line) && block.headers.length) {
        const last = block.headers[block.headers.length - 1];
        last[1] = (last[1] + ' ' + line.trim()).trim();
        i++;
        continue;
      }
      const colon = line.indexOf(':');
      if (colon > 0) block.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
      i++;
    }
    if (i < lines.length && lines[i] === '') i++;   // 吃掉空行
    // body 区：直到下一个状态行（重定向链里前一响应的 body 被丢弃）
    while (i < lines.length && !looksLikeStatus(i)) {
      block.bodyLines.push(lines[i]);
      i++;
    }
    let body = block.bodyLines.join('\n');
    // 头部区后没有空行分隔（无 body 的响应）时，去掉尾部换行带来的空 body
    if (!block.bodyLines.length) body = '';
    block.body = body;
    applyBlock(block);
  }
  return result;
}

/** 剥掉 curl 进度条噪声行（形如 "  0     0    0     0 ..." 与 "% Total ... "）；解析前可先过一遍 */
export function stripCurlNoise(text) {
  return String(text ?? '')
    .split('\n')
    .filter((l) => !/^\s*%\s*(Total|Current)/.test(l) && !/^\s+\d[\d\s.]*(--:--|\d\d:)/.test(l))
    .join('\n');
}
