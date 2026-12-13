/* 接口调试台自测：vars 替换 / build 组装 / exporters 导出 / resp 响应处理 */
import { extractVars, resolveVars, envMap, resolveDeep } from '../src/apps/apitest/lib/vars.js';
import { buildUrl, mergeHeaders, withContentType, applyAuth, basicAuthHeader, authQueryParams, serializeBody, buildRequest, b64, isSensitiveHeader } from '../src/apps/apitest/lib/build.js';
import { shQuote, cmdQuote, toCurl, toFetch, toPython, exportHeaders, REDACTED, maskUrl, buildCurlExec } from '../src/apps/apitest/lib/exporters.js';
import { kindOf, formatBytes, statusClass, buildJsonTree, parseCurlOutput } from '../src/apps/apitest/lib/resp.js';

let fail = 0;
function check(name, cond) { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`); if (!cond) { process.exitCode = 1; fail++; } }
const eq = (name, got, want) => check(name + `（期望 ${JSON.stringify(want)}，实得 ${JSON.stringify(got)}）`, JSON.stringify(got) === JSON.stringify(want));

/* ---------------- lib/vars.js ---------------- */
eq('vars 单个替换', resolveVars('{{host}}/api', { host: 'a.com' }), { text: 'a.com/api', missing: [] });
eq('vars 多次出现全部替换', resolveVars('{{h}}-{{h}}', { h: 'x' }).text, 'x-x');
eq('vars 名两侧空白容错', resolveVars('{{ h }}', { h: 'v' }).text, 'v');
eq('vars 未定义保留原文并入 missing', resolveVars('{{a}}{{b}}', { a: 'A' }), { text: 'A{{b}}', missing: ['b'] });
eq('vars 缺失去重', resolveVars('{{b}}{{b}}{{c}}', {}).missing.length, 2);
eq('vars 嵌套写法不误食', resolveVars('{{{{a}}}}', { a: 'V' }).text, '{{V}}');
eq('vars 花括号残缺不匹配', resolveVars('{{a} b}', {}), { text: '{{a} b}', missing: [] });
eq('vars 非字符串值安全（数字）', resolveVars('n={{n}}', { n: 42 }).text, 'n=42');
eq('vars 对象值 JSON 化', resolveVars('o={{o}}', { o: { k: 1 } }).text, 'o={"k":1}');
eq('vars null 值视为缺失', resolveVars('{{x}}', { x: null }).missing, ['x']);
eq('vars 空文本', resolveVars('', {}), { text: '', missing: [] });
eq('vars extractVars 顺序去重', extractVars('{{b}} {{a}} {{b}}'), ['b', 'a']);
eq('vars envMap 跳过禁用', envMap([{ k: 'a', v: '1', on: true }, { k: 'b', v: '2', on: false }]), { a: '1' });
eq('vars envMap 后出现覆盖', envMap([{ k: 'a', v: '1' }, { k: 'a', v: '2' }]), { a: '2' });
{
  const r = resolveDeep({ url: '{{h}}/x', list: ['{{h}}', 3, { k: '{{missing}}' }] }, { h: 'H' });
  eq('vars 深度替换对象+数组', r.value, { url: 'H/x', list: ['H', 3, { k: '{{missing}}' }] });
  eq('vars 深度替换缺失汇总', r.missing, ['missing']);
}

/* ---------------- lib/build.js ---------------- */
eq('build b64 UTF-8 中文', b64('用户:p'), Buffer.from('用户:p', 'utf8').toString('base64'));
eq('build b64 已知值', b64('admin:123'), 'YWRtaW46MTIz');
eq('buildUrl 空 query 直加', buildUrl('https://a.com/x', [{ k: 'q', v: '1', on: true }]).url, 'https://a.com/x?q=1');
eq('buildUrl 已有 query 用 & 追加', buildUrl('https://a.com/x?a=1', [{ k: 'b', v: '2', on: true }]).url, 'https://a.com/x?a=1&b=2');
eq('buildUrl 尾部裸问号不产生 &&', buildUrl('https://a.com/x?', [{ k: 'b', v: '2', on: true }]).url, 'https://a.com/x?b=2');
eq('buildUrl 片段保留在最后', buildUrl('https://a.com/x#frag', [{ k: 'b', v: '2', on: true }]).url, 'https://a.com/x?b=2#frag');
eq('buildUrl 已有 query+片段', buildUrl('https://a.com/x?a=1#h', [{ k: 'b', v: '中文 &=', on: true }]).url, 'https://a.com/x?a=1&b=%E4%B8%AD%E6%96%87%20%26%3D#h');
eq('buildUrl 编码特殊字符', buildUrl('https://a.com/x', [{ k: 'a b', v: 'c&d', on: true }]).url, 'https://a.com/x?a%20b=c%26d');
eq('buildUrl 跳过禁用与空键', buildUrl('https://a.com/x', [{ k: '', v: '1', on: true }, { k: 'a', v: '9', on: false }]).url, 'https://a.com/x');
check('buildUrl 相对路径报错', !!buildUrl('/api/users', []).error);
check('buildUrl 无协议报错', !!buildUrl('a.com/x', []).error);
check('buildUrl 空 URL 报错', !!buildUrl('', []).error);
eq('buildUrl 无参数原样返回', buildUrl('https://a.com/x?a=1#h', []).url, 'https://a.com/x?a=1#h');

eq('mergeHeaders 过滤禁用/空键', mergeHeaders([{ k: 'A', v: '1', on: true }, { k: 'B', v: '2', on: false }, { k: ' ', v: '3' }]), [['A', '1']]);
eq('mergeHeaders 重复键合并（不区分大小写）', mergeHeaders([{ k: 'Set-Cookie', v: 'a=1' }, { k: 'set-cookie', v: 'b=2' }]), [['Set-Cookie', 'a=1, b=2']]);
eq('withContentType json 自动补', withContentType([], 'json'), [['Content-Type', 'application/json']]);
eq('withContentType 不覆盖已有', withContentType([['content-type', 'text/plain']], 'json'), [['content-type', 'text/plain']]);
eq('withContentType raw 不补', withContentType([], 'raw'), []);
eq('basicAuthHeader', basicAuthHeader('admin', '123'), 'Basic YWRtaW46MTIz');
eq('basicAuthHeader 中文密码', basicAuthHeader('u', '密码'), 'Basic ' + Buffer.from('u:密码', 'utf8').toString('base64'));
eq('applyAuth bearer 覆盖旧 Authorization', applyAuth([['Authorization', 'Basic x']], { type: 'bearer', value: 'T' }), [['Authorization', 'Bearer T']]);
eq('applyAuth apikey 头（默认名兜底）', applyAuth([], { type: 'apikey', key: ' ', value: 'V', in: 'header' }), [['X-API-Key', 'V']]);
eq('applyAuth none 原样', applyAuth([['A', 'b']], { type: 'none' }), [['A', 'b']]);
eq('authQueryParams in=query', authQueryParams({ type: 'apikey', key: 'api_key', value: 'K', in: 'query' }), [{ k: 'api_key', v: 'K', on: true }]);
eq('authQueryParams in=header 不注入', authQueryParams({ type: 'apikey', key: 'k', value: 'v', in: 'header' }), []);
eq('serializeBody none', serializeBody('none', 'x'), { body: null });
eq('serializeBody json 原样', serializeBody('json', '{"a":1}').body, '{"a":1}');
eq('serializeBody urlencoded 按行编码', serializeBody('urlencoded', 'a=1 2\nb=x&y').body, 'a=1%202&b=x%26y');
eq('serializeBody urlencoded &分隔', serializeBody('urlencoded', 'a=中&b=2').body, 'a=%E4%B8%AD&b=2');
eq('serializeBody urlencoded 空文本', serializeBody('urlencoded', '  ').body, null);
check('serializeBody form 给出 boundary 说明', /boundary/.test(serializeBody('form', 'x').note || ''));
{
  const r = buildRequest({
    method: 'post', url: 'https://a.com/login',
    params: [{ k: 'src', v: 'ui', on: true }],
    headers: [{ k: 'X-A', v: '1', on: true }],
    body: { mode: 'json', text: '{"u":1}' },
    auth: { type: 'bearer', value: 'TK' },
  });
  eq('buildRequest 大写方法', r.method, 'POST');
  eq('buildRequest URL', r.url, 'https://a.com/login?src=ui');
  eq('buildRequest headers 合成', r.headers, [['X-A', '1'], ['Content-Type', 'application/json'], ['Authorization', 'Bearer TK']]);
  eq('buildRequest body', r.body, '{"u":1}');
}
check('buildRequest 相对地址报错', !!buildRequest({ url: 'x/y' }).error);
check('buildRequest 未替换的模板地址同样报错（替换应先于组装）', !!buildRequest({ url: '{{baseUrl}}/login' }).error);
eq('isSensitiveHeader authorization', isSensitiveHeader('Authorization'), true);
eq('isSensitiveHeader 普通头', isSensitiveHeader('Accept'), false);
eq('isSensitiveHeader apikey 变体', [isSensitiveHeader('X-API-Key'), isSensitiveHeader('Cookie')], [true, true]);

/* ---------------- lib/exporters.js ---------------- */
eq('shQuote 普通串', shQuote("it's a 'test'"), "'it'\\''s a '\\''test'\\'''");
eq('shQuote 含换行保留', shQuote('a\nb'), "'a\nb'");
eq('cmdQuote 双引号转义', cmdQuote('a"b'), '"a\\"b"');
eq('cmdQuote 换行压平', cmdQuote('a\r\nb'), '"a b"');
{
  const req = { method: 'POST', url: "https://a.com/x?a='1", headers: [['Authorization', 'Bearer secret'], ['Accept', '*/*']], body: '{"k":"v"}' };
  const curl = toCurl(req, { redact: true });
  check('toCurl 脱敏密钥', curl.includes(REDACTED) && !curl.includes('secret'));
  check('toCurl 单引号转义', curl.includes(`'https://a.com/x?a='\\''1'`));
  check('toCurl 多行头与 body', curl.includes(' -H ') && curl.includes('--data-raw'));
  check('toCurl 关闭脱敏含原值', toCurl(req, { redact: false }).includes('Bearer secret'));
  const js = toFetch(req, { redact: true });
  check('toFetch 方法+body', js.includes("method: 'POST'") && js.includes("body: '{\"k\":\"v\"}'"));
  check('toFetch 引号转义', js.includes("fetch('https://a.com/x?a=\\'1'"));
  const py = toPython(req, { redact: false });
  check('toPython requests.request', py.includes('requests.request("POST", url') && py.includes('headers=headers') && py.includes('data=payload'));
  check('toPython 双引号转义', toPython({ method: 'GET', url: 'a"b', headers: [], body: null }).includes('\\"b'));
}
eq('exportHeaders 自定义 apikey 名也脱敏', exportHeaders([['MyKey', 'v']], { redact: true, auth: { type: 'apikey', key: 'MyKey', in: 'header' } }), [['MyKey', REDACTED]]);
eq('exportHeaders 不脱敏时原样', exportHeaders([['Authorization', 'Basic x']], { redact: false }), [['Authorization', 'Basic x']]);
eq('maskUrl 敏感 query 打码', maskUrl('https://a.com/x?token=abc&page=2'), 'https://a.com/x?token=***&page=2');
eq('maskUrl 无 query 原样', maskUrl('https://a.com/x'), 'https://a.com/x');
eq('maskUrl 片段保留', maskUrl('https://a.com/x?api_key=1#h'), 'https://a.com/x?api_key=***#h');
{
  const cmd = buildCurlExec({ method: 'PUT', url: 'http://x/a', headers: [['Authorization', 'Bearer s']], body: 'b' }, { follow: false, timeoutMs: 8000, shell: 'posix' });
  check('buildCurlExec 带 -i 与禁跳转', cmd.includes('-i') && cmd.includes('--max-redirs 0') && cmd.includes('--max-time 8'));
  check('buildCurlExec 单行且含 body/url', !cmd.includes('\n') && cmd.includes("'http://x/a'") && cmd.includes("Bearer s"));
  check('buildCurlExec cmd 壳用双引号', buildCurlExec({ method: 'GET', url: 'http://x/a', headers: [] }, { shell: 'cmd' }).includes('"http://x/a"'));
}

