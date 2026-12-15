export default {
  summary: '日志检视器：打开路径、切换日志/Hex/表格、过滤、重载、跟随与读取摘要。',
  methods: {
    open_path: {
      description: '打开一个 VFS 路径的日志文件（支持 /mnt 挂载文件）',
      params: { path: '文件路径' },
      handler: async ({ args, setValue, press, text, wait }) => {
        const p = String(args.path ?? '').trim(); if (!p) throw new Error('path 不能为空');
        setValue('.lv-path', p); press('Enter', '.lv-path'); await wait(250);
        return `${text('.lv-summary') || '已请求打开'}；${text('.lv-stats') || ''}`;
      },
    },
    switch_tab: {
      description: '切换日志/Hex/表格视图',
      params: { tab: 'log | hex | table' },
      handler: async ({ args, $, wait, text }) => {
        const key = String(args.tab || '').toLowerCase();
        if (!['log', 'hex', 'table'].includes(key)) throw new Error('tab 仅支持 log / hex / table');
        const btn = $(`.lv-tab[data-tab="${key}"]`); if (!btn) throw new Error('找不到视图页签');
        btn.click(); await wait(40);
        return `已切换：${text('.lv-tab.on') || key}`;
      },
    },
    set_filter: {
      description: '在日志视图按关键字过滤（空格分隔多条件）',
      params: { query: '过滤文本；留空清除' },
      handler: async ({ args, setValue, text, wait }) => { setValue('.lv-q', args.query ?? ''); await wait(40); return text('.lv-stats') || '已更新过滤。'; },
    },
    reload: { description: '重新读取当前日志文件', handler: async ({ click, text, wait }) => { click('button[title="重新读取当前文件"]'); await wait(200); return text('.lv-summary') || '已重读。'; } },
    toggle_follow: { description: '切换跟随模式（类似 tail -f）', handler: ({ click, text }) => { click('.lv-follow'); return text('.lv-stats') || '已切换跟随模式。'; } },
    get_state: {
      description: '读取路径、摘要、统计与当前视图文字',
      handler: ({ $, text }) => `路径：${$('.lv-path')?.value || ''}；${text('.lv-summary')}；${text('.lv-stats') || ''}；${String(text('.lv-panes') || '').slice(0, 1200)}`,
    },
  },
};
