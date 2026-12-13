/* NovaOS 系统层 —— 文件系统服务
 *
 * 职责：把内核的 VFS 与驱动层的实现**装配**在一起，对外只暴露 vfs 单例。
 * 这是"系统层可依赖驱动层"的唯一落点；内核本身不认识任何驱动（见 kernel/ports.js）。
 */
import { createVfs } from '../../kernel/vfs/kernel.js';
import { createDrivers } from '../../driver/index.js';

/** 默认装配：真实驱动（IndexedDB + OPFS） */
export const vfs = createVfs(createDrivers());

export default vfs;
