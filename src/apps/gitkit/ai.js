const TABS = ['变更', '差异', '日志', '分支', '任务'];

export default {
  summary: 'Git 工作台：设置仓库、刷新、切换页签与读取状态（需要宿主桥接）。',
  methods: {
    set_repo: {
      description: '设置仓库路径并加载状态',
      params: { path: '仓库的宿主路径，例如 D:\\projects\\repo 或 /mnt/repo' },
      handler: async ({ args, setValue, press, text, wait }) => {
        const p = String(args.path ?? '').trim(); if (!p) throw new Error('path 不能为空');
        setValue('.gk-repo', p); press('Enter', '.gk-repo'); await wait(600);
        return `${text('.gk-pill')}；${text('.gk-bar')}`;
      },
    },
    refresh: { description: '重新读取状态、日志与分支', handler: async ({ click, text, wait }) => { click('.gk-bar .btn'); await wait(450); return text('.gk-pill') || '已刷新。'; } },
    switch_tab: {
      description: '切换 Git 工作台页签',
      params: { tab: '变更 | 差异 | 日志 | 分支 | 任务（或传 0 起的序号）' },
      handler: async ({ args, $$, wait }) => {
        const tabs = $$('.gk-tab'); const ref = args.tab ?? '变更';
        let btn = /^\d+$/.test(String(ref)) ? tabs[Number(ref)] : tabs.find(x => (x.textContent || '').trim() === String(ref));
        if (!btn) btn = tabs.find(x => (x.textContent || '').includes(String(ref)));
        if (!btn) throw new Error(`未知页签：${args.tab}；可用 ${TABS.join(' / ')}`);
        btn.click(); await wait(80);
        return `当前页签：${btn.textContent.trim()}`;
      },
    },
    get_state: {
      description: '读取仓库输入、当前页签、桥接状态与当前页内容摘要',
      handler: ({ $, text, $$ }) => `仓库：${$('.gk-repo')?.value || '(未设置)'}；${text('.gk-pill')}；页签：${$$('.gk-tab').map(x => x.textContent.trim()).join(' / ')}；内容：${String(text('.gk-panes') || '').slice(0, 1400)}`,
    },
  },
};
