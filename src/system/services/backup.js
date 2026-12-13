/* NovaOS 服务 —— 自动快照备份
 * 定期把虚拟磁盘全量快照写入 /system/backups/，滚动保留最近 N 份。
 * 防护目标：误删、应用 bug、数据损坏 —— 配合"设置 → 备份"的手动导出/导入。
 * 快照写回 VFS（IndexedDB），不打扰用户；注意排除快照目录自身，避免套娃膨胀。
 * 快照策略（间隔 / 保留份数）可在设置页调整，持久化于 settings 的 backupPolicy 键。
 */
import { vfs } from './fs.js';
import { settings } from './settings.js';

const DIR = '/system/backups';
const PREFIX = 'snapshot-';
const FIRST_DELAY_MS = 10_000;        // 启动后 10 秒先做一份

/* 当前策略（settings 持久化；未配置用默认值） */
export function snapshotPolicy() {
  const p = settings.get('backupPolicy', {});
  return {
    intervalMin: [10, 30, 60, 120].includes(p.intervalMin) ? p.intervalMin : 30,
    keep: [3, 5, 10, 20].includes(p.keep) ? p.keep : 5,
  };
}
export function setSnapshotPolicy(next) {
  const cur = snapshotPolicy();
  settings.set('backupPolicy', { ...cur, ...next });
  startAutoBackup();   // 重新按新策略调度
}

/* 进程内单调序号：同一毫秒内连拍多份快照时，文件名仍能排出时间序 */
let _SEQ = 0;
/* 快照文件按"新→旧"排序：优先节点 mtime（同毫秒回落到文件名，含单调序号） */
const byNewestFirst = (a, b) => (b.modified || 0) - (a.modified || 0) || b.name.localeCompare(a.name);

function collectSubtreeIds(rootId, out = new Set()) {
  out.add(rootId);
  for (const cid of vfs.children.get(rootId) || []) {
    if (vfs.nodes.has(cid)) collectSubtreeIds(cid, out);
  }
  return out;
}

export async function snapshot() {
  try {
    await vfs.ensureDir(DIR);
    const data = await vfs.dump();
    /* 从快照中剔除备份目录自身（防止快照里套快照） */
    const bk = vfs.stat(DIR);
    if (bk) {
      const skip = collectSubtreeIds(bk.id);
      data.nodes = data.nodes.filter(n => !skip.has(n.id));
    }
    const stamp = new Date();
    const pad = (x) => String(x).padStart(2, '0');
    const ms = String(stamp.getMilliseconds()).padStart(3, '0');
    /* 进程内单调序号：同一毫秒内连拍多份也能按名字排对时间序（随机后缀做不到） */
    const uniq = (_SEQ = (_SEQ + 1) % 46656).toString(36).padStart(3, '0');
    const name = `${PREFIX}${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}${pad(stamp.getSeconds())}-${ms}-${uniq}`;
    await vfs.write(`${DIR}/${name}.json`, JSON.stringify(data));

    /* 滚动清理：只保留最近 keep 份（byNewestFirst 已按新→旧排，保头去尾） */
    const { keep } = snapshotPolicy();
    const files = (await vfs.list(DIR))
      .filter(n => n.type === 'file' && n.name.startsWith(PREFIX))
      .sort(byNewestFirst);
    for (const old of files.slice(keep)) {
      await vfs.rm(`${DIR}/${old.name}`, { toTrash: false });
    }
    return `${DIR}/${name}.json`;
  } catch (e) {
    console.warn('[backup] 自动快照失败:', e);
    return null;
  }
}

/* 最近一份快照的节点数据（供"从快照恢复"使用） */
export async function latestSnapshotNodes() {
  const files = (await vfs.list(DIR).catch(() => []))
    .filter(n => n.type === 'file' && n.name.startsWith(PREFIX))
    .sort(byNewestFirst);
  if (!files.length) return null;
  const raw = await vfs.read(`${DIR}/${files[0].name}`);
  const data = JSON.parse(raw);
  return Array.isArray(data?.nodes) ? data.nodes : null;
}

/* ---------------- 备份脱敏（docs/ai-design.md §8） ----------------
 * 导出备份默认剥除所有 apiKey 字段（settings.json 及任意 JSON 文件内容），
 * 自动快照（本机 /system/backups）保持原样，保证"恢复到本机"完整可用。 */

const SECRET_KEYS = ['apiKey', 'api_key'];
const MENTIONS_SECRET = /api[_-]?key/i;

