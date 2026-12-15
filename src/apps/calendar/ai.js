export default {
  summary: '日历：上/下月、回到今天、切换日历/定时任务、选择日期、读取事项。',
  methods: {
    prev_month: { description: '显示上个月', handler: ({ click, text }) => { click('button[title="上个月"]'); return text('.cal-title'); } },
    next_month: { description: '显示下个月', handler: ({ click, text }) => { click('button[title="下个月"]'); return text('.cal-title'); } },
    today: { description: '回到今天', handler: ({ clickText, text }) => { clickText('今天'); return text('.cal-title'); } },
    switch_tab: {
      description: '切换日历页签',
      params: { tab: 'cal | cron' },
      handler: async ({ args, $$, text, wait }) => {
        const btns = $$('.cal-head .seg-btn');
        const i = String(args.tab || '').toLowerCase() === 'cron' ? 1 : 0;
        if (!btns[i]) throw new Error('tab 仅支持 cal / cron');
        btns[i].click(); await wait(30);
        return `当前页签：${btns[i].textContent.trim()}`;
      },
    },
    select_date: {
      description: '在当前显示的日历网格中选择日期',
      params: { date: 'YYYY-MM-DD；不在当前日历网格的日期需要先上/下月' },
      handler: async ({ args, $, click, text, wait }) => {
        const key = String(args.date || '').trim();
        const cell = key ? $(`.cal-cell[data-k="${key}"]`) : null;
        if (!cell) throw new Error(`当前月份网格里没有日期 ${key || '(空)'}，请先 prev_month / next_month 或 today。`);
        click(cell); await wait(30);
        return `已选择 ${text('.cal-panel-title')}；事项：${text('.cal-daylist') || '（无）'}`;
      },
    },
    list_events: {
      description: '列出当前选中日期的事项',
      handler: ({ text, $$ }) => `${text('.cal-panel-title')}：${$$('.cal-event-text').map(x => x.textContent.trim()).join('；') || '（无事项）'}`,
    },
    get_state: {
      description: '读取当前月份、选中日期、事项和页签',
      handler: ({ text, $$, $ }) => `标题：${text('.cal-title')}；页签：${text('.cal-head .seg-btn.on')}；选中：${text('.cal-panel-title')}；事项：${$$('.cal-event-text').map(x => x.textContent.trim()).join('；') || '无'}；${$('.cal-cron') && !$('.cal-cron').hidden ? '定时任务视图已打开' : ''}`,
    },
  },
};
