/* NovaOS 系统服务：文件操作 —— 打开路由 / 剪贴板 / 导入导出 / 删除重命名（带确认）
 * 面向界面的属性面板 / 统一右键菜单 / 壁纸与 AI 文件动作见 ./files-ui.js，
 * 这里把它们的导出名转出，调用方（sdk/index.js、桌面、资源管理器）的 import 路径不变 */
import { vfs } from './fs.js';
import { guessMime, isBinaryNode, shortcutAppOf } from '../../kernel/vfs/model.js';
import { wm } from './wm.js';
import { modal } from '../sdk/modal.js';
import { sound } from '../../driver/audio.web.js';
import { ipc } from '../../kernel/bus.js';
import { workspace } from './workspace.js';
import * as pkginst from './pkginst.js';
import { bindFileOps } from './files-ui.js';
export { showProps, buildFileMenu, aiAskFile, setWallpaperImage, copyToDesktop } from './files-ui.js';

let launchApp = null;
export function setLauncher(fn) { launchApp = fn; }

/** 跳转代码工作台：未开则先拉起；路径解析（宿主→/mnt）由工作台自行处理 */
export async function jumpToWorkbench(path, line = 0) {
  try {
    if (!wm.windowsOf('workbench').length) await launchApp?.('workbench', {});
    ipc.emit('workbench/open', { path, line });
  } catch { /* 工作台拉起失败不影响来源应用 */ }
}

/* 文件级剪贴板（资源管理器/桌面共用） */
export const fileClip = { op: null, paths: [] };
export function setClip(op, paths) { fileClip.op = op; fileClip.paths = paths || []; }
export function clearClip() { fileClip.op = null; fileClip.paths = []; }

const readAsDataURL = (f) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(f);
});

/** 按类型路由打开文件/目录 */
export function openPath(path, node = null) {
  const n = node || vfs.stat(path);
  if (!n) return;
  if (n.type === 'dir') { workspace.touch(path).catch(() => { }); return launchApp?.('explorer', { path }); }
  workspace.touch(path).catch(() => { });
  if (n.mime === 'app/shortcut' || shortcutAppOf(n.content)) {
    try { const { app, args } = JSON.parse(n.content || '{}'); if (app) return launchApp?.(app, args || {}); }
    catch { return; }
  }
  /* mime 不可靠（浏览器没给 type 时导入的文件是 octet-stream）时按扩展名重新推断 */
  const mime = n.mime && n.mime !== 'application/octet-stream' ? n.mime : guessMime(n.name, n.type);
  if (mime.startsWith('image/')) return launchApp?.('gallery', { view: path });
  if (mime.startsWith('audio/')) return launchApp?.('music', { file: path });
  if (mime.startsWith('video/')) return launchApp?.('video', { path });
  if (mime === 'text/markdown' || /\.md$/i.test(n.name)) return launchApp?.('markdown', { path });
  if (/\.board\.json$/i.test(n.name)) {
    if (wm.windowsOf('kanban').length) return ipc.emit('kanban/open', { path });
    return launchApp?.('kanban', { path });
  }
  if (/\.sketch\.json$/i.test(n.name)) {
    if (wm.windowsOf('sketch').length) return ipc.emit('sketch/open', { path });
    return launchApp?.('sketch', { path });
  }
  /* 表格：少这一条时 .sheet.json 会掉到最后被文本编辑器打开，表格窗口里则毫无变化 */
  if (/\.sheet\.json$/i.test(n.name)) {
    if (wm.windowsOf('sheet').length) return ipc.emit('sheet/open', { path });
    return launchApp?.('sheet', { path });
  }
  /* 日志与逐行 JSON：交给日志检视器（编辑器整篇渲染大文件会卡，且无法跟随） */
  if (/\.(log|ndjson)$/i.test(n.name) || /\.log\.\d+$/i.test(n.name)) return launchApp?.('logview', { view: path });
  if (/\.napkg$/i.test(n.name)) return pkginst.installDialog(path);
  return launchApp?.('editor', { path });
}

