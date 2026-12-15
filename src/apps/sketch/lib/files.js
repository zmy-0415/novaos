/* 设计白板文件操作：新建 / 打开 / 保存 / 最近白板恢复 */
import { vfs } from '../../../system/sdk/fs.js';
import { pickFile } from '../../../system/sdk/filepicker.js';
import { modal } from '../../../system/sdk/modal.js';
import { notify } from '../../../system/sdk/notify.js';
import { users } from '../../../system/sdk/users.js';
import { newSketch, parseSketch } from './model.js';

export function createSketchFiles({
  getSketch, setSketch, getPath, setPath, setDirty,
  onNew, onLoaded, refresh,
}) {
  const dir = () => `${users.homeOf()}/文档/设计`;

  async function save(explicit) {
    try {
      const sk = getSketch();
      let p = getPath();
      if (!p) {
        const v = await modal.prompt({ title: '保存白板', label: '存为（~/文档/设计/ 下）', value: `${sk.name}.sketch.json` });
        if (!v) return false;
        p = `${dir()}/${v.replace(/\.sketch\.json$/i, '')}.sketch.json`;
      }
      await vfs.ensureDir(dir());
      await vfs.write(p, JSON.stringify(sk, null, 2));
      setPath(p);
      setDirty(false);
      refresh?.();
      if (explicit) notify.push({ title: '白板已保存', body: p, icon: 'palette', source: '设计白板' });
      return true;
    } catch (e) { modal.alert({ title: '保存失败', message: String(e?.message || e) }); return false; }
  }

  async function loadFile(p) {
    try {
      const sk = parseSketch(await vfs.read(p));
      setSketch(sk);
      setPath(p);
      setDirty(false);
      onLoaded?.();
    } catch (e) {
      modal.alert({ title: '白板打开失败', message: `${p}\n${String(e?.message || e)}` });
    }
  }

  async function openDialog() {
    const p = await pickFile({
      title: '打开白板', accept: ['.sketch.json'], startDir: dir(),
      hintText: '白板文件是 *.sketch.json；没有的话点「新建」开始',
    });
    if (p) await loadFile(p);
  }

  async function newDialog() {
    const v = await modal.prompt({ title: '新建白板', label: '名称', value: '新白板' });
    if (!v) return;
    setSketch(newSketch(v));
    setPath(null);
    setDirty(true);
    onNew?.();
    save(false);
  }

  async function restoreLast() {
    try {
      const nodes = (await vfs.list(dir())).filter(n => /\.sketch\.json$/i.test(n.name))
        .sort((a, b) => (b.modified || 0) - (a.modified || 0));
      if (nodes.length) { await loadFile(`${dir()}/${nodes[0].name}`); return true; }
    } catch { /* 首次使用：空白白板 */ }
    return false;
  }

  return { save, openDialog, newDialog, loadFile, restoreLast };
}
