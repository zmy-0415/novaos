/* NovaOS 系统层 —— 电源能力（SDK 子模块）
 *
 * 单独成文件而不是塞进 SDK barrel：只有「设置」和「终端」两个应用需要它，
 * 放进 barrel 会让每个应用都静态加载整个外壳（login/desktop/...）。
 */
export { power } from '../shell/power.js';
