export default {
  summary: '开发者工具箱：查看工具列表、搜索、打开指定工具（JSON/哈希/编码/二维码等）。',
  methods: {
    list_tools: {
      description: '列出全部可用开发工具（id 与名称）',
      handler: ({ $$ }) => $$('.dev-chip').map(x => `${x.dataset.tool} — ${x.textContent.trim()}`).join('\n') || '（工具箱为空）',
    },
    open_tool: {
      description: '打开指定开发工具',
      params: { tool: '工具 id（先用 list_tools 查看）' },
      handler: async ({ args, $$, text, wait }) => {
        const id = String(args.tool || '').trim();
        const chip = $$('.dev-chip').find(x => x.dataset.tool === id);
        if (!chip) throw new Error(`没有工具 ${id}；先 list_tools 查看可用 id。`);
        chip.click(); await wait(50);
        return `已打开工具：${text('.dev-chip.on')}`;
      },
    },
    search_tools: {
      description: '按名称筛选工具箱工具', params: { query: '搜索词；留空显示全部' },
      handler: async ({ args, setValue, $$, wait }) => { setValue('.dev-psearch', args.query ?? ''); await wait(20); return `匹配 ${$$('.dev-chip').length} 个工具。`; },
    },
    get_state: {
      description: '读取当前工具与工具箱正文摘要',
      handler: ({ text, $ }) => `当前工具：${text('.dev-chip.on') || '未选择'}\n${String($('.dev-tool')?.innerText || '').trim().slice(0, 1600)}`,
    },
  },
};
