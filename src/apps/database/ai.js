export default {
  summary: '数据库工作台：查看/选择连接、填写 SQL、运行查询、列出表与读取结果。',
  methods: {
    list_connections: {
      description: '列出数据库连接',
      handler: ({ $$ }) => $$('.db-conn').map((x, i) => `${i + 1}. ${x.textContent.replace(/\s+/g, ' ').trim()}${x.classList.contains('active') ? '（当前）' : ''}`).join('\n') || '（还没有保存的连接）',
    },
    select_connection: {
      description: '选择指定数据库连接',
      params: { name: '连接名称（可写一部分）' },
      handler: async ({ args, $$, text, wait }) => {
        const q = String(args.name || '').trim().toLowerCase();
        const btn = $$('.db-conn').find(x => (x.textContent || '').toLowerCase().includes(q));
        if (!q || !btn) throw new Error('找不到连接；先用 list_connections 查看。');
        btn.click(); await wait(50);
        return `当前连接：${text('.db-conn-name')}`;
      },
    },
    connect: { description: '连接当前选中的数据库', handler: async ({ click, text, wait }) => { click('.db-head .db-btn'); await wait(400); return `${text('.db-state-badge')}；${text('.db-status')}`; } },
    set_sql: { description: '写入 SQL 编辑框（不执行）', params: { sql: '要执行的 SQL 文本' }, handler: ({ args, setValue }) => { setValue('.db-sql', args.sql ?? ''); return 'SQL 已写入编辑框。'; } },
    run_query: {
      description: '运行 SQL 并读取执行状态/结果摘要（需要先有连接）',
      params: { sql: '可选；提供时先覆盖 SQL 编辑框，再点击运行' },
      handler: async ({ args, $, setValue, click, text, wait }) => {
        if (args.sql !== undefined) setValue('.db-sql', args.sql);
        click('.db-exec-bar .db-primary'); await wait(500);
        return `${text('.db-result-info')}；${text('.db-status')}；结果预览：${String($('.db-result')?.innerText || '').slice(0, 900)}`;
      },
    },
    list_tables: { description: '点击「列出表」并读取结果', handler: async ({ clickText, text, wait }) => { clickText('列出表'); await wait(400); return `${text('.db-result-info')}；${text('.db-status')}`; } },
    clear_sql: { description: '清空 SQL 编辑框', handler: ({ clickText }) => { clickText('清空 SQL'); return 'SQL 已清空。'; } },
    get_state: {
      description: '读取连接名、连接状态、SQL、结果信息和结果摘要',
      handler: ({ text, $ }) => `连接：${text('.db-conn-name')}；状态：${text('.db-state-badge')}；${text('.db-status')}；${text('.db-result-info')}；SQL：${$('.db-sql')?.value || '(空)'}；结果：${String($('.db-result')?.innerText || '').slice(0, 900)}`,
    },
  },
};
