/* 设置 · 应用管理 —— 用户应用列表、权限徽章、重新授权、卸载、安装 .napkg
 *
 * 页面契约：export default { id, title, render(ctx) }
 * ctx 由 app.js 提供：{ win, args, pane, ipc, rerender(), track(off) }
 */
import { registry } from '../../../system/sdk/apps.js';
import { el } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';
import { appIcon } from '../../../system/sdk/icons.js';
import { modal } from '../../../system/sdk/modal.js';
import { notify } from '../../../system/sdk/notify.js';
import { perms, PERMISSIONS } from '../../../system/sdk/perms.js';
import { section, row, pageEl } from './ui.js';

export default {
  id: 'apps',
  title: '应用管理',

  render(ctx) {
    const page = pageEl();
    page.append(section('应用管理', '用户应用在此管理：可安装 .napkg 应用包、把 .js 应用文件放进 /apps 目录，或拖入窗口自动安装。'));
    const installRow = el('div', { class: 'row', style: { gap: '8px', margin: '0 0 10px' } },
      el('button', { class: 'btn primary', text: '安装应用包…', onclick: () => pickPkgFile(ctx) }),
      el('span', { class: 'hint', text: '选择本机的 .napkg 文件（打包规范见 docs/应用打包与分发.md）' }),
    );
    page.append(installRow);
    const userApps = registry.list().filter(a => a._user);
    if (!userApps.length) {
      ctx.pane.append(page,
        el('div', { class: 'hint', style: { padding: '8px 2px' }, text: '尚未安装任何用户应用。' }),
      );
      return;
    }
    for (const app of userApps) {
      const declared = Array.isArray(app.permissions) ? app.permissions : [];
      const granted = [...perms.grantedOf(app.id)];
      const pending = declared.filter(p => !granted.includes(p));
      const permBadges = el('div', { class: 'set-perms' },
        ...declared.map(p => el('span', {
          class: 'perm-badge' + (granted.includes(p) ? '' : ' off'),
          title: PERMISSIONS[p]?.desc || p,
          text: PERMISSIONS[p]?.label || p,
        })),
        ...declared.length ? [] : [el('span', { class: 'perm-badge off', text: '未申请权限（最小权限）' })],
      );
      const card = el('div', { class: 'set-row col set-app-card' },
        el('div', { class: 'set-row', style: { margin: 0 } },
          el('span', { class: 'set-app-ic', html: appIcon(app.id, 22) }),
          el('div', {},
            el('div', { text: app.title || app.id }),
            el('div', { class: 'hint', text: `${app.id}${app.version ? ' v' + app.version : ''} · ${app._pkg ? app._pkg + '/' : app._srcFile || ''}` }),
          ),
          el('span', { class: 'grow' }),
          pending.length ? el('span', { class: 'perm-badge warn', text: '待确认' }) : null,
        ),
        el('div', { class: 'hint', text: '已授权：' + (granted.length ? granted.map(p => PERMISSIONS[p]?.label || p).join('、') : '仅主目录') }),
        permBadges,
        el('div', { class: 'row', style: { gap: '8px' } },
          el('button', { class: 'btn', text: '打开', onclick: () => registry.launch(app.id) }),
          el('button', { class: 'btn', text: '重新授权…', onclick: async () => { perms.reset(app.id); await registry.launch(app.id); ctx.rerender(); } }),
          el('button', { class: 'btn danger', text: '卸载', onclick: () => uninstallApp(ctx, app) }),
        ),
      );
      page.append(card);
    }
    ctx.pane.append(page);
  },
};

/** 卸载用户应用：应用包删整个目录，单文件应用只删该文件（桌面数据保留） */
async function uninstallApp(ctx, app) {
  const target = app._pkg || app._srcFile;   // 应用包 → 整个目录；单文件 → 该文件
  const ok = await modal.confirm({
    title: '卸载用户应用',
    message: `将删除 ${app._pkg ? `应用包目录 ${app._pkg}/` : (app._srcFile || app.id)}，其桌面数据保留。确定卸载？`,
    okText: '卸载',
    danger: true,
  });
  if (!ok || !target) return;
  try {
    await vfs.rm(target, { toTrash: false });
    notify.push({ title: '已卸载', body: app.title || app.id, icon: 'trash', source: '设置' });
    ctx.rerender();
  } catch (e) {
    modal.alert({ title: '卸载失败', message: String(e?.message || e) });
  }
}

/** 选择并安装本机 .napkg 应用包 */
function pickPkgFile(ctx) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.napkg,application/x-nova-app-package,application/zip';
  input.onchange = async () => {
    const f = input.files && input.files[0];
    if (!f) return;
    const { installFromFile } = await import('../../../system/sdk/index.js');
    const r = await installFromFile(f);
    if (r) ctx.rerender();
  };
  if (typeof input.click === 'function') input.click();   // smoke 的假 DOM 可能没有 click
}
