/* 轻量表格文件操作：新建 / 打开 / 保存 / CSV 导入导出
 * 通过只读访问器与加载回调与界面状态协作，不直接操作 DOM。
 */
import { vfs } from '../../../system/sdk/fs.js';
import { pickFile } from '../../../system/sdk/filepicker.js';
import { modal } from '../../../system/sdk/modal.js';
import { notify } from '../../../system/sdk/notify.js';
import { users } from '../../../system/sdk/users.js';
import { dirname } from '../../../system/sdk/dom.js';
import {
  normalizeColWidths, fillSheetFromJson, fillSheetFromCsv, serializeSheetDocument,
  downloadCsv, GRID_ROWS, MAX_ROWS,
} from './document.js';

export function createSheetFiles({
  cells, getPath, setPath, getDirty, setDirty, getColW, getComputed,
  recomputeAll, fmtNum, onApplyLoaded, refresh,
  maxRows = MAX_ROWS, defaultRows = GRID_ROWS, maxCols = 26,
}) {
  const defaultDir = () => `${users.homeOf()}/文档`;
  const defaultFile = () => getPath() || `${defaultDir()}/未命名.sheet.json`;

  async function newSheet() {
    if (getDirty()) {
      const go = await modal.confirm({ title: '新建表格', message: '当前表格尚未保存，确定放弃吗？', okText: '放弃', danger: true });
      if (!go) return false;
    }
    cells.clear();
    setPath(null);
    setDirty(false);
    onApplyLoaded({ rows: defaultRows, colWidths: normalizeColWidths([]) });
    return true;
  }

  async function openSheet() {
    const p = await pickFile({ title: '打开表格', accept: ['.sheet.json', '.csv', 'json'], startDir: dirname(defaultFile()) });
    if (!p) return;
    await loadSheetFile(p);
  }

  async function loadSheetFile(p) {
    try {
      const text = await vfs.read(p);
      if (/\.csv$/i.test(p)) {
        const doc = fillSheetFromCsv(cells, text, { maxRows, maxCols, defaultRows, minRows: 20 });
        setPath(null);
        setDirty(false);
        onApplyLoaded(doc);
      } else {
        const doc = fillSheetFromJson(cells, text, { maxRows, defaultRows, minRows: 20 });
        setPath(p);
        setDirty(false);
        onApplyLoaded(doc);
      }
    } catch (e) { modal.alert({ title: '打开失败', message: String(e?.message || e) }); }
  }

  async function save() {
    let p = getPath();
    if (!p) {
      p = await modal.prompt({ title: '保存表格', label: '保存到（VFS 路径）', value: `${defaultDir()}/未命名.sheet.json` });
      if (!p) return false;
    }
    try {
      await vfs.ensureDir(dirname(p));
      await vfs.write(p, serializeSheetDocument(cells, getColW()), { mime: 'application/json' });
      setPath(p);
      setDirty(false);
      refresh?.();
      notify.push({ title: '已保存', body: p, icon: 'save', source: '轻量表格' });
      return true;
    } catch (e) { modal.alert({ title: '保存失败', message: String(e?.message || e) }); return false; }
  }

  async function saveAs() {
    const p = await modal.prompt({ title: '另存为', label: '新路径', value: defaultFile() });
    if (!p) return false;
    setPath(p);
    return save();
  }

  async function importCsv() {
    const p = await modal.prompt({ title: '导入 CSV', label: 'CSV 文件路径', value: `${users.homeOf()}/下载/数据.csv`, required: false });
    if (!p) return;
    try {
      const doc = fillSheetFromCsv(cells, await vfs.read(p), { maxRows, maxCols, defaultRows, minRows: 20 });
      onApplyLoaded(doc);
      setDirty(true);
      refresh?.();
    } catch (e) { modal.alert({ title: '导入失败', message: String(e?.message || e) }); }
  }

  function exportCsv() {
    recomputeAll();
    downloadCsv({ cells, computed: getComputed(), fmtNum, path: getPath() || '' });
  }

  return { newSheet, openSheet, loadSheetFile, save, saveAs, importCsv, exportCsv };
}
