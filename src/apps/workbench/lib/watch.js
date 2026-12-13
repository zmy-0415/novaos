/* 代码工作台 —— 宿主目录外部变更监听
 *
 * 每 5 秒对比项目根第一层条目签名：变了就刷树/作废全文索引/刷 git。
 * 打开中的文件被外部改过：内容干净就自动重载，有未保存改动则打 stale 标记让用户决定。
 * 与 session 分开的动机：轮询会跨多层重绘，独立成文件便于单独调间隔与停表。
 */
import { vfs } from '../../../system/sdk/fs.js';

/**
 * @param {object} deps
 * @param {() => string} deps.getRoot
 * @param {Array} deps.tabs 打开中的标签（会被就地更新 text/saved/modified/external）
 * @param {() => object} deps.activeTab
 * @param {{taEl: object, reHighlight: Function}} deps.view
 * @param {() => void} deps.renderTabs
 * @param {() => void} deps.refreshStatus
 * @param {() => void} deps.onFsChange 顶层条目签名变化
 * @param {number} [deps.intervalMs]
 */
export function createFsWatch({ getRoot, tabs, activeTab, view, renderTabs, refreshStatus, onFsChange, intervalMs = 5000 }) {
  let timer = 0;
  let sig = '';

  async function tick() {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!vfs.isHostPath(getRoot())) return;
    try {
      const nodes = await vfs.list(getRoot(), { hidden: false });
      const next = nodes.map(n => n.name + ':' + (n.modified || 0) + ':' + (n.size || 0)).join('|');
      if (sig && next !== sig) onFsChange?.();
      sig = next;
    } catch { /* 目录被删等场景静默 */ }
    /* 打开中的文件被外部改过：干净就自动重载，脏就标出来让用户决定 */
    for (const t of tabs) {
      const st = await vfs.statAsync(t.path).catch(() => null);
      if (!st || !t.modified || st.modified === t.modified) { if (t.external) { t.external = false; renderTabs(); } continue; }
      const disk = await vfs.read(t.path).catch(() => null);
      if (disk === null) continue;
      if (t.text === t.saved) {
        t.text = t.saved = disk; t.modified = st.modified;
        if (activeTab() === t) { view.taEl.value = disk; view.reHighlight(disk, t.lang); }
        t.external = false;
      } else t.external = true;
      renderTabs();
      if (activeTab() === t) refreshStatus();
    }
  }

  return {
    start() { if (!timer) timer = setInterval(tick, intervalMs); },
    stop() { clearInterval(timer); timer = 0; },
  };
}
