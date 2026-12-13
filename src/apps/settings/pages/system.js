/* 设置 · 系统 —— 显示亮度 / 存储与配额 / 备份导入导出 / 自动快照 / 离线缓存 / 重置
 *
 * 页面契约：export default { id, title, render(ctx) }
 * ctx 由 app.js 提供：{ win, args, pane, ipc, rerender(), track(off) }
 */
import { registry } from '../../../system/sdk/apps.js';
import { latestSnapshotNodes, snapshot, snapshotPolicy, setSnapshotPolicy, sanitizeBackupData } from '../../../system/sdk/backup.js';
import { el } from '../../../system/sdk/dom.js';
import { env, fmtBytes } from '../../../system/sdk/env.js';
import { vfs } from '../../../system/sdk/fs.js';
import { modal } from '../../../system/sdk/modal.js';
import { notify } from '../../../system/sdk/notify.js';
import { settings } from '../../../system/sdk/settings.js';
import { power } from '../../../system/sdk/power.js';
import { section, row, pageEl } from './ui.js';

export default {
  id: 'system',
  title: '系统',

  render(ctx) {
    const { pane } = ctx;
    const usage = vfs.usageStats('/');
    pane.append(pageEl(
      section('显示'),
      row(el('span', { text: '屏幕亮度' }),
        el('input', {
          type: 'range', min: 30, max: 100, value: Math.round(settings.get('brightness', 1) * 100), style: { width: '220px' },
          oninput: e => settings.set('brightness', e.target.value / 100),
        })),
      section('存储', '所有数据保存在浏览器 IndexedDB 中；清除浏览器站点数据会重置整个系统。'),
      el('div', { class: 'set-row col' },
        el('div', { class: 'hint', text: `虚拟磁盘：${usage.files} 个文件 / ${usage.dirs} 个目录，共 ${fmtBytes(usage.bytes)}` }),
        el('div', { class: 'hint', id: 'set-quota', text: '配额统计中…' }),
      ),
      section('备份', '备份内容为虚拟磁盘的全部文件（JSON 格式）。'),
      row(el('span', { text: '导出全部文件' }),
        el('button', { class: 'btn', text: '导出备份', onclick: exportBackup })),
      row(el('span', { text: '从备份导入（合并）' }),
        el('button', { class: 'btn', text: '选择备份文件…', onclick: () => importBackup(ctx) })),
      /* 快照策略：间隔 + 保留份数（services/backup.js 读取 backupPolicy） */
      section('自动快照策略', '系统按固定间隔把全部文件拍成快照（可在资源管理器右键「以前的版本」找回误删/误改的文件）。'),
      row(el('span', { text: '快照间隔' }),
        el('select', { class: 'input', style: { width: '160px' }, onchange: e => setSnapshotPolicy({ intervalMin: Number(e.target.value) }) },
          ...[10, 30, 60, 120].map(m => el('option', {
            value: String(m), text: m >= 60 ? `${m / 60} 小时` : `${m} 分钟`,
            selected: snapshotPolicy().intervalMin === m,
          })))),
      row(el('span', { text: '保留份数' }),
        el('select', { class: 'input', style: { width: '160px' }, onchange: e => setSnapshotPolicy({ keep: Number(e.target.value) }) },
          ...[3, 5, 10, 20].map(k => el('option', {
            value: String(k), text: `最近 ${k} 份`,
            selected: snapshotPolicy().keep === k,
          })))),
      row(el('span', { text: '快照管理' }),
        el('button', { class: 'btn', text: '立即快照', onclick: async () => { const r = await snapshot(); if (r) notify.push({ title: '快照完成', body: '可在资源管理器右键「以前的版本」查看历史', icon: 'history', source: '备份' }); } }),
        el('button', { class: 'btn', text: '打开快照目录', onclick: () => registry.launch('explorer', { path: '/system/backups' }) }),
        el('button', { class: 'btn', text: '从最近快照恢复', onclick: restoreLatestSnapshot })),
      el('div', { class: 'set-row col', id: 'set-sw-card' },
        el('div', { class: 'hint', id: 'set-sw-status', text: '离线缓存（Service Worker）检测中…' }),
        el('div', { class: 'row', id: 'set-sw-btns', style: { display: 'none', gap: '8px' } },
          el('button', { class: 'btn', text: '检查更新', onclick: swCheckUpdate }),
          el('button', { class: 'btn danger', text: '清除离线缓存', onclick: () => swClearCache(ctx) }),
        ),
      ),
      section('危险操作'),
      row(el('span', { text: '抹除全部数据并重置系统', style: { color: 'var(--danger, #e5484d)' } }),
        el('button', { class: 'btn danger', text: '重置 NovaOS…', onclick: resetSystem })),
    ));
    env.storage().then(s => {
      const q = pane.querySelector('#set-quota');
      if (q) q.textContent = s.quota ? `浏览器配额：已用 ${fmtBytes(s.usage || 0)} / 可用 ${fmtBytes(s.quota)}` : '配额：未知';
    });
    renderSwStatus(ctx);
  },
};

