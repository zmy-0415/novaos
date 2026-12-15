const MODE_LABEL = { focus: '专注', short: '短休息', long: '长休息' };

export default {
  summary: '番茄钟：开始/暂停、重置、跳过、切换专注/短休息/长休息。',
  methods: {
    toggle_timer: {
      description: '开始或暂停当前阶段计时',
      handler: ({ click, text }) => { click('.pomo-start'); return `计时器：${text('.pomo-start')}；剩余 ${text('.pomo-time')}`; },
    },
    reset: {
      description: '重置当前阶段倒计时',
      handler: ({ clickText, text }) => { clickText('重置'); return `已重置，剩余 ${text('.pomo-time')}`; },
    },
    skip: {
      description: '跳过当前阶段（不计入今日完成数）',
      handler: ({ clickText, text }) => { clickText('跳过'); return `已跳过，当前 ${text('.pomo-tab.on')}，剩余 ${text('.pomo-time')}`; },
    },
    switch_mode: {
      description: '切换番茄钟阶段',
      params: { mode: 'focus | short | long' },
      handler: ({ args, $$, text }) => {
        const mode = String(args.mode || '').toLowerCase();
        const label = MODE_LABEL[mode] || String(args.mode || '');
        const btn = $$('.pomo-tab').find(b => (b.textContent || '').trim() === label);
        if (!btn) throw new Error(`未知阶段：${args.mode}。可用 focus / short / long`);
        btn.click();
        return `已切换到 ${text('.pomo-tab.on')}，剩余 ${text('.pomo-time')}。`;
      },
    },
    get_state: {
      description: '读取当前阶段、剩余时间、按钮与今日统计',
      handler: ({ text }) => `阶段：${text('.pomo-tab.on')}；剩余：${text('.pomo-time')}；按钮：${text('.pomo-start')}；${text('.pomo-stats')}`,
    },
  },
};
