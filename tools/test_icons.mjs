/* 图标 SVG 自包含性测试 —— 防止重复 id 导致图标"过一阵变空白，刷新才恢复"
 * 运行: node tools/test_icons.mjs
 */
const { appIcon, icon, registerAppIcon, unregisterAppIcon } = await import('../src/system/sdk/icons.js');

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { process.exitCode = 1; fail++; }
}

const IDS = ['explorer', 'calculator', 'browser', 'gallery', 'music', 'pomodoro', 'about', 'thispc',
  'file-text', 'devkit', 'gitkit', 'apitest', 'codeops', 'logview', 'default', 'terminal', 'sheet',
  'storage', 'perfmon', 'ipcmon', 'javarun', 'database', 'ssh'];

/** 取出字符串里所有 id 定义与 url(#…) 引用 */
const defs = (s) => [...String(s).matchAll(/id="([^"]+)"/g)].map(m => m[1]);
const refs = (s) => [...String(s).matchAll(/url\(#([^)]+)\)/g)].map(m => m[1]);

/* ---- 每个图标自身闭合：引用必须能在同一段 SVG 里找到定义 ---- */
for (const id of IDS) {
  const svg = appIcon(id, 32);
  const unresolvable = refs(svg).filter(r => !defs(svg).includes(r));
  check(`${id}：所有 url(#…) 都能在同一段 SVG 内解析`, unresolvable.length === 0);
}

/* ---- 同名图标多次调用不产生重复 id ---- */
const many = [];
for (let i = 0; i < 12; i++) for (const id of IDS) many.push(appIcon(id, 24));
const allIds = many.flatMap(defs);
check('批量渲染后 id 全局唯一（无重复 id）', new Set(allIds).size === allIds.length);
check('重复渲染数量足够（覆盖桌面+任务栏+标题栏+开始菜单）', allIds.length > 100);

/* ---- 同一应用两次输出不同（说明做了实例级命名空间） ---- */
const a1 = appIcon('explorer', 32), a2 = appIcon('explorer', 32);
check('同一图标两次调用输出不同 id', a1 !== a2 && defs(a1)[0] !== defs(a2)[0]);
check('但几何内容一致（只有 id 被加后缀）', a1.replace(/-i\w+"/g, '"').replace(/#ngx-i\w+/g, '#ngx') === a2.replace(/-i\w+"/g, '"').replace(/#ngx-i\w+/g, '#ngx'));

/* ---- 无 defs 的图标不应凭空造 id ---- */
check('terminal 图标不含 defs（纯填充色）', defs(appIcon('terminal', 32)).length === 0);
check('未知应用回落到默认图标且可解析', refs(appIcon('no-such-app', 32)).every(r => defs(appIcon('no-such-app', 32)).includes(r)));

/* ---- 通用线形图标集不应带 id（否则同样会串） ---- */
const NAMES = ['app', 'search', 'chev-l', 'chev-r', 'chev-u', 'chev-d', 'refresh', 'home', 'folder', 'folder-plus',
  'file', 'file-text', 'markdown', 'sort', 'image', 'music', 'terminal-sm', 'gear', 'bell', 'bell-off', 'wifi',
  'volume', 'volume-x', 'battery', 'power', 'lock', 'user', 'users', 'plus', 'minus', 'check', 'x', 'info',
  'alert', 'trash', 'pencil', 'copy', 'scissors', 'clipboard', 'download', 'upload', 'external', 'grid',
  'list', 'save', 'star', 'pin', 'more-h', 'sun', 'moon', 'monitor'];
let lineIds = 0, lineEmpty = 0;
for (const n of NAMES) {
  const svg = icon(n, 16);
  lineIds += defs(svg).length;
  if (!/<(path|rect|circle|ellipse|line|polyline|polygon)/.test(svg)) lineEmpty++;
}
check('通用线形图标全部无 id 定义', lineIds === 0);
check('通用线形图标都有图形元素', lineEmpty === 0);

/* ---- 用户应用图标（.napkg 自定义）同样被命名空间化 ---- */
/** 用户图标走 <img src="data:image/svg+xml;charset=utf-8,…">，取内部 SVG 要先解码 */
const innerSvg = (html) => decodeURIComponent(String(html).split('charset=utf-8,')[1].replace(/"$/, '').replace(/^<img src="data:image\/svg\+xml;/, ''));
registerAppIcon('user-with-defs', '<defs><linearGradient id="ngx"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect fill="url(#ngx)" width="10" height="10"/>');
const u1 = innerSvg(appIcon('user-with-defs', 32)), u2 = innerSvg(appIcon('user-with-defs', 32));
check('用户图标引用可在自身解析', refs(u1).every(r => defs(u1).includes(r)));
check('用户图标多次调用 id 不撞车', defs(u1)[0] !== defs(u2)[0]);
check('用户图标仍走 img+data URL 隔离渲染', String(appIcon('user-with-defs', 32)).startsWith('<img src="data:image/svg+xml'));
unregisterAppIcon('user-with-defs');

/* ---- 快捷方式图标：mime 丢失时按正文兜底 ---- */
const { nodeIcon } = await import('../src/system/sdk/icons.js');
const { shortcutAppOf } = await import('../src/kernel/vfs/model.js');
check('shortcutAppOf 解析 {"app":"terminal"}', shortcutAppOf('{"app":"terminal"}') === 'terminal');
check('shortcutAppOf 带 args 也能取到 app', shortcutAppOf('{"app":"explorer","args":{"path":"/"}}') === 'explorer');
check('shortcutAppOf 拒绝普通 JSON', shortcutAppOf('{"name":"x","tags":["a"]}') === null);
check('shortcutAppOf 拒绝非 JSON', shortcutAppOf('hello') === null);
check('shortcutAppOf 拒绝超长输入', shortcutAppOf('{"app":"' + 'x'.repeat(5000) + '"}') === null);
check('shortcutAppOf 拒绝数组', shortcutAppOf('[{"app":"x"}]') === null);

const withMime = nodeIcon({ type: 'file', name: '终端', mime: 'app/shortcut', content: '{"app":"terminal"}' });
const lostMime = nodeIcon({ type: 'file', name: '终端', mime: 'application/octet-stream', content: '{"app":"terminal"}' });
const plainFile = nodeIcon({ type: 'file', name: 'notes', mime: 'application/octet-stream', content: 'just text' });
check('mime 完好时快捷方式用目标应用图标', withMime.includes('viewBox="0 0 48 48"') && /#23252f/.test(withMime));
check('mime 丢失后仍能按正文识别出同一应用图标', lostMime.replace(/-i\w+"/g, '"') === withMime.replace(/-i\w+"/g, '"'));
check('普通 octet-stream 文件不会被误判为快捷方式', !plainFile.includes('#23252f'));
check('目录仍用资源管理器图标', nodeIcon({ type: 'dir', name: 'x', mime: 'inode/directory' }).includes('#eda23b') || nodeIcon({ type: 'dir', name: 'x' }).includes('#eda23b'));

console.log(fail === 0 ? '\nICONS 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
