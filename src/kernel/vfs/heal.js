/* NovaOS 内核 —— VFS 启动自愈：骨架补建、孤儿收容、双挂载与 mime 回填
 * 与 vfs.js 解耦：只通过传入的 VFS 实例读写 nodes/children，便于单独测试。
 */
import { TRASH_ID, newNode, guessMime } from './model.js';

  /**
   * 启动骨架自愈（幂等）：
   * 1) root / home / apps / system / tmp / 回收站 缺失则补建（存在则绝不重复创建，
   *    避免"骨架断裂后每次启动重建空目录 → settings 读不到 → 每次重新 seed"）；
   * 2) parentId 指向已不存在节点的孤儿，收容到 /home/恢复的文件，让数据重新可达。
   */export async function healDisk(v) {
    const mk = (parentId, name, type = 'dir', extra = {}) => {
      const n = newNode({ parentId, name, type, ...extra });
      v.nodes.set(n.id, n);
      if (!v.children.has(parentId)) v.children.set(parentId, new Set());
      v.children.get(parentId).add(n.id);
      v._markDirty(n);
      return n;
    };
    let touched = false;

    if (!v.nodes.has('root')) {
      const root = newNode({ id: 'root', parentId: null, name: '', type: 'dir' });
      v.nodes.set('root', root);
      if (!v.children.has('root')) v.children.set('root', new Set());
      v._markDirty(root);
      touched = true;
      console.warn('[vfs] 检测到根节点缺失，已重建目录骨架');
    }

    for (const name of ['home', 'apps', 'system', 'tmp']) {
      if (!v._child('root', name)) { mk('root', name); touched = true; }
    }
    if (!v.nodes.has(TRASH_ID) && !v._child('root', '回收站')) {
      mk('root', '回收站', 'dir', { id: TRASH_ID, hidden: true });
      touched = true;
    } else if (!v.nodes.has(TRASH_ID)) {
      /* 有"回收站"目录但 id 不是固定 TRASH_ID：补一个别名节点，保证 trashList 可用 */
      const legacy = v._child('root', '回收站');
      const n = newNode({ id: TRASH_ID, parentId: 'root', name: '回收站', type: 'dir', hidden: true });
      v.nodes.set(TRASH_ID, n);
      v.children.get('root')?.add(TRASH_ID);
      v._markDirty(n);
      /* 旧目录内容迁移到固定 id 节点下 */
      if (!v.children.has(TRASH_ID)) v.children.set(TRASH_ID, new Set());
      for (const cid of [...(v.children.get(legacy.id) || [])]) {
        const c = v.nodes.get(cid);
        if (!c) continue;
        v.children.get(legacy.id)?.delete(cid);
        c.parentId = TRASH_ID;
        v.children.get(TRASH_ID).add(cid);
        v._markDirty(c);
      }
      touched = true;
    }

    /* 孤儿收容：父节点缺失的条目统一挂到 /home/恢复的文件，数据不再"失踪" */
    const orphans = [...v.nodes.values()].filter(n => n.id !== 'root' && (!n.parentId || !v.nodes.has(n.parentId)));
    if (orphans.length) {
      const home = v._child('root', 'home');
      const rescueDir = v._child(home.id, '恢复的文件')
        || mk(home.id, '恢复的文件', 'dir', {});
      if (!v.children.has(rescueDir.id)) v.children.set(rescueDir.id, new Set());
      for (const n of orphans) {
        if (n.id === rescueDir.id) continue;
        v.children.get(n.parentId)?.delete(n.id);
        n.parentId = rescueDir.id;
        v.children.get(rescueDir.id).add(n.id);
        v._markDirty(n);
      }
      touched = true;
      console.warn(`[vfs] 已将 ${orphans.length} 个断链节点恢复到 /home/恢复的文件`);
    }

    /* 双挂载修复：同一节点只允许挂在 parentId 指向的父级下，多余的挂载一律摘除 */
    for (const n of v.nodes.values()) {
      if (n.id === 'root' || !n) continue;
      for (const [pid, ids] of v.children) {
        if (pid !== n.parentId && ids.has(n.id)) { ids.delete(n.id); touched = true; }
      }
    }

    /* mime 修复：旧版本把所有未指定类型的文件都写成 text/plain（png 等二进制也被误标），按扩展名回填 */
    for (const n of v.nodes.values()) {
      if (!n || n.type !== 'file') continue;
      const want = guessMime(n.name, 'file');
      if (n.mime !== want) { n.mime = want; v._markDirty(n); touched = true; }
    }

    if (touched) await v.flush();
}
