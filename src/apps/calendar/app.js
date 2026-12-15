import ai from './ai.js';
/* NovaOS 应用：日历 —— 月视图 + 事件管理（/system/calendar.json）+ 定时任务管理 */
import { el } from '../../system/sdk/dom.js';
import { vfs } from '../../system/sdk/fs.js';
import { icon } from '../../system/sdk/icons.js';
import { modal } from '../../system/sdk/modal.js';
import { scheduler } from '../../system/sdk/scheduler.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';






import { parseCron, nextRuns } from '../devkit/lib/g2_cron.js';

useStyle(import.meta.url);


const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const EVENTS_PATH = '/system/calendar.json';

export default {
  ai,
  id: 'calendar',
  title: '日历',
  width: 760, height: 560,

  setup(ctx) {
    const { win } = ctx;
    let view = new Date();
    let selected = new Date();
    let events = {};

    /* ---------- 数据 ---------- */
    const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    async function load() {
      try { events = JSON.parse(await vfs.read(EVENTS_PATH)) || {}; }
      catch { events = {}; }
    }
    async function save() {
      try {
        await vfs.ensureDir('/system');
        await vfs.write(EVENTS_PATH, JSON.stringify(events, null, 2));
      } catch (e) { console.warn('[calendar]', e); }
    }

    /* ---------- DOM ---------- */
    const titleEl = el('div', { class: 'cal-title' });
    const grid = el('div', { class: 'cal-grid' });
    const dayList = el('div', { class: 'cal-daylist' });
    const panelTitle = el('div', { class: 'cal-panel-title' });
    const btnAdd = el('button', { class: 'btn primary', text: '添加事项' });

    const btnPrev = el('button', { class: 'btn', html: icon('chev-l', 14), title: '上个月' });
    const btnNext = el('button', { class: 'btn', html: icon('chev-r', 14), title: '下个月' });
    const btnToday = el('button', { class: 'btn', text: '今天' });

    win.body.classList.add('app-calendar');
    const calMain = el('div', { class: 'cal-main' },
      el('div', { class: 'cal-left' },
        el('div', { class: 'cal-week' }, WEEKDAYS.map(w => el('div', { class: 'cal-weekday', text: w }))),
        grid,
      ),
      el('div', { class: 'cal-right' }, panelTitle, dayList, el('div', { class: 'cal-add' }, btnAdd)),
    );
    const cronPane = el('div', { class: 'cal-cron', hidden: true });
    win.body.append(el('div', { class: 'cal-head row' },
      btnPrev, btnToday, btnNext,
      el('span', { class: 'grow' }), titleEl, el('span', { class: 'grow' }),
      el('div', { class: 'seg cal-tabs' },
        el('button', { class: 'seg-btn on', text: '日历', onclick: () => switchTab('cal') }),
        el('button', { class: 'seg-btn', text: '定时任务', onclick: () => switchTab('cron') }),
      ),
    ), calMain, cronPane);

    /* ---------- 页签切换 ---------- */
    function switchTab(tab) {
      calMain.hidden = tab !== 'cal';
      cronPane.hidden = tab !== 'cron';
      const btns = win.body.querySelectorAll('.cal-tabs .seg-btn');
      if (btns[0]) btns[0].classList.toggle('on', tab === 'cal');
      if (btns[1]) btns[1].classList.toggle('on', tab === 'cron');
      if (tab === 'cron') renderCron();
    }

    /* ---------- 定时任务视图 ---------- */
    function renderCron() {
      cronPane.innerHTML = '';
      const rows = scheduler.list();
      cronPane.append(
        el('div', { class: 'row', style: { padding: '10px 12px 2px' } },
          el('span', { class: 'cal-panel-title', text: '定时任务' }),
          el('span', { class: 'grow' }),
          el('button', { class: 'btn primary', text: '新建任务', onclick: addCron }),
        ),
        el('div', { class: 'hint', style: { padding: '2px 12px 8px' }, text: `归属：${users.currentUser()?.name || '-'}（显示本人与全局任务；到点仅持锁标签页触发一次）` }),
        el('div', { class: 'cal-cron-list' },
          rows.length ? rows.map(t => el('div', { class: 'cal-cron-item' },
            el('div', { class: 'cal-cron-main' },
              el('span', { class: 'cal-cron-name', text: t.name }),
              el('span', { class: 'cal-cron-cron mono', text: t.cron }),
              el('span', { class: 'hint', text: `${t.owner === '(全局)' ? '全局' : t.owner} · ${t.type} · 下次 ${t.valid ? t.nextText : '—'}${t.valid ? '' : '（表达式无效）'}` }),
            ),
            el('div', { class: 'row', style: { gap: '6px' } },
              el('button', { class: 'btn', text: '立即执行', onclick: async () => { try { await scheduler.runNow(t.id); } catch (e) { modal.alert({ title: '执行失败', message: e.message }); } } }),
              el('button', { class: 'btn danger', text: '删除', onclick: async () => { try { await scheduler.remove(t.id); renderCron(); } catch (e) { modal.alert({ title: '删除失败', message: e.message }); } } }),
            ),
          )) : el('div', { class: 'hint', style: { padding: '14px' }, text: '暂无定时任务。点「新建任务」创建，例如每分钟提醒喝水。' }),
        ),
      );
    }

    async function addCron() {
      const name = await modal.prompt({ title: '新建定时任务（1/2）', label: '任务名称（留空自动生成）', required: false, value: '' });
      if (name === null) return;
      const expr = await modal.prompt({
        title: '新建定时任务（2/2）', label: 'cron 表达式（分 时 日 月 周）',
        value: '*/5 * * * *', okText: '下一步',
      });
      if (!expr?.trim()) return;
      const p = parseCron(expr.trim());
      if (!p.ok) { modal.alert({ title: '表达式无效', message: p.error }); return; }
      const runs = nextRuns(expr.trim(), new Date(), 3);
      const type = await modal.prompt({ title: '任务类型', label: 'notify=通知 / open=打开应用 / command=终端命令 / backup=立即快照', value: 'notify', okText: '继续' });
      if (!type || !['notify', 'open', 'command', 'backup'].includes(type.trim())) { modal.alert({ title: '类型无效', message: '请输入 notify / open / command / backup 之一。' }); return; }
      let payload = {};
      if (type.trim() === 'notify') {
        const title = await modal.prompt({ title: '通知内容', label: '通知标题', value: name || '定时提醒' });
        if (title === null) return;
        const body = await modal.prompt({ title: '通知内容', label: '通知正文（可留空）', required: false, value: '' });
        payload = { title: title || '定时提醒', body: body || '' };
      } else if (type.trim() === 'open') {
        const appId = await modal.prompt({ title: '打开应用', label: '应用 ID（如 terminal / explorer）' });
        if (!appId) return;
        const raw = await modal.prompt({ title: '启动参数', label: 'JSON 参数（可留空）', required: false, value: '' });
        payload = { appId: appId.trim(), args: raw ? safeJson(raw) : {} };
      } else if (type.trim() === 'command') {
        const cmd = await modal.prompt({ title: '终端命令', label: '要执行的命令', value: 'echo 定时提醒' });
        if (!cmd?.trim()) return;
        payload = { command: cmd.trim() };
      }
      try {
        const t = await scheduler.add({ name, cron: expr.trim(), type: type.trim(), payload, owner: users.currentUser()?.name ?? null });
        renderCron();
        notifyDone(t);
      } catch (e) {
        modal.alert({ title: '创建失败', message: e.message });
      }
    }

    function notifyDone(t) {
      modal.alert({ title: '定时任务已创建', message: `${t.name}\n表达式：${t.cron}\n下次触发：${t.nextText}`, okText: '好的' });
    }

    function safeJson(s) {
      try { return JSON.parse(s) || {}; } catch { return {}; }
    }

    btnPrev.addEventListener('click', () => { view = new Date(view.getFullYear(), view.getMonth() - 1, 1); render(); });
    btnNext.addEventListener('click', () => { view = new Date(view.getFullYear(), view.getMonth() + 1, 1); render(); });
    btnToday.addEventListener('click', () => { view = new Date(); selected = new Date(); render(); });
    function render() {
      titleEl.textContent = `${view.getFullYear()} 年 ${view.getMonth() + 1} 月`;
      const y = view.getFullYear(), m = view.getMonth();
      const first = new Date(y, m, 1);
      const startOffset = (first.getDay() + 6) % 7; // 周一开头
      const cells = [];
      for (let i = 0; i < 42; i++) {
        const d = new Date(y, m, 1 - startOffset + i);
        cells.push(d);
      }
      grid.innerHTML = '';
      const todayKey = key(new Date());
      const selKey = key(selected);
      for (const d of cells) {
        const k = key(d);
        const inMonth = d.getMonth() === m;
        const has = (events[k] || []).length;
        grid.append(el('button', {
          class: 'cal-cell' + (inMonth ? '' : ' out') + (k === todayKey ? ' today' : '') + (k === selKey ? ' sel' : ''),
          'data-k': k,
        },
          el('span', { class: 'cal-day', text: String(d.getDate()) }),
          has ? el('span', { class: 'cal-dot', title: `${has} 个事项` }) : null,
        ));
      }
      panelTitle.textContent = `${selected.getMonth() + 1} 月 ${selected.getDate()} 日`;
      renderEvents();
    }

    function renderEvents() {
      dayList.innerHTML = '';
      const k = key(selected);
      const list = events[k] || [];
      if (!list.length) {
        dayList.append(el('div', { class: 'cal-empty' },
          el('span', { class: 'cal-empty-ic', html: icon('clock', 36) }),
          el('div', { class: 'hint', text: '这一天暂无事项' })));
        return;
      }
      list.forEach(ev => {
        dayList.append(el('div', { class: 'cal-event' },
          el('span', { class: 'cal-event-dot' }),
          el('span', { class: 'cal-event-text', text: ev.title }),
          el('button', { class: 'cal-event-del', html: icon('x', 10), title: '删除' }),
        ));
        const del = dayList.lastChild.querySelector('.cal-event-del');
        del.addEventListener('click', () => {
          events[k] = (events[k] || []).filter(x => x.id !== ev.id);
          if (!events[k].length) delete events[k];
          save(); render();
        });
      });
    }

    grid.addEventListener('click', e => {
      const cell = e.target.closest('.cal-cell');
      if (!cell) return;
      const [yy, mm, dd] = cell.dataset.k.split('-').map(Number);
      selected = new Date(yy, mm - 1, dd);
      render();
    });
    grid.addEventListener('dblclick', e => {
      const cell = e.target.closest('.cal-cell');
      if (cell) addEvent(cell.dataset.k);
    });
    btnAdd.addEventListener('click', () => addEvent(key(selected)));
    async function addEvent(k) {
      const title = await modal.prompt({ title: '添加事项', label: `事项（${k}）`, value: '', okText: '添加' });
      if (!title?.trim()) return;
      (events[k] = events[k] || []).push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: title.trim() });
      await save();
      render();
    }

    win.body.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') { selected = addDays(selected, -1); view = new Date(selected); render(); }
      else if (e.key === 'ArrowRight') { selected = addDays(selected, 1); view = new Date(selected); render(); }
    });
    function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

    load().then(render);
    return { destroy() {} };
  },
};
