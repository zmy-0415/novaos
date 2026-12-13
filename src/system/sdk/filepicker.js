/* NovaOS 系统层 —— SDK 子模块：filepicker
 *
 * 统一文件选择器（各应用的「打开」共用）。用法：
 *   import { pickFile } from '../../system/sdk/filepicker.js';
 *   const p = await pickFile({ title: '打开文件', accept: ['md', 'txt'], startDir: `${users.homeOf()}/文档` });
 */
export { pickFile, matchAccept, sortEntries, visibleEntries, resolvePath } from '../services/file-picker.js';
