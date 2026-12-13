/* NovaOS 系统服务：文件界面层 —— 属性面板 / 统一右键菜单 / 壁纸与 AI 文件动作
 *
 * 从 fileops.js 拆出（系统服务模块行数预算 300，见 tools/test_arch.mjs）。
 * 纯文件操作（打开路由 / 剪贴板 / 导入导出 / 删除 / 重命名 / 下载）仍留在 fileops.js：
 * 这里需要的几项能力由 fileops 在模块初始化时经 bindFileOps 注入，而不是反向 import ——
 * fileops 要转出本模块的菜单/属性面板以保持公共 API，反向 import 会构成静态循环依赖。
 * 剪贴板状态（fileClip）只有 fileops 里的一份，这里只调用注入的 setClip。
 */
import { vfs } from './fs.js';
import { isImageNode } from '../../kernel/vfs/model.js';
import { wm } from './wm.js';
import { users } from './users.js';
import { modal } from '../sdk/modal.js';
import { notify } from './notify.js';
import { settings } from './settings.js';
import { ai, contextBlock } from './ai.js';
import { ipc } from '../../kernel/bus.js';
import { el, dirname } from '../sdk/dom.js';
import { fmtTime, fmtBytes } from '../sdk/env.js';
import * as pkginst from './pkginst.js';

/* fileops.js 注入的操作集（launch 是运行期可变的 launcher 的转发器） */
let ops = null;

/** 由 fileops.js 在模块初始化时调用，注入本模块需要的文件操作 */
export function bindFileOps(next) { ops = next; }

/** AI 摘要 / 就此提问：把文件内容（截断 2 万字符）作为上下文送入 AI 侧边栏 */
export async function aiAskFile(path, node = null, { ask = null } = {}) {
  const n = node || vfs.stat(path);
  if (!n) return;
  if (!ai.ready()) {
    modal.alert({ title: '先配置 AI 服务', message: '尚未配置 AI 服务：到 设置 → AI 服务 选择服务商并填入你自己的 API Key（密钥只保存在本机）。' });
    return;
  }
  let content = '';
  try { content = (await vfs.read(path)).slice(0, 20000); } catch { content = ''; }
  ipc.emit('shell/toggle-ai', {
    ask,
    ctx: { kind: 'file', title: n.name, path, selection: '', content },
  });
}

