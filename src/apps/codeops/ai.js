const TABS = ['replace', 'todo', 'stats'];
const TAB_LABEL = { replace: '查找替换', todo: 'TODO 扫描', stats: '代码统计' };

export default {
  summary: '批量查找替换：切换页签、设置扫描范围、填写搜索词并扫描、读取结果。',
  methods: {
    switch_tab: {
      description: '切换 codeops 页签',
      params: { tab: 'replace | todo | stats' },
      handler: async ({ args, $$, wait }) => {
        const i = TABS.indexOf(String(args.tab || '').toLowerCase());
        const btns = $$('.co-tab');
        if (i < 0 || !btns[i]) throw new Error('tab 仅支持 replace / todo / stats');
        btns[i].click(); await wait(30);
        return `当前页签：${btns[i].textContent.trim()}`;
      },
    },
    set_scope: {
      description: '设置扫描根目录、包含/排除通配符',
      params: { root: 'VFS 或 /mnt 根目录', includes: '包含模式，如 *.js,*.vue', excludes: '排除模式，如 node_modules/**,dist/**' },
      handler: ({ args, $$, setValue }) => {
        const inputs = $$('.co-scope input.co-grow');
        if (args.root !== undefined) setValue(inputs[0], args.root);
        if (args.includes !== undefined) setValue(inputs[1], args.includes);
        if (args.excludes !== undefined) setValue(inputs[2], args.excludes);
        return `扫描范围：${inputs[0]?.value || ''}`;
      },
    },
    scan_replace: {
      description: '在「查找替换」页填写搜索/替换词并开始试运行扫描',
      params: { query: '搜索内容（字面量或正则）', replacement: '替换为（可选）', regex: '是否按正则（可选）', caseSensitive: '是否区分大小写（可选）', wholeWord: '是否全词匹配（可选）', multiline: '是否多行（可选）' },
      handler: async ({ args, $$, setValue, text, wait }) => {
        const tabs = $$('.co-tab'); if (tabs[0]) tabs[0].click();
        const pane = $$('.co-pane.on')[0] || $$('.co-pane')[0];
        if (!pane) throw new Error('找不到查找替换面板');
        const fields = [...pane.querySelectorAll('.co-srow input.co-grow')];
        if (args.query !== undefined) setValue(fields[0], args.query);
        if (args.replacement !== undefined) setValue(fields[1], args.replacement);
        const checks = [...pane.querySelectorAll('.co-opts input[type="checkbox"]')];
        const opt = (i, v) => { if (v !== undefined && checks[i]) { checks[i].checked = !!v; } };
        opt(0, args.caseSensitive); opt(1, args.wholeWord); opt(2, args.regex); opt(3, args.multiline);
        const scan = pane.querySelector('.btn.primary'); if (!scan) throw new Error('找不到扫描按钮');
        scan.click(); await wait(250);
        return `已开始扫描：${text('.co-scope') ? '' : ''}${text('.co-status') || '结果稍后显示，用 get_state 查看。'}`;
      },
    },
    scan_todos: {
      description: '在 TODO 扫描页设置关键字并扫描',
      params: { tags: '逗号分隔的关键字，如 TODO,FIXME,HACK' },
      handler: async ({ args, $$, setValue, click, text, wait }) => {
        const tabs = $$('.co-tab'); if (tabs[1]) tabs[1].click();
        if (args.tags !== undefined) setValue('.co-pane.on .co-tags', args.tags);
        const scan = $$('.co-pane.on .btn.primary')[0]; if (scan) scan.click(); else click('.co-pane.on .btn.primary');
        await wait(200);
        return text('.co-status') || '已开始 TODO 扫描。';
      },
    },
    scan_stats: {
      description: '在代码统计页运行统计扫描',
      handler: async ({ $$, click, text, wait }) => {
        const tabs = $$('.co-tab'); if (tabs[2]) tabs[2].click();
        click('.co-pane.on .btn.primary'); await wait(200);
        return text('.co-status') || '已开始代码统计。';
      },
    },
    get_state: {
      description: '读取当前页签、扫描状态与结果摘要',
      handler: ({ $$, text }) => `页签：${$$('.co-tab').find(x => x.classList.contains('on'))?.textContent?.trim() || ''}；${text('.co-status') || '就绪'}；范围：${$$('.co-scope input.co-grow')[0]?.value || ''}；结果：${String(text('.co-pane.on .co-list') || '').slice(0, 1400)}`,
    },
  },
};