/* ---------------- lib/resp.js ---------------- */
eq('kindOf json', kindOf('application/json; charset=utf-8'), 'json');
eq('kindOf +json', kindOf('application/vnd.api+json'), 'json');
eq('kindOf image', kindOf('image/png'), 'image');
eq('kindOf text', kindOf('text/html'), 'text');
eq('kindOf xml 按文本', kindOf('application/xml'), 'text');
eq('kindOf 未知为二进制', kindOf('application/zip'), 'binary');
eq('kindOf 空为二进制', kindOf(''), 'binary');
eq('formatBytes 字节', formatBytes(999), '999 B');
eq('formatBytes KB', formatBytes(2048), '2.0 KB');
eq('formatBytes MB', formatBytes(3.5 * 1024 * 1024), '3.5 MB');
eq('formatBytes GB', formatBytes(5 * 1024 ** 3), '5.0 GB');
eq('formatBytes 非法', formatBytes(-1), '--');
eq('statusClass 2xx/4xx/5xx/0', [statusClass(204), statusClass(301), statusClass(404), statusClass(500), statusClass(0)], ['ok', 'redirect', 'client', 'server', 'err']);
{
  const tree = buildJsonTree({ a: 1, b: { c: [1, 2, 3] } });
  eq('jsonTree 根类型与计数', [tree.type, tree.count, tree.countLabel], ['obj', 2, '2 个键']);
  eq('jsonTree 路径拼接', tree.children[1].children[0].path, 'b.c');
  eq('jsonTree 数组长度提示', tree.children[1].children[0].countLabel, '数组长度 3');
  const deep = buildJsonTree({ a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }, { maxDepth: 3 });
  check('jsonTree 深度上限截断', !!deep.children[0].children[0].children[0].truncated);
  const wide = buildJsonTree(Object.fromEntries(Array.from({ length: 130 }, (_, i) => ['k' + i, i])), { maxEntries: 120 });
  eq('jsonTree 条目上限', [wide.children.length, wide.truncated], [120, true]);
  check('jsonTree 上限提示语', /省略 10 项/.test(wide.more.preview));
  const cyc = { name: 'x' }; cyc.self = cyc;
  const ct = buildJsonTree(cyc);
  eq('jsonTree 循环引用标记', ct.children[1].type, 'circular');
  eq('jsonTree 原始值 null', buildJsonTree(null).type, 'prim');
}
{
  const p = parseCurlOutput('HTTP/1.1 301 Moved Permanently\r\nLocation: /new\r\n\r\nold body\r\nHTTP/2 200\r\ndate: Tue, 01 Jan 2026 00:00:00 GMT\r\ncontent-type: application/json\r\nset-cookie: a=1; Path=/\r\nset-cookie: b=2; Path=/\r\nx-long: first\r\n    continued\r\n\r\n{"ok":true}\r\n末尾');
  eq('curl 解析取末组状态', [p.status, p.statusText, p.httpVersion], [200, '', 'HTTP/2']);
  eq('curl 解析 body（保留内部空行与多行）', p.body, '{"ok":true}\n末尾');
  eq('curl 解析多组 Set-Cookie 全保留', p.headerMap['set-cookie'], ['a=1; Path=/', 'b=2; Path=/']);
  eq('curl 解析折叠头续接', p.headers.find(([k]) => k === 'x-long')[1], 'first continued');
  eq('curl 解析头名小写索引', p.headerMap['content-type'], ['application/json']);
  const p2 = parseCurlOutput('HTTP/2 404 Not Found\n\n');
  eq('curl 解析空 body', [p2.status, p2.statusText, p2.body], [404, 'Not Found', '']);
  const p3 = parseCurlOutput('curl: (7) Failed to connect');
  eq('curl 解析无状态行', [p3.status, p3.body], [0, 'curl: (7) Failed to connect']);
  const p4 = parseCurlOutput('HTTP/1.0 502 Bad Gateway\r\nServer: nginx\r\n\r\n');
  eq('curl 解析 HTTP/1.0', [p4.status, p4.headers], [502, [['Server', 'nginx']]]);
}

console.log(fail === 0 ? '\nAPITEST TESTS PASS' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
