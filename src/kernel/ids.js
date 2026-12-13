/* NovaOS 内核 —— 标识符生成
 *
 * 说明：这里用时间戳 + 随机后缀而不是 crypto.randomUUID，
 * 因为内核要能在无 WebCrypto 的宿主（Node 14 测试桩、旧浏览器）里工作。
 * 唯一性只要求"同一毫秒内不撞车"，随机后缀 36 进制 6 位足够。
 */

let counter = 0;

/** 生成形如 'n1x9k2z8f3' 的 id；prefix 用于可读性分组 */
export function uid(prefix = 'n') {
  counter = (counter + 1) % 0xffff;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/** 单调进程号（内核进程表用，不复用） */
export function createPidAllocator(start = 100) {
  let next = start;
  return () => next++;
}
