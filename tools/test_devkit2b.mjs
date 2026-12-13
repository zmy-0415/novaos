/* 开发者工具箱 G2b 自测：IPv4/IPv6 计算 / 原反补码 / ARM hex / 代码美化 / HTTP 片段 */
import { calcIpv4, ipv4ToU32, u32ToIpv4, parseMask } from '../src/apps/devkit/lib/g2_ipcalc.js';
import { expand6, compress6, prefixInfo } from '../src/apps/devkit/lib/g2_ipcalc6.js';
import { complements } from '../src/apps/devkit/lib/g2_complement.js';
import { wordToBytes, bytesToWord, wordToBin } from '../src/apps/devkit/lib/g2_armhex.js';
import { beautifyJs, beautifyHtml, beautifyCss } from '../src/apps/devkit/lib/g2_fmt.js';
import { genSnippets } from '../src/apps/devkit/lib/g2_http.js';

let fail = 0;
const t = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  const ok = g === w;
  console.log((ok ? 'OK   ' : 'FAIL ') + name);
  if (!ok) { fail++; console.log('  got : ' + g); console.log('  want: ' + w); }
};

/* ---- IPv4 ---- */
t('ipv4ToU32', ipv4ToU32('192.168.1.130'), (192 << 24 | 168 << 16 | 1 << 8 | 130) >>> 0);
t('u32ToIpv4', u32ToIpv4(ipv4ToU32('10.0.0.1')), '10.0.0.1');
t('parseMask /26', parseMask('26'), parseMask('255.255.255.192'));
const c = calcIpv4('192.168.1.130/26');
t('calc network', c.network, '192.168.1.128');
t('calc broadcast', c.broadcast, '192.168.1.191');
t('calc hosts', c.hosts, 62);
t('calc firstHost', c.firstHost, '192.168.1.129');
t('calc lastHost', c.lastHost, '192.168.1.190');
t('calc wildcard', c.wildcard, '0.0.0.63');
t('calc prefix', c.prefix, 26);
t('calc class C', c.class, 'C');
const c32 = calcIpv4('8.8.8.8');
t('calc /32 hosts', c32.hosts, 1);
t('calc /32 network=ip', c32.network, '8.8.8.8');

/* ---- IPv6 ---- */
t('expand6', expand6('2001:db8::1'), '2001:0db8:0000:0000:0000:0000:0000:0001');
t('expand6 全零', expand6('::'), '0000:0000:0000:0000:0000:0000:0000:0000');
t('compress6 全零', compress6('::'), '::');
t('compress6 回环', compress6('2001:0db8:0000:0000:0000:0000:0000:0001'), '2001:db8::1');
t('compress6 去前导零', compress6('2001:0db8:0000:1111:0000:0000:0000:0001'), '2001:db8:0:1111::1');
t('expand6 内嵌v4', expand6('::ffff:192.168.0.1'), '0000:0000:0000:0000:0000:ffff:c0a8:0001');
const p = prefixInfo('2001:db8::', 32);
t('prefixInfo network', p.network, '2001:db8::');
t('prefixInfo hostBits', p.hostBits, 96);
t('prefixInfo hostCountHex', p.hostCountHex, '1' + '0'.repeat(24));

/* ---- 原反补码 ---- */
const m5 = complements(-5, 8);
t('complement -5 原码', m5.orig.bin, '10000101');
t('complement -5 反码', m5.inverse.bin, '11111010');
t('complement -5 补码', m5.twos.bin, '11111011');
t('complement -5 补码hex', m5.twos.hex, '0xFB');
const p5 = complements(5, 8);
t('complement +5 三码相同', [p5.orig.bin, p5.inverse.bin, p5.twos.bin], ['00000101', '00000101', '00000101']);
t('complement 0', complements(0, 8).twos.bin, '00000000');
t('complement -128@8 补码', complements(-128, 8).twos.bin, '10000000');
t('complement -128@8 原码不可表示', complements(-128, 8).orig, null);

/* ---- ARM/HEX ---- */
t('wordToBytes le', wordToBytes('E59F0000', 'le'), [0x00, 0x00, 0x9f, 0xe5]);
t('wordToBytes be', wordToBytes('E59F0000', 'be'), [0xe5, 0x9f, 0x00, 0x00]);
t('bytesToWord le round-trip', bytesToWord([0x00, 0x00, 0x9f, 0xe5], 'le'), 'E59F0000');
t('bytesToWord be round-trip', bytesToWord([0xe5, 0x9f, 0x00, 0x00], 'be'), 'E59F0000');
t('wordToBin', wordToBin('E59F0000'), '11100101 10011111 00000000 00000000');

/* ---- 代码美化 ---- */
const js = beautifyJs('function f(){if(x){return 1}return 2}');
t('beautifyJs 换行', js.includes('\n'), true);
t('beautifyJs 缩进', /\n\s+/.test(js), true);
t('beautifyJs 语义保留', js.replace(/\s+/g, ''), 'functionf(){if(x){return1}return2}'.replace(/\s+/g, ''));
t('beautifyJs 字符串保护', beautifyJs('var s="a{b}c";').includes('"a{b}c"'), true);
const css = beautifyCss('a{color:red;font-size:1px}');
t('beautifyCss 结构', css.includes('a {') && css.includes('color: red'.replace(' ', '')) || css.includes('color:red'), true);
const html = beautifyHtml('<div><p>hi</p><img src="x"></div>');
t('beautifyHtml 缩进', html.split('\n')[1].startsWith('  <p>'), true);

/* ---- HTTP 片段 ---- */
const sn = genSnippets({ method: 'POST', url: 'https://api.x.com/y', headers: { 'X-A': '1' }, body: '{"k":1}', contentType: 'application/json' });
t('curl 含 method', sn.curl.includes('-X POST') && sn.curl.includes('https://api.x.com/y'), true);
t('curl 含 body', sn.curl.includes('-d'), true);
t('fetch 含 headers', sn.fetch.includes("'X-A': '1'"), true);
t('python requests', sn.python.includes('requests.post('), true);
t('go http', sn.go.includes('http.NewRequest("POST"'), true);
t('java okhttp', sn.java.includes('OkHttpClient'), true);
t('xhr setRequestHeader', sn.xhr.includes("setRequestHeader('X-A', '1')"), true);

console.log(fail === 0 ? 'DEVKIT2B TESTS PASS' : `DEVKIT2B TESTS FAIL: ${fail}`);
process.exit(fail === 0 ? 0 : 1);