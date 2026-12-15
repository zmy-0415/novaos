export default {
  summary: 'Java 运行台：加载宿主项目、列出/选择运行配置、运行/停止、刷新环境与读取状态。',
  methods: {
    load_project: {
      description: '加载一个宿主项目路径并扫描运行配置',
      params: { path: '宿主项目路径，如 C:\\work\\demo' },
      handler: async ({ args, setValue, press, text, wait }) => {
        const p = String(args.path ?? '').trim(); if (!p) throw new Error('path 不能为空');
        setValue('.jr-path', p); press('Enter', '.jr-path'); await wait(500);
        return `${text('.jr-proj-name') || '项目'}；${text('.jr-status')}`;
      },
    },
    list_configs: {
      description: '列出当前项目可运行的配置',
      handler: ({ $$ }) => $$('.jr-cfg').map((x, i) => `${i + 1}. ${x.textContent.replace(/\s+/g, ' ').trim()}${x.classList.contains('active') ? '（已选）' : ''}`).join('\n') || '（没有运行配置）',
    },
    select_config: {
      description: '选择运行配置',
      params: { index: '配置序号（从 0 开始），或用 name 关键字' },
      handler: async ({ args, $$, text, wait }) => {
        const cfgs = $$('.jr-cfg');
        let cfg = args.index !== undefined ? cfgs[Number(args.index)] : null;
        if (!cfg && args.name) cfg = cfgs.find(x => (x.textContent || '').includes(String(args.name)));
        if (!cfg) throw new Error('找不到运行配置；先 list_configs 查看。');
        cfg.click(); await wait(40);
        return `已选择：${text('.jr-sel-name')}`;
      },
    },
    run: {
      description: '运行当前选中的配置',
      handler: async ({ click, text, $, wait }) => { click('.jr-main .jr-primary'); await wait(450); return `${text('.jr-status')}\n${String($('.jr-console')?.innerText || '').slice(-900)}`; },
    },
    stop: { description: '停止当前运行任务', handler: ({ click, text }) => { click('.jr-main .jr-danger'); return text('.jr-status') || '已请求停止。'; } },
    refresh_env: { description: '重新扫描工具链与环境', handler: async ({ clickText, text, wait }) => { clickText('刷新环境'); await wait(500); return text('.jr-status') || '已刷新环境。'; } },
    get_state: {
      description: '读取项目、选中配置、状态与输出尾部',
      handler: ({ text, $ }) => `项目：${text('.jr-proj-name')}；${text('.jr-proj-path')}；配置：${text('.jr-sel-name')}；${text('.jr-status')}；${String($('.jr-console')?.innerText || '').slice(-900)}`,
    },
  },
};
