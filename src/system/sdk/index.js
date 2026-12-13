/* NovaOS 系统层 —— SDK（软件层唯一入口）
 *
 * 分层规则：src/apps/** 只允许 import 本目录（system/sdk/**）。
 * 应用需要的所有平台能力都从这里取，不再直接摸内核或驱动：
 *
 *   按域导入（**内置应用必须这样写**）：
 *     import { vfs } from '../../system/sdk/fs.js';
 *     import { h } from '../../system/sdk/dom.js';
 *     import { notify } from '../../system/sdk/notify.js';
 *
 *   便利入口（仅第三方/示例应用）：
 *     import { h, vfs, notify } from '../../system/sdk/index.js';
 *
 * 这样做的两个理由：
 *   1. 依赖方向可自动校验（software → sdk 是唯一允许的跨界边）；
 *   2. 换实现只改门面，不用动 27 个应用。
 *
 * ⚠ 为什么内置应用不用本文件：本文件是**静态 barrel**，import 它等于把下面
 *   所有 re-export 的平台模块一起拉进模块图（实测让开机 JS 模块从 107 涨到 188）。
 *   按域导入后开机图回落到 ≈111（含 explorer/terminal 预取），`test_arch` 会
 *   阻止应用重新静态导入本文件。
 *
 * 注意：服务内部只能用 sdk 的子模块（dom/icons/style/env），
 * 不能 import 本文件，否则会形成 barrel 循环。
 */

/* ---- 内核能力（受管事件、进程、账户、大文件语义） ---- */
export { ipc } from '../../kernel/bus.js';
export { processMgr } from '../../kernel/process.js';
export { users } from '../services/users.js';
export { parseCron, nextRuns } from '../../kernel/cron.js';

/* ---- 文件系统 ----
 * vfs：文件系统单例（系统层装配好的）
 * 其余为节点模型与编码工具（应用渲染列表、判断图片/二进制时需要） */
export { vfs } from '../services/fs.js';
export {
  TRASH_ID, OPFS_THRESHOLD, deepClone, guessMime, isBinaryNode, isImageName,
  isImageNode, shortcutAppOf, isDataUrl, bytesToDataUrl, dataUrlToBytes, newNode,
} from '../../kernel/vfs/model.js';

/* ---- 系统服务 ---- */
export { registry, toDataUrl } from '../services/apps.js';
export { notify } from '../services/notify.js';
export { settings, DEFAULT_SETTINGS } from '../services/settings.js';
export { perms, PERMISSIONS, KNOWN_PERMS } from '../services/perms.js';
export { wm } from '../services/wm.js';
export { ai, AI_PROVIDERS, contextBlock, estimateTokens } from '../services/ai.js';
export { scheduler, TASK_TYPES } from '../services/scheduler.js';
export { history } from '../services/history.js';
export { workspace } from '../services/workspace.js';
export { hostfs } from '../services/hostfs.js';
export { mounts, MOUNT_ROOT } from '../services/mounts.js';
export { devports, isPreviewable } from '../services/devports.js';
export { symbolsOfFile, collectSymbols, extractSymbols, SYMBOL_MARK } from '../services/symbols.js';
export { warmIndex, invalidateIndex, indexStats, searchContent } from '../services/fsindex.js';
export {
  snapshot, latestSnapshotNodes, snapshotPolicy, setSnapshotPolicy,
  sanitizeBackupData, listSnapshots, versionsOf,
} from '../services/backup.js';
export { validateManifest, ManifestError, MANIFEST_NAME, PKG_EXT } from '../services/pkgmanifest.js';
/* 应用包安装（设置页「从文件安装」与资源管理器拖入共用） */
export { installFromFile, installFromBytes, installDialog, isPackageNode, downloadsDir } from '../services/pkginst.js';
/* 打包/解包（终端 zip、unzip 与 .napkg 导出共用） */
export { zipNodes, unzip, crc32, decodeText } from '../services/zip.js';
export {
  setLauncher, openPath, jumpToWorkbench, fileClip, setClip, clearClip, downloadNode,
  importFiles, pasteInto, deleteToTrash, hardDelete, renameWithPrompt, createNew,
  isTextFile, aiAskFile, setWallpaperImage, copyToDesktop, showProps, buildFileMenu,
} from '../services/fileops.js';

/* ---- 驱动能力（经驱动层转出，应用拿到的是稳定接口） ---- */
export { env, fmtBytes, fmtDuration, fmtTime } from './env.js';
export { sound, setVolume } from '../../driver/audio.web.js';
export { clipboard } from '../../driver/clipboard.web.js';

/* ---- 界面基建 ---- */
export {
  el, h, uid, debounce, clamp, escapeHtml, basename, dirname, joinPath, fileIconFor,
} from './dom.js';
export { icon, appIcon, nodeIcon, avatarSvg, registerAppIcon, unregisterAppIcon, sanitizeSvgIcon } from './icons.js';
export { modal } from './modal.js';
export { showMenu, closeMenu } from './menu.js';
export { useStyle, injectAppStyle } from './style.js';

/* ---- 应用契约 ---- */
export { defineApp } from './app.js';
