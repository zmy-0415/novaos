const TAB_INDEX = { command: 0, tunnel: 1, sftp: 2 };

export default {
  summary: 'SSH 工作台：查看/选择主机、切换命令/端口转发/SFTP 分区、运行远程命令、读取输出。',
  methods: {
    list_hosts: {
      description: '列出已配置的 SSH 主机',
      handler: ({ $$ }) => $$('.ssh-hostsel option').map((o, i) => `${i + 1}. ${o.textContent.trim()}`).join('\n') || '（没有主机）',
    },
    select_host: {
      description: '通过下拉框选择当前 SSH 主机',
      params: { name: '主机名称（可写一部分）' },
      handler: async ({ args, $$, setValue, text, wait }) => {
        const q = String(args.name || '').trim().toLowerCase();
        const opt = $$('.ssh-hostsel option').find(o => (o.textContent || '').toLowerCase().includes(q));
        if (!q || !opt) throw new Error('找不到主机；先 list_hosts 查看。');
        setValue('.ssh-hostsel', opt.value); await wait(60);
        return text('.ssh-top') || `已选择 ${opt.textContent.trim()}`;
      },
    },
    switch_tab: {
      description: '切换 SSH 工作台功能分区',
      params: { tab: 'command | tunnel | sftp' },
      handler: async ({ args, $$, wait }) => {
        const i = TAB_INDEX[String(args.tab || '').toLowerCase()];
        const tabs = $$('.ssh-tab');
        if (i === undefined || !tabs[i]) throw new Error('tab 仅支持 command / tunnel / sftp');
        tabs[i].click(); await wait(30);
        return `当前分区：${tabs[i].textContent.trim()}`;
      },
    },
    run_command: {
      description: '在当前 SSH 主机的远程命令分区提交一条命令',
      params: { command: '远程 shell 命令，例如 uname -a' },
      handler: async ({ args, setValue, clickText, text, wait }) => {
        const cmd = String(args.command ?? '').trim(); if (!cmd) throw new Error('command 不能为空');
        setValue('.ssh-cmd-input', cmd);
        clickText('运行'); await wait(300);
        return `${text('.ssh-status')}\n输出尾部：\n${String(text('.ssh-console') || '').slice(-1200)}`;
      },
    },
    stop_command: { description: '停止正在运行的远程命令', handler: ({ clickText, text }) => { clickText('停止'); return text('.ssh-status') || '已请求停止。'; } },
    refresh_sftp: { description: '刷新当前 SFTP 目录', handler: async ({ clickText, text, wait }) => { clickText('刷新'); await wait(250); return text('.ssh-sftp-info') || '已刷新。'; } },
    get_state: {
      description: '读取主机选择、当前状态与命令控制台尾部',
      handler: ({ text, $ }) => `主机：${$('.ssh-hostsel')?.selectedOptions?.[0]?.textContent || '（未选）'}；${text('.ssh-status')}；控制台：${String(text('.ssh-console') || '').slice(-1200)}`,
    },
  },
};
