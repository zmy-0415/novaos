/* NovaOS 服务 —— 用户应用沙箱（对外入口 / 公开形状）
 *
 * 背景：/apps 下的单文件应用与 .napkg 过去由 registry 经 data:URL 在系统同一 JS realm 里
 * import，应用可以自行 import 系统模块拿到未经守卫的 vfs/ai，perms 门面形同虚设。
 * 现在：用户应用代码在 sandbox="allow-scripts"（不给 allow-same-origin → 不透明源）的 iframe
 * 里执行，系统对象一律不可达；唯一的能力通道是 RPC，落到 perms 守卫后的门面。
 *
 * 无 iframe 能力的环境（Node 测试桩）返回 supported()=false，registry 退回旧的 realm 内加载，
 * 保证既有测试与脚本可用；浏览器里用户应用永远走沙箱。
 *
 * 实现拆到三个子模块，本文件只保留环境探测与对外 re-export（导出形状与拆分前一致）：
 *   - sandbox-protocol.js：协议版本、超时/配额上限、SURFACE 白名单、消息编解码与校验
 *   - sandbox-probe.js   ：guest 引导脚本 / 主题 / 包内样式 → srcdoc，以及元数据探针
 *   - sandbox-host.js    ：SandboxHost（RPC 分发）与 hostLaunch（iframe 生命周期）
 */
import { PROTOCOL, SURFACE, META_KEYS } from './sandbox-protocol.js';
import { GUEST_BASE_CSS, guestSource, probe, readPackageCss } from './sandbox-probe.js';
import { SandboxHost, hostLaunch } from './sandbox-host.js';

export { PROTOCOL, SURFACE, META_KEYS };
export { GUEST_BASE_CSS, guestSource, probe, readPackageCss };
export { SandboxHost, hostLaunch };

let _supported = null;
/** 当前环境能否运行真沙箱（Node 桩里没有 HTMLIFrameElement，也没有 srcdoc）。
 *  结果只算一次并缓存：运行期环境不会变，重复探测只会拖慢 /apps 扫描。 */
export function supported() {
  if (_supported !== null) return _supported;
  try {
    const proto = globalThis.location?.protocol;
    _supported = typeof document !== 'undefined'
      && typeof document.createElement === 'function'
      && (proto === 'http:' || proto === 'https:')
      && typeof globalThis.addEventListener === 'function'
      && typeof globalThis.HTMLIFrameElement === 'function'
      && 'srcdoc' in globalThis.HTMLIFrameElement.prototype;
  } catch { _supported = false; }
  return _supported;
}

export const sandbox = { supported, hostLaunch, probe, readPackageCss, SURFACE, META_KEYS, PROTOCOL };
