/* 开发者工具箱 G1 自测：序列化 / URI 解析 / 颜色 / 日期时间 lib */
import { toQueryString, toFormUrlEncoded, fromQueryString, flatten, unflatten } from '../src/apps/devkit/lib/g1_serial.js';
import { parseUri, buildUri } from '../src/apps/devkit/lib/g1_uri.js';
import { parseColor, rgbToHsl, hslToRgb, rgbToHex, formatRgb, formatHsl } from '../src/apps/devkit/lib/g1_color.js';
import { pad2, daysInMonth, addDays, addMonths, diffDays } from '../src/apps/devkit/lib/g1_datetime.js';

let fail = 0;
const t = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  const ok = g === w;
  console.log((ok ? 'OK   ' : 'FAIL ') + name);
  if (!ok) { fail++; console.log('  got : ' + g); console.log('  want: ' + w); }
};

/* ---- g1_serial ---- */
t('toQueryString 嵌套', toQueryString({ a: 1, b: { c: 'x y' } }), 'a=1&b.c=x%20y');
t('toFormUrlEncoded 空格→+', toFormUrlEncoded({ a: 'x y' }), 'a=x+y');
t('fromQueryString 点键展开', fromQueryString('a=1&b.c=x%20y'), { a: '1', b: { c: 'x y' } });
t('fromQueryString form + →空格', fromQueryString('a=x+y', true), { a: 'x y' });
t('flatten', flatten({ a: { b: 1 }, c: [1, 2] }), { 'a.b': 1, c: [1, 2] });
t('unflatten', unflatten({ 'a.b': 1, 'a.c': 2 }), { a: { b: 1, c: 2 } });
t('query round-trip', fromQueryString(toQueryString({ user: { name: 'nova' }, n: 3 })), { user: { name: 'nova' }, n: '3' });

/* ---- g1_uri ---- */
const u = parseUri('https://u:p@example.com:8080/a/b?x=1&y=%E4%B8%AD%E6%96%87#h');
t('parseUri ok', u.ok, true);
t('parseUri scheme', u.scheme, 'https');
t('parseUri host', u.host, 'example.com:8080');
t('parseUri port', u.port, '8080');
t('parseUri user', u.username, 'u');
t('parseUri pathname', u.pathname, '/a/b');
t('parseUri hash', u.hash, '#h');
t('parseUri params 解码', u.params, [{ name: 'x', value: '1' }, { name: 'y', value: '中文' }]);
t('parseUri 非法', parseUri('not a url').ok, false);
t('parseUri 空', parseUri('').ok, false);
const b = buildUri({ scheme: 'https', host: 'a.com', pathname: '/x', query: 'a=1' });
t('buildUri ok', b.ok, true);
t('buildUri url', b.url, 'https://a.com/x?a=1');
t('buildUri 缺 host', buildUri({ scheme: 'https' }).ok, false);

/* ---- g1_color ---- */
t('parseColor hex', [parseColor('#ff0000').r, parseColor('#ff0000').g, parseColor('#ff0000').b], [255, 0, 0]);
t('parseColor 短 hex', [parseColor('#f00').r, parseColor('#f00').g, parseColor('#f00').b], [255, 0, 0]);
t('parseColor rgb', [parseColor('rgb(255, 128, 0)').r, parseColor('rgb(255, 128, 0)').g, parseColor('rgb(255, 128, 0)').b], [255, 128, 0]);
t('parseColor hsl 红', [parseColor('hsl(0, 100%, 50%)').r, parseColor('hsl(0, 100%, 50%)').g, parseColor('hsl(0, 100%, 50%)').b], [255, 0, 0]);
t('parseColor 非法', parseColor('not-a-color').ok, false);
t('rgbToHex', rgbToHex(255, 0, 0), '#ff0000');
t('rgbToHsl 红', rgbToHsl(255, 0, 0), { h: 0, s: 100, l: 50 });
t('hslToRgb 绿', hslToRgb(120, 100, 50), { r: 0, g: 255, b: 0 });
t('formatRgb alpha', formatRgb(255, 0, 0, 0.5), 'rgba(255, 0, 0, 0.5)');
t('formatHsl', formatHsl(0, 100, 50), 'hsl(0, 100%, 50%)');

/* ---- g1_datetime ---- */
t('pad2', pad2(5), '05');
t('daysInMonth 闰年2月', daysInMonth(2024, 1), 29);
t('daysInMonth 平年2月', daysInMonth(2023, 1), 28);
t('addDays', addDays(new Date(2026, 11, 8), 1).getDate(), 9);
t('addMonths 钳制', addMonths(new Date(2024, 0, 31), 1, true).getDate(), 29); /* 2024-02-29 闰年 */
t('diffDays', diffDays(new Date(2026, 11, 8), new Date(2026, 11, 9)), 1);

console.log(fail === 0 ? 'DEVKIT1 TESTS PASS' : `DEVKIT1 TESTS FAIL: ${fail}`);
process.exit(fail === 0 ? 0 : 1);