/* ---------------- 离线缓存（Service Worker）状态与更新 ---------------- */
async function renderSwStatus(ctx) {
  const { pane } = ctx;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) {
    const el2 = pane.querySelector('#set-sw-status');
    if (el2) el2.textContent = '离线缓存：当前环境不支持 Service Worker（需通过 start.ps1 的本地服务器访问）。';
    return;
  }
  const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
  const status = pane.querySelector('#set-sw-status');
  const btns = pane.querySelector('#set-sw-btns');
  if (!status) return;
  if (!reg) {
    status.textContent = '离线缓存：尚未注册（刷新页面后生效）。';
    return;
  }
  const active = reg.active ? '已激活' : '安装中';
  const waiting = reg.waiting ? ' · 有新版本待生效' : '';
  status.textContent = `离线缓存：${active}${waiting}。断网后二次打开仍可使用已缓存的内容。`;
  if (btns) btns.style.display = '';
}

async function swCheckUpdate() {
  const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
  if (!reg) return;
  await reg.update().catch(() => { });
  if (reg.waiting) {
    const ok = await modal.confirm({
      title: '发现新版本',
      message: '已下载新版本离线缓存。应用后页面将自动刷新。',
      okText: '立即更新',
    });
    if (!ok) return;
    reg.waiting.postMessage('SKIP_WAITING');
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  } else {
    modal.alert({ title: '已是最新版本', message: '离线缓存已是最新，无需更新。' });
  }
}

async function swClearCache(ctx) {
  const keys = await caches.keys().catch(() => []);
  for (const k of keys.filter(k => k.startsWith('novaos-'))) await caches.delete(k).catch(() => { });
  notify.push({ title: '离线缓存已清除', body: '下次在线访问将重新缓存。', icon: 'info', source: '设置' });
  renderSwStatus(ctx);
}

/* ---------------- 备份 / 快照 / 重置 ---------------- */
async function exportBackup() {
  const data = await vfs.dump();
  /* 默认剥除所有 apiKey 字段（用户可在 AI 服务分区显式开启包含） */
  const includeKeys = settings.get('ai.backupIncludeKeys', false);
  const safe = sanitizeBackupData(data, { includeSecrets: includeKeys });
  const blob = new Blob([JSON.stringify(safe, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `novaos-backup-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  notify.push({
    title: '备份完成',
    body: includeKeys ? '备份已下载（包含 API Key，请妥善保管）' : '备份已下载（已默认剥除 API Key）',
    icon: 'download', source: '设置',
  });
}

/* 从系统自动快照恢复：用最近一份快照合并回磁盘 */
async function restoreLatestSnapshot() {
  const nodes = await latestSnapshotNodes();
  if (!nodes) {
    notify.push({ title: '没有可用快照', body: '系统尚未生成自动快照（启动 10 秒后或每 30 分钟生成一次）', icon: 'alert', source: '设置' });
    return;
  }
  const ok = await modal.confirm({
    title: '从最近快照恢复',
    message: `将把快照中的 ${nodes.length} 个节点合并回当前磁盘（较新的同名文件不受影响）。确定继续？`,
    okText: '恢复',
  });
  if (!ok) return;
  try {
    await vfs.importNodes(nodes);
    notify.push({ title: '快照已恢复', body: '即将重启…', icon: 'info', source: '设置' });
    setTimeout(() => power.restart(), 1200);
  } catch (e) {
    notify.push({ title: '恢复失败', body: String(e.message || e), icon: 'alert', source: '设置' });
  }
}

function importBackup(ctx) {
  const input = el('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
  input.addEventListener('change', async () => {
    const f = input.files && input.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data?.nodes)) throw new Error('备份格式不正确（缺少 nodes 数组）');
      await vfs.importNodes(data.nodes);
      notify.push({ title: '导入完成', body: '备份已恢复，即将重启…', icon: 'download', source: '设置' });
      setTimeout(() => power.restart(), 1200);
    } catch (e) {
      notify.push({ title: '导入失败', body: String(e.message || e), icon: 'alert', source: '设置' });
    }
    input.remove();
  });
  ctx.win.body.append(input);
  input.click();
}

async function resetSystem() {
  const ok = await modal.confirm({
    title: '重置 NovaOS',
    message: '将清空虚拟磁盘中的全部文件、用户与设置。此操作不可撤销！',
    okText: '确认重置',
    danger: true,
  });
  if (!ok) return;
  await vfs.wipe();
  location.reload();
}
