/* 文本编辑器会话：把标签页序列化成可恢复的快照
 * 干净且有路径的标签只存路径（再次读取文件）；未保存/未命名标签保留正文。
 * 纯函数，可在 node 下测试。
 */

export const SESSION_VERSION = 1;
export const MAX_TABS = 12;

export function isDirtyTab(tab) {
  return !!tab && tab.value !== tab.saved;
}

/**
 * @param {Array<{path:string|null,value:string,saved:string,selStart?:number,selEnd?:number,scrollTop?:number}>} tabs
 * @param {number} activeIndex
 * @param {{includeDirty?: boolean}} [opts]
 */
export function serializeSession(tabs, activeIndex = 0, opts = {}) {
  const includeDirty = opts.includeDirty !== false;
  const list = [];
  for (const t of tabs || []) {
    if (!t) continue;
    const dirty = isDirtyTab(t);
    if (!includeDirty && dirty && !t.path) continue;
    if (!includeDirty && dirty) {
      /* 放弃修改并关闭：只保留路径，下次按磁盘内容打开 */
      list.push({ path: t.path, selStart: 0, selEnd: 0, scrollTop: 0 });
      continue;
    }
    if (!t.path && !t.value) continue;
    const row = {
      path: t.path || null,
      selStart: Number(t.selStart) || 0,
      selEnd: Number(t.selEnd) || 0,
      scrollTop: Number(t.scrollTop) || 0,
    };
    if (dirty || !t.path) {
      row.value = String(t.value ?? '');
      row.saved = String(t.saved ?? '');
    }
    list.push(row);
    if (list.length >= MAX_TABS) break;
  }
  return {
    version: SESSION_VERSION,
    active: Math.max(0, Math.min(Number(activeIndex) || 0, Math.max(0, list.length - 1))),
    tabs: list,
  };
}

/** 解析会话；只做结构校验，读取文件与创建标签由界面层完成 */
export function parseSession(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { return { tabs: [], active: 0 }; }
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.tabs)) return { tabs: [], active: 0 };
  const tabs = [];
  for (const t of data.tabs) {
    if (!t || typeof t !== 'object') continue;
    const path = typeof t.path === 'string' && t.path ? t.path : null;
    const value = typeof t.value === 'string' ? t.value : null;
    if (!path && value == null) continue;
    tabs.push({
      path,
      value,
      saved: typeof t.saved === 'string' ? t.saved : null,
      selStart: Math.max(0, Number(t.selStart) || 0),
      selEnd: Math.max(0, Number(t.selEnd) || 0),
      scrollTop: Math.max(0, Number(t.scrollTop) || 0),
    });
    if (tabs.length >= MAX_TABS) break;
  }
  return { tabs, active: Math.max(0, Math.min(Number(data.active) || 0, Math.max(0, tabs.length - 1))) };
}
