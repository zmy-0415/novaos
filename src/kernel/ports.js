/* NovaOS 内核 —— 端口契约（Ports）
 *
 * 这是内核与驱动之间的"头文件"：只有类型与形状断言，没有任何实现。
 * 驱动层实现这些端口，组合根（src/main.js）负责把具体驱动注入内核。
 *
 * 依赖倒置的意义：
 *   内核不认识 IndexedDB / OPFS / WebAudio，只认下面这些方法；
 *   于是内核可以在 Node 里用内存驱动直接构造，单测不需要任何浏览器桩。
 */

/**
 * @typedef {Object} NodeRecord
 * @property {string} id
 * @property {string} parentId
 * @property {string} name
 * @property {'file'|'dir'} type
 * @property {string} [content]
 * @property {number} modified
 * @property {number} [size]
 * @property {string} [mime]
 * @property {string} [opfsRef]
 * @property {boolean} [trashed]
 */

/**
 * 结构化存储：nodes 与 kv 两个集合。
 * 约定：批量写必须是单事务（要么全成功，要么全失败）。
 * @typedef {Object} StoragePort
 * @property {() => Promise<boolean>} [init] 打开底层连接；失败返回 false，内核降级为纯内存
 * @property {() => Promise<NodeRecord[]>} allNodes
 * @property {(nodes: NodeRecord[]) => Promise<void>} putNodes
 * @property {(ids: string[]) => Promise<void>} delNodes
 * @property {(key: string) => Promise<any>} getKV
 * @property {(key: string, value: any) => Promise<void>} setKV
 * @property {(key: string) => Promise<void>} delKV
 * @property {() => Promise<void>} clearAll
 * @property {() => Promise<{usage?: number, quota?: number}>} [estimate]
 */

/**
 * 大对象存储：超过阈值（当前 1MB）的文件正文。
 * 约定：write 失败返回 false 而不是抛错（调用方回退内联存储，保证数据不丢）；
 *      read 在对象不存在时抛错。
 * @typedef {Object} BlobPort
 * @property {boolean} available
 * @property {(id: string, bytes: Uint8Array) => Promise<boolean>} write
 * @property {(id: string) => Promise<Uint8Array>} read
 * @property {(id: string) => Promise<boolean>} delete
 * @property {() => Promise<{files: number, bytes: number}>} usage
 * @property {() => Promise<boolean>} clear
 */

/**
 * 时间与动画：内核不直接摸全局定时器，便于测试里推进时间。
 * @typedef {Object} ClockPort
 * @property {() => number} now
 * @property {(fn: Function, ms: number) => any} setTimeout
 * @property {(handle: any) => void} clearTimeout
 * @property {(fn: Function) => any} requestAnimationFrame
 * @property {(handle: any) => void} cancelAnimationFrame
 */

/**
 * 口令派生（认证）：WebCrypto 可用时走 PBKDF2，不可用时由驱动上报降级原因。
 * @typedef {Object} CryptoPort
 * @property {(algo: string, data: Uint8Array) => Promise<Uint8Array>} digest
 * @property {(password: string, salt: Uint8Array, iterations: number) => Promise<Uint8Array>} derive
 * @property {() => string|null} weakness 非安全上下文/无 SubtleCrypto 时的原因
 */

/**
 * 网络：统一超时与中止语义。
 * @typedef {Object} NetPort
 * @property {(url: string, init?: RequestInit) => Promise<Response>} fetch
 */

/**
 * 声音：静音时 implementation 为空实现，内核不需要知道。
 * @typedef {Object} AudioPort
 * @property {() => void} unlock
 * @property {(opts: object) => void} tone
 * @property {(name: string) => void} play
 * @property {(v: number) => void} setVolume
 */

/**
 * 剪贴板。
 * @typedef {Object} ClipboardPort
 * @property {(text: string) => Promise<void>} writeText
 * @property {() => Promise<string>} readText
 */

/**
 * 显示与窗口装饰：窗口管理器用它替代直接读 innerWidth / matchMedia。
 * @typedef {Object} DisplayPort
 * @property {() => {w: number, h: number}} viewport
 * @property {(query: string) => boolean} matchMedia
 * @property {(el: any, frames: any[], opts: object) => any} animate
 */

/**
 * 本机桥接（浏览器 ↔ 本机 start.ps1 的 /host API）。
 * @typedef {Object} HostPort
 * @property {boolean} available
 * @property {(path: string, body: object) => Promise<any>} post
 */

/** 端口 → 必需方法表（供组合根与测试断言实现是否完整） */
export const PORT_SHAPES = {
  storage: ['allNodes', 'putNodes', 'delNodes', 'getKV', 'setKV', 'delKV', 'clearAll'],
  blob: ['write', 'read', 'delete', 'usage', 'clear'],
  clock: ['now', 'setTimeout', 'clearTimeout'],
  crypto: ['digest', 'derive'],
  net: ['fetch'],
  audio: ['tone', 'setVolume'],
  clipboard: ['writeText', 'readText'],
  display: ['viewport', 'matchMedia'],
  host: ['post'],
};

/**
 * 形状断言：注入时早失败，避免运行到一半才发现缺方法。
 * @param {string} port
 * @param {object} impl
 */
export function assertPort(port, impl) {
  const need = PORT_SHAPES[port];
  if (!need) throw new Error(`未知端口: ${port}`);
  if (!impl) throw new Error(`端口 ${port} 未注入实现`);
  const missing = need.filter(m => typeof impl[m] !== 'function');
  if (missing.length) throw new Error(`端口 ${port} 缺少方法: ${missing.join(', ')}`);
  return impl;
}
