/* NovaOS 功能优化专项测试
 * 覆盖：开始菜单命令匹配/动作、壁纸循环、设置 flush 立即落盘、进程会话 flushSession。
 * 不启动浏览器：只依赖可在 Node 中直接求值的系统模块。
 */
let fail = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
  if (!cond) { fail++; process.exitCode = 1; }
}

const { COMMANDS, matchCommands } = await import('../src/system/shell/commands.js');
const { WALLPAPERS, nextWallpaperId, wallpaperTone } = await import('../src/system/shell/wallpapers.js');
const { settings } = await import('../src/system/services/settings.js');
const { vfs } = await import('../src/system/services/fs.js');
const { ipc } = await import('../src/kernel/bus.js');
const { configureProcessHost, processMgr } = await import('../src/kernel/process.js');
const { BUILTIN } = await import('../src/apps/catalog.js');

/* ---------------- 开发辅助应用 / 事件总线旁路 ---------------- */
check('新增开发辅助应用已登记', ['storage', 'perfmon', 'ipcmon'].every(id => BUILTIN.some(a => a.id === id)));
{
  const seen = [];
  const off = ipc.tap(ev => seen.push(ev));
  ipc.emit('probe/tap', { v: 1 });
  off();
  ipc.emit('probe/tap', { v: 2 });
  check('ipc.tap 旁路观察并可在退订后停止', seen.length === 1 && seen[0].channel === 'probe/tap' && seen[0].data?.v === 1);
  const offCh = ipc.on('probe/channel', () => { });
  const chs = ipc.channels();
  const probeCh = chs.find(c => c.channel === 'probe/channel');
  offCh();
  check('ipc.channels 返回频道订阅快照', Array.isArray(chs) && !!probeCh && probeCh.listeners === 1);
}

/* ---------------- 命令清单 ---------------- */
check('命令清单完整', COMMANDS.length >= 10
  && COMMANDS.every(c => c.id && c.title && c.icon && typeof c.run === 'function'));
check('中文标题与关键词可匹配',
  matchCommands('主题').some(c => c.id === 'theme')
  && matchCommands('主题色').some(c => c.id === 'settings-personal')
  && matchCommands('壁纸').some(c => c.id === 'wallpaper'));
check('英文关键词可匹配',
  matchCommands('dark').some(c => c.id === 'theme')
  && matchCommands('taskmgr').some(c => c.id === 'taskmgr'));
check('无匹配返回空数组', matchCommands('不存在的词xyz').length === 0);
check('limit 生效', matchCommands('设置', 2).length <= 2);

/* ---------------- 壁纸 ---------------- */
const ids = WALLPAPERS.map(w => w.id);
let cur = 'snow';
const seen = new Set();
for (let i = 0; i < ids.length; i++) { cur = nextWallpaperId(cur); seen.add(cur); }
check('壁纸循环覆盖全部预设并回到起点', seen.size === ids.length && cur === 'snow');
check('自定义壁纸顺延回第一张', nextWallpaperId('custom') === ids[0]);
check('壁纸 tone 预设正确', wallpaperTone({ wallpaper: 'snow' }) === 'light'
  && wallpaperTone({ wallpaper: 'aurora' }) === 'dark'
  && wallpaperTone({ wallpaper: 'custom', customWallpaper: 'data:image/png;base64,x' }) === 'dark');

/* ---------------- 设置 flush ---------------- */
const writes = [];
const origWrite = vfs.write;
vfs.write = async (p, content) => { writes.push({ p, content }); return true; };
await settings.flush();                       // 清理此前可能残留的防抖
const before = writes.length;
settings.set('probeFlush', 'ok');
await settings.flush();
check('flush 立即落盘脏设置',
  writes.length === before + 1 && writes.at(-1).p === '/system/settings.json'
  && writes.at(-1).content.includes('"probeFlush": "ok"'));
const afterFlush = writes.length;
await settings.flush();
check('无脏数据时 flush 不产生空写', writes.length === afterFlush);

/* ---------------- 命令动作 ---------------- */
let closed = 0;
const ctx = { launch: () => { }, close: () => { closed++; } };
const cmd = (id) => COMMANDS.find(c => c.id === id);
settings.set('wallpaper', 'snow');
cmd('wallpaper').run(ctx);
check('壁纸命令切到下一张', settings.get('wallpaper') === nextWallpaperId('snow'));
settings.set('taskbarAlign', 'center');
cmd('taskbar-align').run(ctx);
check('任务栏命令切换对齐', settings.get('taskbarAlign') === 'left');

let launched = null;
cmd('settings-personal').run({ launch: (id, args) => { launched = { id, args }; }, close: () => { } });
check('设置命令带 section 启动', launched?.id === 'settings' && launched?.args?.section === 'personal');

let lockAction = null;
const offLock = ipc.on('sys/session', ({ action }) => { lockAction = action; });
cmd('lock').run(ctx);
offLock();
check('锁屏命令广播 sys/session', lockAction === 'lock');

let taskviewToggled = 0;
const offTv = ipc.on('shell/toggle-taskview', () => { taskviewToggled++; });
cmd('taskview').run(ctx);
offTv();
check('任务视图命令广播切换', taskviewToggled === 1 && closed > 0);

let aiToggled = 0;
const offAi = ipc.on('shell/toggle-ai', () => { aiToggled++; });
cmd('ai').run(ctx);
offAi();
check('AI 命令广播切换', aiToggled === 1);

await settings.flush();
vfs.write = origWrite;

/* ---------------- 进程会话 flush ---------------- */
let saved = null;
configureProcessHost({
  windows: { has: () => true },
  session: { load: () => [], save: (list) => { saved = list; } },
});
processMgr.procs.set(99999, {
  pid: 99999, appId: 'explorer', args: {}, state: 'running',
  windows: [{ id: 'w-probe', state: 'normal', _rect: { x: 1, y: 2, w: 300, h: 200 }, workspace: 2 }],
});
processMgr.flushSession();
processMgr.procs.delete(99999);
check('flushSession 立即保存窗口会话', Array.isArray(saved) && saved.length === 1
  && saved[0].appId === 'explorer' && saved[0].workspace === 2 && saved[0].rect?.w === 300);

console.log(fail ? `\nFEATURES 失败 ${fail} 项` : '\nFEATURES 全部通过');
process.exit(fail ? 1 : 0);
