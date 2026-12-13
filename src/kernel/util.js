/* NovaOS 内核 —— 通用纯函数工具（无 DOM、无定时器依赖以外的宿主 API） */

/** 尾沿防抖；返回的函数带 .now() 立即执行与 .cancel() */
export function debounce(fn, ms) {
  let t = null;
  const wrapped = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  wrapped.now = (...a) => { clearTimeout(t); fn(...a); };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}

export function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

/** 浅比较两个数组（权限声明、会话列表之类的小数组） */
export function sameList(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