export async function downloadNode(node, path = null) {
  if (!node) return;
  if (node.type === 'dir') { modal.alert({ title: '无法下载', message: '暂不支持下载整个文件夹，请选择单个文件。' }); return; }
  let content = node.content || '';
  /* 宿主文件（挂载的本机目录）正文不在内存里，需现读 */
  if (node.host || !content) {
    try { content = await vfs.read(path || vfs.pathOf(node)); }
    catch (e) { modal.alert({ title: '下载失败', message: e.message }); return; }
  }
  if (!content.startsWith('data:')) content = 'data:text/plain;charset=utf-8,' + encodeURIComponent(content);
  const a = document.createElement('a');
  a.href = content;
  a.download = node.name;
  document.body.append(a);
  a.click();
  a.remove();
}

/** 从本机拖入/选择的文件导入 VFS，返回导入数量 */
export async function importFiles(fileList, targetDir) {
  if (!fileList || !fileList.length) return 0;
  await vfs.ensureDir(targetDir);
  let n = 0;
  for (const f of fileList) {
    try {
      /* 浏览器不给 type（部分 webp/avif）或只给 octet-stream 时按扩展名推断，
         否则会走 f.text() 把二进制读成乱码，图片从此看不了 */
      const mime = f.type && f.type !== 'application/octet-stream' ? f.type : guessMime(f.name, 'file');
      const bin = isBinaryNode(f.name, mime);
      let content;
      if (bin) {
        const raw = await readAsDataURL(f);
        /* 前缀按推断出的 mime 归一：data:application/octet-stream 的图片部分浏览器不认 */
        content = `data:${mime};base64,${raw.slice(raw.indexOf(',') + 1)}`;
      } else {
        content = await f.text();
      }
      const name = await uniqueNameFor(targetDir, f.name);
      await vfs.write(`${targetDir}/${name}`, content, { mime });
      n++;
    } catch (e) { console.error('[fileops] 导入失败', f.name, e); }
  }
  return n;
}

async function uniqueNameFor(dir, name) {
  const parent = vfs.stat(dir);
  if (!parent) return name;
  return vfs.uniqueName(parent.id, name);
}

export async function pasteInto(targetDir) {
  if (!fileClip.paths?.length || !fileClip.op) return 0;
  const parent = vfs.stat(targetDir);
  if (!parent || parent.type !== 'dir') return 0;
  let n = 0;
  for (const p of [...fileClip.paths]) {
    const node = vfs.stat(p);
    if (!node) continue;
    try {
      if (fileClip.op === 'cut') {
        if (vfs.pathOf(node) === targetDir) continue;
        if (parent.id === node.parentId) continue;
        await vfs.mv(p, targetDir);
      } else {
        await vfs.cp(p, targetDir);
      }
      n++;
    } catch (e) { console.warn('[fileops] paste', e); }
  }
  if (fileClip.op === 'cut') clearClip();
  return n;
}

export async function deleteToTrash(paths) {
  const list = (paths || []).filter(p => vfs.stat(p));
  if (!list.length) return;
  /* 挂载的本机目录没有回收站：单独确认后永久删除，绝不悄悄删掉用户磁盘上的文件 */
  const hostOnes = list.filter(p => vfs.isHostPath(p));
  if (hostOnes.length) {
    const ok = await modal.confirm({
      title: hostOnes.length > 1 ? `永久删除本机上的 ${hostOnes.length} 个项目？` : `永久删除本机文件“${vfs.stat(hostOnes[0]).name}”？`,
      message: '本机目录没有回收站，删除后无法从 NovaOS 恢复。',
      okText: '永久删除',
      danger: true,
    });
    if (!ok) return;
    for (const p of hostOnes) {
      try { await vfs.rm(p, { toTrash: false }); }
      catch (e) { modal.alert({ title: '删除失败', message: e.message }); }
    }
    sound.trash();
  }
  const rest = list.filter(p => !vfs.isHostPath(p));
  if (!rest.length) return;
  const ok = await modal.confirm({
    title: rest.length > 1 ? `删除 ${rest.length} 个项目？` : `删除“${vfs.stat(rest[0]).name}”？`,
    message: '所选项目将移动到回收站。',
    okText: '移到回收站',
    danger: true,
  });
  if (!ok) return;
  for (const p of rest) {
    try { await vfs.rm(p, { toTrash: true }); } catch (e) { console.warn(e); }
  }
  sound.trash();
}

