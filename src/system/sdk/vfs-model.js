/* NovaOS 系统层 —— SDK 子模块：vfs-model
 *
 * 由 tools/split-sdk.mjs 按 sdk/index.js 的来源生成，只转发本域能力。
 * 应用按需导入（例如 sdk/fs.js），避免为一个模块把整个平台拉进开机模块图。
 */
export { TRASH_ID, OPFS_THRESHOLD, deepClone, guessMime, isBinaryNode, isImageName, isImageNode, shortcutAppOf, isDataUrl, bytesToDataUrl, dataUrlToBytes, newNode } from '../../kernel/vfs/model.js';
