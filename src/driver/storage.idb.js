/* NovaOS HAL —— IndexedDB 封装：nodes(VFS 节点) + kv(键值设置)
 *
 * 版本迁移：MIGRATIONS[i] 负责把库从版本 i 升到 i+1，DB_VERSION = MIGRATIONS.length。
 * 要加索引/存储就在数组尾部追加一段，**绝不修改已有的第 0 段**（那会让老用户的数据结构对不上）。
 * 浏览器按 oldVersion 逐段补齐，因此从 v1 直接跳到 v3 也会顺序跑完 1→2、2→3。
 *
 * OPFS 大对象驱动已拆到 ./blob.opfs.js:本模块 re-export 它,并挂在 db.blob 上,
 * 所以 `import { db, blob } from '../driver/storage.idb.js'` 与 `db.blob` 行为不变。
 */
import { blob } from './blob.opfs.js';
export { blob } from './blob.opfs.js';

const DB_NAME = 'novaos';

export const MIGRATIONS = [
  /* v1：初始结构 */
  (d, tx) => {
    if (!d.objectStoreNames.contains('nodes')) d.createObjectStore('nodes', { keyPath: 'id' });
    const s = tx.objectStore('nodes');
    if (!s.indexNames.contains('parentId')) s.createIndex('parentId', 'parentId');
    if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
  },
];
export const DB_VERSION = MIGRATIONS.length;

let idb = null;

function openDB() {
  return new Promise((resolve, reject) => {
    const rq = indexedDB.open(DB_NAME, DB_VERSION);
    rq.onupgradeneeded = (e) => {
      const d = rq.result;
      const tx = rq.transaction;
      const from = e.oldVersion | 0;
      for (let v = from; v < MIGRATIONS.length; v++) {
        try { MIGRATIONS[v](d, tx); }
        catch (err) { console.error(`[db] 版本迁移 ${v} → ${v + 1} 失败`, err); throw err; }
      }
      if (from > 0) console.log(`[db] 已从 v${from} 迁移到 v${DB_VERSION}`);
    };
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  });
}

function done(rq) {
  return new Promise((resolve, reject) => {
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  });
}

export const db = {
  async init() {
    if (this._ok) return true;
    try {
      idb = await openDB();
      this._ok = true;
    } catch (e) {
      console.error('[db] IndexedDB 不可用', e);
      this._ok = false;
    }
    return this._ok;
  },
  get available() { return !!this._ok; },
  blob,   /* OPFS 大对象驱动(实现见 ./blob.opfs.js);Node/旧环境 available=false */

  /* ---- kv ---- */
  async getKV(key) {
    if (!this._ok) return this._memKV?.[key];
    const rq = idb.transaction('kv').objectStore('kv').get(key);
    return (await done(rq))?.v;
  },
  async setKV(key, val) {
    if (!this._ok) { if (!this._memKV) this._memKV = {}; this._memKV[key] = val; return; }
    await done(idb.transaction('kv', 'readwrite').objectStore('kv').put({ v: val }, key));
  },
  async delKV(key) {
    if (!this._ok) { delete this._memKV?.[key]; return; }
    await done(idb.transaction('kv', 'readwrite').objectStore('kv').delete(key));
  },

  /* ---- nodes ---- */
  async allNodes() {
    if (!this._ok) return this._memNodes ? [...this._memNodes.values()] : [];
    return done(idb.transaction('nodes').objectStore('nodes').getAll());
  },
  async putNodes(nodes) {
    if (!this._ok) { if (!this._memNodes) this._memNodes = new Map(); nodes.forEach(n => this._memNodes.set(n.id, n)); return; }
    await new Promise((resolve, reject) => {
      const t = idb.transaction('nodes', 'readwrite');
      const s = t.objectStore('nodes');
      for (const n of nodes) s.put(n);
      t.oncomplete = resolve; t.onerror = () => reject(t.error);
    });
  },
  async delNodes(ids) {
    if (!this._ok) { ids.forEach(id => this._memNodes?.delete(id)); return; }
    await new Promise((resolve, reject) => {
      const t = idb.transaction('nodes', 'readwrite');
      const s = t.objectStore('nodes');
      for (const id of ids) s.delete(id);
      t.oncomplete = resolve; t.onerror = () => reject(t.error);
    });
  },
  async clearAll() {
    if (!this._ok) return;
    await new Promise((resolve, reject) => {
      const t = idb.transaction(['nodes', 'kv'], 'readwrite');
      t.objectStore('nodes').clear(); t.objectStore('kv').clear();
      t.oncomplete = resolve; t.onerror = () => reject(t.error);
    });
  },

  async estimate() {
    try { return await navigator.storage?.estimate?.() ?? {}; } catch { return {}; }
  },
};
