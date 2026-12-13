/* 开发者工具箱：应用调试面板 —— 注册表 / 权限 / 进程 / 加载错误一屏看全
 * 开发内循环：改代码 → 这里「重新扫描」→ 看错误 → 「启动」验证。
 */
import { el, row, btn, hint } from '../ui.js';
import { registry } from '../../../system/sdk/apps.js';
import { ipc } from '../../../system/sdk/bus.js';
import { perms } from '../../../system/sdk/perms.js';
import { processMgr } from '../../../system/sdk/process.js';

const p2 = (x) => String(x).padStart(2, '0');
const fmtTime = (t) => { const d = new Date(t); return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };

export default {
  id: 'appdebug',
  name: '应用调试',
  setup(box) {
    const stat = hint('');
    const tableBox = el('div', { class: 'dev-scroll' });
    const errBox = el('div', { class: 'dev-scroll', style: { maxHeight: '160px' } });

    const procsOf = (id) => processMgr.list().filter(p => p.appId === id);

    async function render() {
      const apps = registry.list().sort((a, b) => (a._user ? 0 : 1) - (b._user ? 0 : 1) || a.id.localeCompare(b.id));
      const users = apps.filter(a => a._user);
      stat.textContent = `共 ${apps.length} 个应用（用户应用 ${users.length} 个）· 加载错误 ${registry.errors.length} 条`;
      stat.className = registry.errors.length ? 'hint err' : 'hint ok';

      const tb = el('table', { class: 'dev-table' },
        el('tr', {},
          el('th', { text: 'id' }), el('th', { text: '名称' }), el('th', { text: '来源' }),
          el('th', { text: '版本' }), el('th', { text: '权限（声明 → 已授权）' }),
          el('th', { text: '进程' }), el('th', { text: '操作' }),
        ),
        ...apps.map(a => {
          const declared = perms.declaredOf(a);
          const granted = [...perms.grantedOf(a.id)];
          const running = procsOf(a.id);
          const ops = el('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap' } },
            btn('启动', false, () => registry.launch(a.id).then(render)),
            ...(running.length ? [btn('结束', false, () => { processMgr.killByApp(a.id); render(); })] : []),
            ...(a._user && a._srcFile ? [btn('源码', false, () => import('../../../system/sdk/index.js').then(m => m.openPath(a._srcFile)))] : []),
            ...(a._user ? [btn('重新授权', false, async () => { perms.reset(a.id); await registry.launch(a.id); render(); })] : []),
          );
          return el('tr', {},
            el('td', { class: 'mono', text: a.id }),
            el('td', { text: a.title || '' }),
            el('td', { text: a._user ? (a._pkg ? '用户包' : '用户单文件') : '内置' }),
            el('td', { class: 'mono', text: a.version || '—' }),
            el('td', { class: 'mono', text: declared.length ? `${declared.join(', ')} → ${granted.join(', ') || '（未授权）'}` : '—' }),
            el('td', { text: running.length ? `${running.length} 个（${running.map(p => p.state).join('/')}）` : '—' }),
            el('td', {}, ops),
          );
        }),
      );
      tableBox.textContent = '';
      tableBox.append(tb);

      errBox.textContent = '';
      if (!registry.errors.length) errBox.append(el('div', { class: 'hint', text: '暂无加载错误。' }));
      for (const e of registry.errors) {
        errBox.append(el('div', { class: 'hint err', text: `${fmtTime(e.at)}  ${e.src}\n${e.message}` }));
      }
    }

    box.append(
      row(
        btn('重新扫描 /apps', true, async () => { await registry.rescan(); render(); }),
        btn('打开 /apps 目录', false, () => import('../../../system/sdk/index.js').then(m => m.openPath('/apps'))),
        btn('清空错误', false, () => { registry.clearErrors(); render(); }),
        btn('刷新', false, render),
      ),
      stat,
      tableBox,
      el('div', { class: 'hint', text: '加载错误（新→旧）' }),
      errBox,
    );
    render();
    /* /apps 下文件变化会自动重扫，这里跟着刷新一下表格 */
    return ipc.on('sys/vfs-change', ({ path }) => { if (typeof path === 'string' && path.startsWith('/apps/')) render(); });
  },
};