export async function hardDelete(paths) {
  const nodes = (paths || []).map(p => vfs.stat(p) || vfs.byId(p)).filter(Boolean);
  if (!nodes.length) return;
  const ok = await modal.confirm({
    title: nodes.length > 1 ? `彻底删除 ${nodes.length} 个项目？` : `彻底删除“${nodes[0].name}”？`,
    message: '此操作不可恢复。',
    okText: '彻底删除',
    danger: true,
  });
  if (!ok) return;
  for (const n of nodes) { try { await vfs.rmNode(n); } catch (e) { console.warn(e); } }
  sound.trash();
}

export async function renameWithPrompt(path, { suggest = null, viaAi = false } = {}) {
  const node = vfs.stat(path);
  if (!node) return false;
  const name = await modal.prompt({
    title: '重命名',
    label: viaAi ? `AI 建议的新名称（原：${node.name}）` : '新名称',
    value: suggest || node.name,
    okText: '重命名',
  });
  if (!name || name === node.name) return false;
  try { await vfs.rename(path, name); return true; }
  catch (e) { modal.alert({ title: '重命名失败', message: e.message }); return false; }
}

/** 宿主目录下的可用文件名：磁盘上已存在则加序号（内存树里没有宿主条目，uniqueName 不适用） */
async function uniqueHostName(dir, base) {
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot) : '';
  const stem = base.slice(0, base.length - ext.length);
  for (let i = 1; i < 200; i++) {
    const name = i === 1 ? base : `${stem} (${i})${ext}`;
    const taken = await vfs.statAsync(`${dir}/${name}`).then(() => true, () => false);
    if (!taken) return name;
  }
  return `${stem} (${Date.now()})${ext}`;
}

export async function createNew(dir, kind = 'txt') {
  const parent = vfs.stat(dir) || await vfs.statAsync(dir).catch(() => null);
  if (!parent || parent.type !== 'dir') return null;
  const base = kind === 'dir' ? '新建文件夹' : kind === 'md' ? '新建笔记.md' : '新建文本文档.txt';
  const name = parent.host ? await uniqueHostName(dir, base) : vfs.uniqueName(parent.id, base);
  const path = `${dir}/${name}`;
  if (kind === 'dir') await vfs.mkdir(path);
  else await vfs.write(path, '', { mime: kind === 'md' ? 'text/markdown' : 'text/plain' });
  return path;
}

/* 文本类文件判定：文件名白名单或 text/* mime（AI 菜单项据此决定是否出现） */
const TEXT_FILE_RE = /\.(txt|md|json|js|mjs|cjs|css|html|htm|csv|log|ini|xml|yml|yaml|ts|sql|sh|py|java|c|cpp|css|csv)$/i;

/** 文本类文件：扩展名白名单 或 text/* mime（markdown 归文本） */
export function isTextFile(node) {
  if (!node || node.type !== 'file') return false;
  if (TEXT_FILE_RE.test(node.name || '')) return true;
  return Boolean(node.mime?.startsWith?.('text/'));
}

/* ---------- 给 files-ui.js 注入它需要的文件操作（避免两边循环 import 同一份状态） ---------- */
bindFileOps({
  /* launcher 由 main.js 运行期注入，用转发函数保证读到的始终是最新值 */
  launch: (id, args) => launchApp?.(id, args),
  openPath,
  setClip,
  renameWithPrompt,
  deleteToTrash,
  hardDelete,
  downloadNode,
  isTextFile,
});
