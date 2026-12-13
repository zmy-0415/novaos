/* NovaOS 系统层 —— cron 语义（SDK 子模块）
 *
 * 实现在内核层（kernel/cron.js），这里只是把软件层能看到的入口收敛到 SDK。
 * devkit 的 cron 小工具与本模块共用同一份解析器，避免系统层反向 import 应用内部库。
 */
export { parseCron, nextRuns } from '../../kernel/cron.js';
