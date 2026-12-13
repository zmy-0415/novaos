/* NovaOS Shell：首次开机种子数据 */
import { vfs } from '../services/fs.js';
import { shortcutAppOf } from '../../kernel/vfs/model.js';
import { users } from '../services/users.js';

const WELCOME = `欢迎使用 NovaOS —— 运行在你浏览器里的操作系统！

【快速上手】
1. 单击桌面图标打开应用；右键桌面可以新建文件、更换壁纸。
2. 拖动窗口标题栏移动，拖到屏幕左/右边缘可分屏，拖到顶部最大化。
3. 下方任务栏：开始菜单、搜索、固定应用与系统托盘（音量/日历/通知）。
4. 快捷键：Meta(开始菜单) · Alt+Tab(切换窗口) · Alt+F4(关闭) · Meta+D(显示桌面) · Meta+E(资源管理器) · Ctrl+Alt+Del(任务管理器)
5. 所有文件保存在浏览器 IndexedDB 中，关闭浏览器再打开仍然都在。

【终端里可以试试】
help            查看全部命令
neofetch        查看系统信息
ls / cd / cat   浏览文件系统
echo 你好 > 笔记.txt    写文件
matrix          来点字符雨

祝你玩得开心！`;

const GUIDE = `# NovaOS 指南

NovaOS 是一个完全运行在浏览器中的桌面操作系统演示项目。

## 架构
- **浏览器即硬件**：IndexedDB 是硬盘，DOM/CSS 是显卡，WebAudio 是声卡。
- **内核**：进程管理器、协作式调度、虚拟文件系统(VFS)、IPC 事件总线、用户认证。
- **系统服务**：窗口管理器、通知中心、剪贴板、设置、快捷键。
- **应用**：每个应用是一个 ES Module，实现 setup(ctx) 接口即可安装。

## 文件系统
- \`/home/<用户名>/\` —— 你的个人目录（桌面、文档、图片、音乐、下载）
- \`/system/\` —— 系统配置（settings.json、users.json）
- \`/apps/\` —— 应用注册
- \`/tmp/\` —— 临时目录（重启清空）

## 数据与隐私
所有数据仅保存在本机浏览器中，没有任何服务器参与。
在「设置 → 系统」中可以导出备份（JSON），或一键恢复出厂。`;

export async function ensureUserDirs() {
  const home = users.homeOf();
  /* 未登录（current 为空）时 homeOf() 返回 '/home'：
     此时绝不能创建 /home/桌面 之类的游离目录，直接跳过 */
  if (home === '/home') return;
  await vfs.ensureDir(home).catch(() => {});
  for (const name of ['桌面', '文档', '图片', '音乐', '下载']) {
    const p = `${home}/${name}`;
    const stray = `/home/${name}`;
    try {
      const mine = await vfs.stat(p);
      if (!mine) {
        /* 旧版缺陷遗留：早期版本在登录前执行种子，数据落在 /home/<name> 游离目录。
           当前用户对应目录不存在时，把游离目录收编进其主目录（只收编，不覆盖） */
        const s = await vfs.stat(stray);
        if (s && s.type === 'dir') { await vfs.mv(stray, p); continue; }
      }
      await vfs.ensureDir(p);
    } catch { /* 单个目录失败不阻断其余 */ }
  }
  await vfs.ensureDir('/apps').catch(() => {});
  await healShortcuts(`${home}/桌面`);
  /* 后加内置应用的桌面快捷方式补齐（老用户首次升级后也可见） */
  for (const [name, appId] of [['代码工作台', 'workbench'], ['任务看板', 'kanban'], ['设计白板', 'sketch']]) {
    try {
      const p = `${home}/桌面/${name}`;
      if (!vfs.exists(p)) await vfs.write(p, JSON.stringify({ app: appId }), { mime: 'app/shortcut' });
    } catch { /* 补齐失败不阻断 */ }
  }
}

/**
 * 桌面快捷方式 mime 自愈：历史上复制/追加等路径会把自定义 mime
 * （app/shortcut）退回成按扩展名推断的 octet-stream，而桌面图标与双击打开
 * 都只认 mime，图标于是变成通用文件图标。正文本身是 {"app":"id"}，
 * 据此识别并补回 mime，用户不必清空存储重开。
 */