function stripSecretsDeep(value, depth = 0) {
  /* 快照文件的内容是"JSON 字符串套 JSON"：必须再解一层，否则内层的 apiKey 漏网。
     先用正则粗筛，没提到密钥名的字符串原样返回（避免无谓地重新序列化用户文件）。 */
  if (typeof value === 'string') {
    if (depth >= 6 || !MENTIONS_SECRET.test(value)) return value;
    const t = value.trimStart();
    if (!t.startsWith('{') && !t.startsWith('[')) return value;
    try { return JSON.stringify(stripSecretsDeep(JSON.parse(value), depth + 1)); }
    catch { return value; }
  }
  if (Array.isArray(value)) return value.map(v => stripSecretsDeep(v, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEYS.includes(k)) continue;
      out[k] = stripSecretsDeep(v, depth + 1);
    }
    return out;
  }
  return value;
}

/** 导出前脱敏：仅处理内容为 JSON 对象的文件节点；includeSecrets=true 时原样返回 */
export function sanitizeBackupData(data, { includeSecrets = false } = {}) {
  if (includeSecrets) return data;
  const nodes = (Array.isArray(data?.nodes) ? data.nodes : []).map(n => {
    if (n.type !== 'file' || typeof n.content !== 'string') return n;
    const t = n.content.trimStart();
    if (!t.startsWith('{') && !t.startsWith('[')) return n;
    try {
      return { ...n, content: JSON.stringify(stripSecretsDeep(JSON.parse(n.content)), null, 2) };
    } catch { return n; }
  });
  return { ...data, nodes };
}

/* ---------------- 时光机（以前的版本） ---------------- */

/** 快照文件名 snapshot-YYYYMMDD-HHMMSS-mmm-xxx → Date（解析失败返回 null） */
function snapshotDate(name) {
  const m = name.match(/^snapshot-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{3})/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]);
}

/** 列出全部快照（新→旧）：[{ file, name, time }]。
 * 排序用节点 mtime（同毫秒回落文件名里的单调序号），随机后缀排序问题已根治。 */
export async function listSnapshots() {
  const files = (await vfs.list(DIR).catch(() => []))
    .filter(n => n.type === 'file' && n.name.startsWith(PREFIX))
    .sort(byNewestFirst);
  return files.map(f => ({ file: `${DIR}/${f.name}`, name: f.name, time: snapshotDate(f.name) }));
}

/** 读取一份快照的节点数组；不存在返回 null */
export async function readSnapshotNodes(file) {
  try {
    const data = JSON.parse(await vfs.read(file));
    return Array.isArray(data?.nodes) ? data.nodes : null;
  } catch { return null; }
}

/**
 * 查询某路径的历史版本：在各快照里按"重建路径"匹配同名同目录的文件节点。
 * 返回 [{ file, time, node }]，新→旧。
 */
export async function versionsOf(vfsPath) {
  const snaps = await listSnapshots();
  const wantName = vfsPath.split('/').pop();
  const out = [];
  for (const s of snaps.slice(0, 12)) {   // 最多翻 12 份，避免大库卡顿
    const nodes = await readSnapshotNodes(s.file);
    if (!nodes) continue;
    const byId = new Map(nodes.map(n => [n.id, n]));
    const pathOf = new Map();
    const build = (n) => {
      if (pathOf.has(n.id)) return pathOf.get(n.id);
      const parent = n.parentId ? byId.get(n.parentId) : null;
      /* 根节点 name 为空串：其子节点路径以 "/" 开头；更深层正常拼接 */
      const p = parent ? `${build(parent)}/${n.name}` : (n.name ? `/${n.name}` : '');
      pathOf.set(n.id, p);
      return p;
    };
    const hit = nodes.find(n => n.type === 'file' && n.name === wantName && build(n) === vfsPath);
    if (hit) out.push({ file: s.file, time: s.time, node: hit });
  }
  return out;
}

let started = false;
let timer = null;
export function startAutoBackup() {
  const { intervalMin } = snapshotPolicy();
  if (!started) {
    started = true;
    setTimeout(() => { snapshot(); }, FIRST_DELAY_MS);
  }
  /* 策略变更即时生效：重置定时器（setSnapshotPolicy 会再调一次本函数） */
  if (timer) clearInterval(timer);
  timer = setInterval(() => { snapshot(); }, intervalMin * 60 * 1000);
}
