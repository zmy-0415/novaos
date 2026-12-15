const TAB_INDEX = { overview: 0, nodes: 1, settings: 2, snapshots: 3 };

export default {
  summary: '存储检查器：切换分区（概览/节点/设置/快照）、刷新、搜索、立即快照。',
  methods: {
    switch_tab: {
      description: '切换存储检查器的分区',
      params: { tab: 'overview | nodes | settings | snapshots' },
      handler: async ({ args, $$, text, wait }) => {
        const i = TAB_INDEX[String(args.tab || '').toLowerCase()];
        const btns = $$('.st-tabs .seg-btn');
        if (i === undefined || !btns[i]) throw new Error('tab 仅支持 overview / nodes / settings / snapshots');
        btns[i].click(); await wait(40);
        return `当前分区：${text('.st-tabs .seg-btn.on')}`;
      },
    },
    refresh: {
      description: '重新读取 VFS 节点与快照列表',
      handler: async ({ click, text, wait }) => { click('.st-head .btn.sm'); await wait(120); return text('.st-path') || '已刷新'; },
    },
    set_search: {
      description: '在「节点」分区按路径/名称/id/MIME 过滤（先 switch_tab nodes）',
      params: { query: '过滤文本；留空清除' },
      handler: async ({ args, $, setValue, text, wait }) => {
        if (!$('.st-search')) throw new Error('当前不是「节点」分区：先 app_call switch_tab {"tab":"nodes"}');
        setValue('.st-search', args.query ?? ''); await wait(30);
        return text('.st-count') || '已更新过滤。';
      },
    },
    take_snapshot: {
      description: '立即创建一份系统快照（先切到 snapshots 分区）',
      handler: async ({ clickText, text, wait }) => { clickText('立即快照'); await wait(600); return `已请求快照。${String(text('.st-content') || '').slice(0, 400)}`; },
    },
    get_state: {
      description: '读取当前分区摘要与内容预览',
      handler: ({ text, body }) => `分区：${text('.st-tabs .seg-btn.on')}；${String(body.innerText || '').trim().slice(0, 1200)}`,
    },
  },
};