async function healShortcuts(desk) {
  let list = [];
  try { list = await vfs.list(desk); } catch { return 0; }
  let fixed = 0;
  for (const n of list) {
    if (n.type !== 'file' || n.mime === 'app/shortcut') continue;
    if (n.mime && n.mime !== 'application/octet-stream') continue;
    if (!shortcutAppOf(n.content)) continue;
    try { await vfs.write(`${desk}/${n.name}`, n.content, { mime: 'app/shortcut' }); fixed++; } catch { /* 单个失败不阻断其余 */ }
  }
  return fixed;
}

/* /apps 目录的示例用户应用：放进该目录的 .js 文件（default 导出应用定义）即被系统安装
 * 注意：id 不能与内置应用冲突（内置优先）。内置已注册 'pomodoro'，示例改用 'pomodoro-demo' */
const SAMPLE_APP = `/* NovaOS 用户应用示例：迷你番茄钟（本文件放在 /apps/ 目录即自动安装）
 * 规范：default 导出 { id, title, width, height, setup(ctx) }，setup 返回 { destroy() }
 * 注意：应用文件必须自包含（无法 import 系统外的相对文件）
 */
export default {
  id: 'pomodoro-demo',
  title: '示例番茄钟',
  width: 280, height: 180,
  resizable: false,
  singleton: true,
  setup(ctx) {
    const { win } = ctx;
    let total = 25 * 60, left = total, timer = null;
    const disp = document.createElement('div');
    disp.style.cssText = 'font-size:46px;text-align:center;margin:18px 0 12px;font-family:Consolas,monospace';
    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;gap:8px;justify-content:center';
    const start = document.createElement('button'); start.textContent = '开始'; start.className = 'btn primary';
    const reset = document.createElement('button'); reset.textContent = '重置'; reset.className = 'btn';
    btns.append(start, reset);
    win.body.style.cssText = 'padding:10px;text-align:center';
    win.body.append(disp, btns);
    const show = () => { disp.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0'); };
    show();
    start.onclick = () => {
      if (timer) { clearInterval(timer); timer = null; start.textContent = '继续'; return; }
      start.textContent = '暂停';
      timer = setInterval(() => {
        left--; show();
        if (left <= 0) { clearInterval(timer); timer = null; left = total; start.textContent = '开始'; disp.textContent = '完成！'; }
      }, 1000);
    };
    reset.onclick = () => { clearInterval(timer); timer = null; left = total; start.textContent = '开始'; show(); };
    win.setTitle('示例番茄钟');
    return { destroy() { clearInterval(timer); } };
  },
};
`;

export async function seedFirstRun() {
  const home = users.homeOf();
  await vfs.ensureDir(`${home}/桌面`);
  await vfs.ensureDir(`${home}/文档`);
  await vfs.ensureDir(`${home}/图片`);
  await vfs.ensureDir(`${home}/音乐`);
  await vfs.ensureDir(`${home}/下载`);
  await vfs.ensureDir('/apps');
  await vfs.ensureDir('/system');
  await vfs.ensureDir('/tmp');

  await vfs.write(`${home}/桌面/欢迎使用 NovaOS.txt`, WELCOME);
  await vfs.write(`${home}/文档/NovaOS 指南.md`, GUIDE);

  const mk = async (name, app) => {
    await vfs.write(`${home}/桌面/${name}`, JSON.stringify({ app }), { mime: 'app/shortcut' });
  };
  await mk('资源管理器', 'explorer');
  await mk('终端', 'terminal');
  await mk('文本编辑器', 'editor');
  await mk('代码工作台', 'workbench');
  await mk('任务看板', 'kanban');
  await mk('设计白板', 'sketch');
  await mk('画图', 'paint');
  await mk('扫雷', 'minesweeper');
  await mk('设置', 'settings');
  await mk('开发者工具箱', 'devkit');
  await mk('Git 工作台', 'gitkit');
  await mk('接口调试台', 'apitest');
  await mk('批量查找替换', 'codeops');
  await mk('日志检视器', 'logview');
  await mk('番茄钟', 'pomodoro');
  await mk('Markdown 编辑器', 'markdown');
  await mk('轻量表格', 'sheet');
  await mk('视频播放器', 'video');

  /* 示例用户应用：演示"往 /apps 放文件即安装" */
  await vfs.ensureDir('/apps');
  if (!(await vfs.stat('/apps/番茄钟.js'))) {
    await vfs.write('/apps/番茄钟.js', SAMPLE_APP);
  }

  await vfs.write('/system/about.txt', 'NovaOS v1.0.0 —— 一个用原生 JavaScript 写的网页操作系统。\n浏览器就是它的硬件。');
}
