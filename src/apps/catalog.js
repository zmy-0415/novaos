/* NovaOS 软件层 —— 内置应用清单
 *
 * 这里只有"id / 标题 / 加载器"三样东西，**不静态 import 任何应用模块**：
 * 加载器是动态 import，应用代码只在该应用第一次启动时才求值。
 *
 * 放在软件层而不是系统层的原因：清单属于"软件"，系统层只需要一个注册表。
 * 若把它留在系统层，每加一个应用都要改系统文件，而且会形成
 * system → software 的反向依赖（旧实现里这是 28 条违规边）。
 */

export const BUILTIN = [
  { id: 'explorer', title: '文件资源管理器', load: () => import('./explorer/app.js') },
  { id: 'terminal', title: '终端', load: () => import('./terminal/app.js') },
  { id: 'editor', title: '文本编辑器', load: () => import('./editor/app.js') },
  { id: 'workbench', title: '代码工作台', load: () => import('./workbench/app.js') },
  { id: 'kanban', title: '任务看板', load: () => import('./kanban/app.js') },
  { id: 'sketch', title: '设计白板', load: () => import('./sketch/app.js') },
  { id: 'calculator', title: '计算器', load: () => import('./calculator/app.js') },
  { id: 'paint', title: '画图', load: () => import('./paint/app.js') },
  { id: 'browser', title: 'Nova 浏览器', load: () => import('./browser/app.js') },
  { id: 'gallery', title: '相册', load: () => import('./gallery/app.js') },
  { id: 'music', title: '音乐', load: () => import('./music/app.js') },
  { id: 'calendar', title: '日历', load: () => import('./calendar/app.js') },
  { id: 'settings', title: '设置', load: () => import('./settings/app.js') },
  { id: 'taskmgr', title: '任务管理器', load: () => import('./taskmgr/app.js') },
  { id: 'minesweeper', title: '扫雷', load: () => import('./minesweeper/app.js') },
  { id: 'snake', title: '贪吃蛇', load: () => import('./snake/app.js') },
  { id: 'pomodoro', title: '番茄钟', load: () => import('./pomodoro/app.js') },
  { id: 'markdown', title: 'Markdown 编辑器', load: () => import('./markdown/app.js') },
  { id: 'sheet', title: '轻量表格', load: () => import('./sheet/app.js') },
  { id: 'video', title: '视频播放器', load: () => import('./video/app.js') },
  { id: 'about', title: '关于 NovaOS', load: () => import('./about/app.js') },
  { id: 'hello', title: 'Hello NovaOS', load: () => import('./hello/app.js') },
  { id: 'devkit', title: '开发者工具箱', load: () => import('./devkit/app.js') },
  { id: 'apitest', title: '接口调试台', load: () => import('./apitest/app.js') },
  { id: 'gitkit', title: 'Git 工作台', load: () => import('./gitkit/app.js') },
  { id: 'codeops', title: '批量查找替换', load: () => import('./codeops/app.js') },
  { id: 'logview', title: '日志检视器', load: () => import('./logview/app.js') },
  { id: 'storage', title: '存储检查器', load: () => import('./storage/app.js') },
  { id: 'perfmon', title: '性能监视器', load: () => import('./perfmon/app.js') },
  { id: 'ipcmon', title: '事件监视器', load: () => import('./ipcmon/app.js') },
  { id: 'database', title: '数据库工作台', load: () => import('./database/app.js') },
  { id: 'ssh', title: 'SSH 工作台', load: () => import('./ssh/app.js') },
  { id: 'javarun', title: 'Java 运行台', load: () => import('./javarun/app.js') },
];

/** 按 id 取清单项（注册表初始化用） */
export function builtinEntry(id) {
  return BUILTIN.find(a => a.id === id) || null;
}
