export default {
  summary: '事件监视器：暂停/继续捕获、清空事件、按频道过滤。',
  methods: {
    toggle_pause: {
      description: '暂停或继续捕获事件',
      handler: ({ click, text }) => { click('.im-head .btn.sm'); return text('.im-stat') || '已切换暂停状态'; },
    },
    clear: {
      description: '清空已捕获的事件',
      handler: ({ clickText, text }) => { clickText('清空'); return text('.im-stat') || '已清空'; },
    },
    set_filter: {
      description: '按频道过滤事件列表',
      params: { query: '频道关键字，如 sys/window；留空清除过滤' },
      handler: ({ args, setValue, text }) => { setValue('.im-filter', args.query ?? ''); return `过滤：${text('.im-stat')}`; },
    },
    get_state: {
      description: '读取捕获状态、统计和事件摘要',
      handler: ({ text, $$ }) => `${text('.im-stat')}\n事件：${$$('.im-row').slice(0, 12).map(x => x.textContent.trim().slice(0, 120)).join(' | ') || text('.im-stream')?.slice(0, 500) || '（暂无）'}`,
    },
  },
};
