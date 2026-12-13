/* 设置 · 用户 —— 当前账户、重命名（主目录迁移）、密码、新建账户、注销
 *
 * 页面契约：export default { id, title, render(ctx) }
 * ctx 由 app.js 提供：{ win, args, pane, ipc, rerender(), track(off) }
 */
import { el } from '../../../system/sdk/dom.js';
import { avatarSvg } from '../../../system/sdk/icons.js';
import { modal } from '../../../system/sdk/modal.js';
import { notify } from '../../../system/sdk/notify.js';
import { settings } from '../../../system/sdk/settings.js';
import { users } from '../../../system/sdk/users.js';
import { power } from '../../../system/sdk/power.js';
import { section, row, pageEl } from './ui.js';

export default {
  id: 'users',
  title: '用户',

  render(ctx) {
    const me = users.currentUser();
    const weak = users.authWeakness();
    ctx.pane.append(pageEl(
      section('当前用户'),
      row(
        el('div', { class: 'set-avatar', html: avatarSvg(me?.name || 'U', me?.avatarHue ?? 205, 44) }),
        el('div', {},
          el('div', { class: 'set-user-name', text: me?.name || '-' }),
          el('div', { class: 'hint', text: `主目录：${me ? users.homeOf() : '-'}` }),
        ),
        el('span', { class: 'grow' }),
        el('button', { class: 'btn', text: '重命名', onclick: () => renameMe(ctx) }),
        el('button', { class: 'btn', text: '修改密码', onclick: () => changePass() }),
      ),
      weak ? row(el('div', { class: 'hint', style: { color: 'var(--warn)' }, text: `⚠ 登录凭据强度受限：${weak}。请改用 https 或 http://127.0.0.1 访问。` })) : null,
      section('账户操作'),
      row(el('span', { text: '创建新账户' }),
        el('button', { class: 'btn', text: '新建用户…', onclick: () => addUser() })),
      row(el('span', { text: '切换账户' }),
        el('button', { class: 'btn', text: '注销', onclick: () => power.logout() })),
    ));
  },
};

async function renameMe(ctx) {
  const me = users.currentUser();
  if (!me) return;
  const name = await modal.prompt({ title: '重命名用户', label: '新用户名', value: me.name, okText: '确定' });
  if (!name || !name.trim() || name.trim() === me.name) return;
  const oldHome = users.homeOf();
  try {
    await users.rename(me.id, name);   // 同步迁移 VFS 主目录并持久化 users.json
  } catch (e) {
    modal.alert({ title: '重命名失败', message: e.message });
    return;
  }
  /* 桌面图标自定义位置按旧主目录路径记录，一并迁移 */
  const custom = settings.get('deskIcons', {});
  const moved = {};
  for (const [k, v] of Object.entries(custom)) moved[k.startsWith(oldHome + '/') ? k.replace(oldHome, users.homeOf()) : k] = v;
  settings.set('deskIcons', moved);
  notify.push({ title: '用户已重命名', body: `主目录已迁移至 ${users.homeOf()}`, icon: 'monitor', source: '设置' });
  ctx.rerender();
}

async function changePass() {
  const me = users.currentUser();
  if (!me) return;
  const cur = await modal.prompt({ title: '修改密码', label: '当前密码（未设置可留空）', value: '', password: true, required: false });
  if (cur === null) return;
  if (!(await users.verify(me.name, cur))) {
    modal.alert({ title: '修改失败', message: '当前密码不正确' });
    return;
  }
  const next = await modal.prompt({ title: '修改密码', label: '新密码（留空则取消密码）', value: '', password: true, required: false });
  if (next === null) return;
  await users.setPassword(me.id, next);
  notify.push({ title: '密码已更新', body: '下次登录生效', icon: 'monitor', source: '设置' });
}

async function addUser() {
  const name = await modal.prompt({ title: '新建用户', label: '用户名', value: '' });
  if (!name || !name.trim()) return;
  const pass = await modal.prompt({ title: '新建用户', label: '密码（可留空）', value: '', password: true, required: false });
  if (pass === null) return;
  try {
    await users.create(name.trim(), pass || '');
    notify.push({ title: '用户已创建', body: name.trim(), icon: 'monitor', source: '设置' });
  } catch (e) {
    modal.alert({ title: '创建失败', message: e.message });
  }
}
