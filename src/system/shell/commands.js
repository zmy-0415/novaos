/* NovaOS Shell：开始菜单命令
 *
 * 把「改一个设置 / 做一件事」从多次点击变成一次搜索。
 * 每条命令只描述标题、关键词与动作；动作里不直接触碰 DOM，
 * 由开始菜单传入 { launch(appId, args), close() }，便于复用与单测。
 */
import { ipc } from '../../kernel/bus.js';
import { settings } from '../services/settings.js';
import { wm } from '../services/wm.js';
import { nextWallpaperId } from './wallpapers.js';

const openSettings = (section) => ({ launch }) => launch('settings', { section });

export const COMMANDS = [
  {
    id: 'theme', title: '切换深色 / 浅色主题', icon: 'moon',
    keywords: '主题 深色 浅色 夜间 白天 模式 theme dark light',
    run: ({ close }) => {
      settings.set('theme', settings.get('theme') === 'dark' ? 'light' : 'dark');
      close?.();
    },
  },
  {
    id: 'wallpaper', title: '切换到下一张壁纸', icon: 'image',
    keywords: '壁纸 背景 换一张 下一张 wallpaper',
    run: ({ close }) => {
      settings.set('wallpaper', nextWallpaperId(settings.get('wallpaper', 'snow')));
      settings.set('customWallpaper', null);
      close?.();
    },
  },
  {
    id: 'taskbar-align', title: '切换任务栏对齐方式（居中 / 靠左）', icon: 'sliders',
    keywords: '任务栏 居中 靠左 对齐 图标 taskbar',
    run: ({ close }) => {
      settings.set('taskbarAlign', settings.get('taskbarAlign', 'center') === 'center' ? 'left' : 'center');
      close?.();
    },
  },
  {
    id: 'taskview', title: '任务视图（全部窗口与工作区）', icon: 'taskview',
    keywords: '任务视图 窗口 工作区 切换 taskview',
    run: ({ close }) => { close?.(); ipc.emit('shell/toggle-taskview'); },
  },
  {
    id: 'show-desktop', title: '显示桌面', icon: 'monitor',
    keywords: '显示桌面 最小化 窗口 desktop',
    run: ({ close }) => { wm.showDesktop(); close?.(); },
  },
  {
    id: 'ai', title: '打开 AI 助手', icon: 'sparkle',
    keywords: 'ai 助手 对话 聊天 模型',
    run: ({ close }) => { close?.(); ipc.emit('shell/toggle-ai'); },
  },
  {
    id: 'lock', title: '锁定屏幕', icon: 'lock',
    keywords: '锁屏 锁定 离开 登录 lock',
    run: ({ close }) => { close?.(); ipc.emit('sys/session', { action: 'lock' }); },
  },
  {
    id: 'taskmgr', title: '打开任务管理器', icon: 'cpu',
    keywords: '任务管理器 进程 结束 taskmgr',
    run: ({ launch }) => launch('taskmgr'),
  },
  {
    id: 'settings-personal', title: '设置 · 个性化（壁纸 / 主题色 / 任务栏）', icon: 'palette',
    keywords: '个性化 设置 壁纸 主题色 强调色 桌面图标 任务栏 对齐 personal',
    run: openSettings('personal'),
  },
  {
    id: 'settings-apps', title: '设置 · 应用管理（安装 / 权限 / 卸载）', icon: 'grid',
    keywords: '应用 管理 安装 卸载 权限 用户应用 apps',
    run: openSettings('apps'),
  },
  {
    id: 'settings-ai', title: '设置 · AI 服务（服务商 / 密钥 / 模型）', icon: 'sparkle',
    keywords: 'ai 服务 服务商 密钥 key 模型 提供商 deepseek',
    run: openSettings('ai'),
  },
  {
    id: 'settings-system', title: '设置 · 系统（备份 / 快照 / 存储 / 重置）', icon: 'monitor',
    keywords: '系统 备份 快照 存储 离线 缓存 重置 清空 system',
    run: openSettings('system'),
  },
  {
    id: 'settings-users', title: '设置 · 用户（账户 / 密码 / 头像）', icon: 'users',
    keywords: '用户 账户 密码 头像 登录 users',
    run: openSettings('users'),
  },
  {
    id: 'settings-sound', title: '设置 · 声音（音量 / 提示音）', icon: 'volume',
    keywords: '声音 音量 提示音 静音 sound',
    run: openSettings('sound'),
  },
];

/** 按查询词筛选命令：标题命中优先于关键词命中，最多 limit 条 */
export function matchCommands(query, limit = 6) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const scored = [];
  for (const c of COMMANDS) {
    const title = c.title.toLowerCase();
    const hay = `${title} ${c.keywords || ''}`.toLowerCase();
    if (!hay.includes(q)) continue;
    scored.push({ c, rank: title.startsWith(q) ? 0 : title.includes(q) ? 1 : 2 });
  }
  scored.sort((a, b) => a.rank - b.rank);
  return scored.slice(0, limit).map(x => x.c);
}
