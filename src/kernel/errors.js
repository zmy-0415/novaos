/* NovaOS 内核 —— 错误模型
 *
 * 内核只抛 NovaError（带稳定 code）；系统层负责把 code 翻译成用户可读通知，
 * crashlog 按 code 分类而不是靠字符串匹配。
 */

export const CODES = {
  ENOENT: '文件或目录不存在',
  EEXIST: '同名节点已存在',
  ENOTDIR: '路径不是目录',
  EISDIR: '路径是目录',
  ENOTEMPTY: '目录非空',
  EPERM_PERMS: '应用权限不足',
  EACCES: '系统保护区不可写入',
  EIO: '存储读写失败',
  EBUSY: '资源被占用',
  EROFS: '只读模式（其他标签页持有存储锁）',
  ENOTSUP: '当前环境不支持该能力',
  EINVAL: '参数非法',
  ECANCEL: '操作已取消',
};

export class NovaError extends Error {
  /**
   * @param {keyof CODES} code
   * @param {string} [message] 缺省用 CODES 的说明
   * @param {object} [detail] 附加诊断信息（路径、权限名等）
   */
  constructor(code, message, detail) {
    super(message || CODES[code] || code);
    this.name = 'NovaError';
    this.code = code;
    if (detail) this.detail = detail;
  }
}

export function isNovaError(e) {
  return !!e && e.name === 'NovaError' && typeof e.code === 'string';
}

/** 统一收口：把任意异常包装成 NovaError（已是的原样返回） */
export function toNovaError(e, fallback = 'EIO') {
  if (isNovaError(e)) return e;
  const err = new NovaError(fallback, e?.message ? String(e.message) : undefined);
  if (e && e.stack) err.stack = e.stack;
  return err;
}

/** 断言：条件不成立时抛指定 code */
export function invariant(cond, code, message, detail) {
  if (!cond) throw new NovaError(code, message, detail);
}
