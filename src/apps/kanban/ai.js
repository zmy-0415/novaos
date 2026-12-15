export default {
  summary: '任务看板：按列添加卡片、设置过滤、保存、读取看板。',
  methods: {
    add_card: {
      description: '在指定列底部快速添加一张卡片',
      params: { column: '列的标题（或 0 起的列序号）', title: '卡片标题' },
      handler: async ({ args, $$, text, press, wait }) => {
        const title = String(args.title || '').trim();
        if (!title) throw new Error('title 不能为空');
        const cols = $$('.kb-col');
        const ref = args.column ?? 0;
        const col = /^\d+$/.test(String(ref)) ? cols[Number(ref)] : cols.find(c => (c.querySelector('.kb-col-title')?.textContent || '').trim().includes(String(ref)));
        if (!col) throw new Error(`找不到列：${args.column}；现有列 ${cols.map(c => c.querySelector('.kb-col-title')?.textContent || '').join('、')}`);
        const quick = col.querySelector('.kb-quick');
        quick.value = title;
        press('Enter', quick); await wait(20);
        return `已在「${col.querySelector('.kb-col-title')?.textContent || ''}」添加卡片：${title}`;
      },
    },
    set_filter: {
      description: '按文本和标签过滤卡片；留空可清除',
      params: { query: '文本关键字（可选）', tag: '标签名（可选）' },
      handler: async ({ args, $, setValue, wait, text }) => {
        if (args.query !== undefined) setValue('.kb-q', args.query ?? '');
        if (args.tag !== undefined) setValue('.kb-tag-sel', args.tag ?? '');
        await wait(30);
        return `${text('.kb-stats') || '已应用过滤'}` + (args.query ? `；过滤：${args.query}` : '');
      },
    },
    save: { description: '保存当前看板', handler: async ({ click, text, wait }) => { click('.kb-head .btn.primary'); await wait(100); return `已保存：${text('.kb-file') || '(未保存)'}`; } },
    get_board: {
      description: '读取看板名称与所有列的卡片标题',
      handler: ({ text, $$ }) => `看板：${text('.kb-name')}（${text('.kb-stats')}）\n` + $$('.kb-col').map(col => `${(col.querySelector('.kb-col-title')?.textContent || '').trim()}: ${[...col.querySelectorAll('.kb-card-t')].map(x => x.textContent.trim()).join(' | ') || '(空)'}`).join('\n'),
    },
    get_state: {
      description: '读取看板文件、统计、过滤器与卡片摘要',
      handler: ({ text, $, $$ }) => `名称：${text('.kb-name')}；文件：${text('.kb-file')}；${text('.kb-stats')}；过滤：${$('.kb-q')?.value || '无'} / ${$('.kb-tag-sel')?.value || '全部标签'}；列数：${$$('.kb-col').length}`,
    },
  },
};