/** AI 建议文件名：询问模型 → 预填重命名输入框（用户确认后才落盘） */
async function aiSuggestName(path, node = null) {
  const n = node || vfs.stat(path);
  if (!n) return;
  if (!ai.ready()) {
    modal.alert({ title: '先配置 AI 服务', message: '尚未配置 AI 服务：到 设置 → AI 服务 选择服务商并填入你自己的 API Key。' });
    return;
  }
  try {
    const content = n.type === 'file' ? String(await vfs.read(path)).slice(0, 4000) : '';
    const r = await ai.chat([
      { role: 'system', content: '你是文件命名助手。只输出一个简短贴切的文件名（含原扩展名），不要解释、不要引号、不要路径。' },
      { role: 'user', content: `${contextBlock({ title: n.name, content: String(content).slice(0, 4000) })}\n\n请为上面的文件起一个名字（保留扩展名 ${n.name.includes('.') ? '.' + n.name.split('.').pop() : ''}，不超过 40 字符）。` },
    ], { stream: false, appId: 'explorer', maxTokens: 64 });
    const first = String(r.text).trim().split('\n')[0].replace(/^["'「『]|["'」』$/g, '').replace(/[\\/:*?"<>|]/g, '-').trim();
    if (!first) return;
    await ops.renameWithPrompt(path, { suggest: first, viaAi: true });
  } catch (e) {
    modal.alert({ title: 'AI 调用失败', message: String(e?.message || e) });
  }
}

/* ================= 统一文件右键菜单（桌面 / 资源管理器共用） ================= */

/** 图片设为壁纸（与设置/相册同一自定义壁纸通道）
 *  注意：customWallpaper 通道存的是 data URL（相册/设置都存 node.content），
 *  直接存 VFS 路径会导致 CSS url() 请求静态服务器 404、壁纸失效 */
export function setWallpaperImage(path) {
  const n = vfs.stat(path);
  if (!isImageNode(n)) return;
  const src = n.content;
  if (typeof src !== 'string' || !src.startsWith('data:')) {
    modal.alert({ title: '无法设为壁纸', message: '该图片内容不是可用的图像数据（data URL），无法用作壁纸。' });
    return;
  }
  settings.set('customWallpaper', src);
  settings.set('wallpaper', 'custom');
  notify.push({ title: '壁纸已更换', body: n.name, icon: 'image', source: '个性化' });
}

/** 复制一组文件到桌面 */
export async function copyToDesktop(paths) {
  const desk = `${users.homeOf()}/桌面`;
  let ok = 0;
  for (const p of (paths || [])) {
    const n = vfs.stat(p);
    if (!n || p === desk || p.startsWith(desk + '/')) continue;
    try { await vfs.cp(p, `${desk}/${n.name}`); ok++; } catch { /* 同名等失败跳过 */ }
  }
  if (ok) notify.push({ title: '已复制到桌面', body: `${ok} 个项目`, icon: 'copy', source: '文件' });
}

/** 属性对话框：名称 / 类型 / 位置 / 大小 / 修改时间 / 项目数 */
export function showProps(path, node = null) {
  const n = node || vfs.stat(path) || vfs.byId(path);
  if (!n) return;
  const realPath = (() => { try { return vfs.pathOf(n); } catch { return path; } })();
  const hostPath = vfs.hostPathOf(realPath);
  let sizeText = '—';
  let countText = null;
  if (n.type === 'dir') {
    if (n.host) {
      countText = '（本机目录，项目数未统计）';
    } else {
      let count = 0;
      const walk = (id) => {
        for (const cid of (vfs.children.get(id) || [])) {
          const c = vfs.nodes.get(cid);
          if (!c) continue;
          count++;
          if (c.type === 'dir') walk(c.id);
        }
      };
      walk(n.id);
      countText = `${count} 个项目`;
    }
  } else {
    sizeText = fmtBytes(n.host ? (n.size || 0) : (n.content || '').length);
  }
  modal.open((card, close) => {
    card.append(
      el('h3', { text: '属性' }),
      el('div', { class: 'prop-rows' },
        el('div', { class: 'prop-row' }, el('span', { class: 'prop-k', text: '名称' }), el('span', { class: 'prop-v', text: n.name })),
        el('div', { class: 'prop-row' }, el('span', { class: 'prop-k', text: '类型' }), el('span', { class: 'prop-v', text: n.type === 'dir' ? '文件夹' : (n.mime || '文件') })),
        el('div', { class: 'prop-row' }, el('span', { class: 'prop-k', text: '位置' }), el('span', { class: 'prop-v mono', text: dirname(realPath) })),
        ...(hostPath ? [el('div', { class: 'prop-row' }, el('span', { class: 'prop-k', text: '本机路径' }), el('span', { class: 'prop-v mono', text: hostPath }))] : []),
        ...(countText ? [el('div', { class: 'prop-row' }, el('span', { class: 'prop-k', text: '包含' }), el('span', { class: 'prop-v mono', text: countText }))] : []),
        el('div', { class: 'prop-row' }, el('span', { class: 'prop-k', text: '大小' }), el('span', { class: 'prop-v mono', text: sizeText })),
        el('div', { class: 'prop-row' }, el('span', { class: 'prop-k', text: '修改时间' }), el('span', { class: 'prop-v mono', text: fmtTime(n.modified || Date.now()) })),
      ),
      el('div', { class: 'modal-btns' }, el('button', { class: 'btn primary', text: '关闭', onclick: () => close(null) })),
    );
  });
}

/**
 * 统一文件/目录右键菜单（桌面与资源管理器共用）
 * @param {object} o
 *   targets: string[]       选中的路径（多选时主路径在前）
 *   node:    object|null    主节点（省略则自动 stat）
 *   isTrash: boolean        回收站视图（targets 为节点 id）
 *   onDirOpen(path)         目录「打开」行为（explorer 传同窗导航；默认新窗口打开）
 */
export function buildFileMenu({ targets, node = null, isTrash = false, onDirOpen = null }) {
  const paths = targets || [];
  const multi = paths.length > 1;
  const key = paths[0];
  const n = node || (paths.length === 1 ? (vfs.stat(key) || vfs.byId(key)) : null);
  const isDir = n?.type === 'dir';
  const desk = `${users.homeOf()}/桌面`;

  if (isTrash) {
    return [
      { label: multi ? `还原 ${paths.length} 项` : '还原', icon: 'restore-bin', action: () => paths.forEach(id => vfs.restore(id).catch(e => modal.alert({ title: '还原失败', message: e.message }))) },
      { label: multi ? `彻底删除 ${paths.length} 项` : '彻底删除', icon: 'trash', danger: true, action: () => ops.hardDelete(paths) },
      { sep: true },
      { label: '清空回收站', icon: 'trash', danger: true, action: async () => {
        if (await modal.confirm({ title: '清空回收站', message: '将永久删除回收站中的所有项目。', okText: '清空', danger: true })) await vfs.emptyTrash();
      } },
    ];
  }

  return [
    { label: multi ? `打开 ${paths.length} 个项目` : '打开', icon: isDir ? 'folder' : 'external', action: () => {
      if (isDir && onDirOpen) onDirOpen(key); else ops.openPath(key, n);
    } },
    ...(isDir ? [{ label: '在终端中打开', icon: 'terminal-sm', action: () => ops.launch('terminal', { cwd: key }) }] : []),
    ...(isDir && !multi ? [
      { label: '批量查找替换（此目录）', icon: 'search', action: () => ops.launch('codeops', { dir: key }) },
      { label: '在 Git 工作台打开', icon: 'refresh', action: () => ops.launch('gitkit', { path: key }) },
    ] : []),
    ...(!multi && n && !isDir && /\.napkg$/i.test(n.name || '') ? [{ label: '安装应用包…', icon: 'grid', action: () => pkginst.installDialog(key) }] : []),
    ...(!multi && n && !isDir ? [{
      label: '打开方式', icon: 'grid',
      submenu: [
        { label: '文本编辑器', icon: 'file-text', action: () => ops.launch('editor', { path: key }) },
        { label: '日志检视器（跟随/过滤/Hex）', icon: 'monitor', action: () => ops.launch('logview', { view: key }) },
        ...(n.mime === 'text/markdown' || /\.md$/i.test(n.name || '') ? [{ label: 'Markdown 编辑器', icon: 'markdown', action: () => ops.launch('markdown', { path: key }) }] : []),
        ...(isImageNode(n) ? [{ label: '相册查看器', icon: 'image', action: () => ops.launch('gallery', { view: key }) }] : []),
        ...(n.mime?.startsWith('audio/') ? [{ label: '音乐播放器', icon: 'music', action: () => ops.launch('music', { file: key }) }] : []),
        ...(n.mime?.startsWith('video/') ? [{ label: '视频播放器', icon: 'play', action: () => ops.launch('video', { path: key }) }] : []),
        ...(n?.mime === 'application/json' || /\.sheet\.json$/i.test(n?.name || '') ? [{ label: '轻量表格', icon: 'grid', action: () => { if (wm.windowsOf('sheet').length) ipc.emit('sheet/open', { path: key }); else ops.launch('sheet', { path: key }); } }] : []),
      ...(/\.board\.json$/i.test(n?.name || '') ? [{ label: '任务看板', icon: 'grid', action: () => { if (wm.windowsOf('kanban').length) ipc.emit('kanban/open', { path: key }); else ops.launch('kanban', { path: key }); } }] : []),
      ...(/\.sketch\.json$/i.test(n?.name || '') ? [{ label: '设计白板', icon: 'palette', action: () => { if (wm.windowsOf('sketch').length) ipc.emit('sketch/open', { path: key }); else ops.launch('sketch', { path: key }); } }] : []),
        /* 本地 .html 不提供"Nova 浏览器"：浏览器只能加载 http(s)/nova:// 页面，
           传 VFS 路径进去会被当成搜索词发起 Bing 搜索，误导用户 */
      ],
    }] : []),
    ...(isImageNode(n) ? [{ label: '设为壁纸', icon: 'image', action: () => setWallpaperImage(key) }] : []),
    { sep: true },
    ...(paths.every(p => vfs.stat(p)) ? [
      { label: '剪切', icon: 'scissors', shortcut: 'Ctrl+X', action: () => ops.setClip('cut', paths) },
      { label: '复制', icon: 'copy', shortcut: 'Ctrl+C', action: () => ops.setClip('copy', paths) },
      { label: '复制到桌面', icon: 'monitor', hint: '发送', disabled: paths.every(p => p === desk || p.startsWith(desk + '/')), action: () => copyToDesktop(paths) },
      { sep: true },
      { label: '重命名', icon: 'pencil', shortcut: 'F2', disabled: multi, action: () => ops.renameWithPrompt(key) },
      { label: '删除', icon: 'trash', shortcut: 'Del', danger: true, action: () => ops.deleteToTrash(paths) },
      ...(!multi && n?.type === 'file' ? [{ label: '下载到本机', icon: 'download', action: () => ops.downloadNode(n, key) }] : []),
      ...(!multi && n?.type === 'file' && !n.host ? [{
        label: '以前的版本…', icon: 'history', action: () => {
          import('../shell/timeportal.js').then(m => m.showVersionHistory(key)).catch(() => { });
        },
      }] : []),
      /* AI 条目：仅文本类文件显示（docs/ai-design.md §6.3） */
      ...(!multi && n?.type === 'file' && ops.isTextFile(n) ? [
        { label: 'AI 摘要', icon: 'sparkle', action: () => aiAskFile(key, n, { ask: '请总结这个文件的主要内容' }) },
        { label: '就此文件提问…', icon: 'sparkle', action: () => aiAskFile(key, n) },
        { label: 'AI 建议文件名', icon: 'sparkle', action: () => aiSuggestName(key, n) },
      ] : []),
      ...(!multi ? [{ sep: true }, { label: '属性', icon: 'info', hint: 'Alt+Enter', action: () => showProps(key, n) }] : []),
    ] : []),
  ];
}
