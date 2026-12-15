export default {
  summary: '任务管理器：列出进程、刷新、结束指定 PID/应用的任务。',
  methods: {
    list_processes: {
      description: '列出当前运行进程的表格摘要',
      handler: ({ $$ }) => {
        const rows = $$('.tm-table tbody tr').map(tr => tr.textContent.replace(/\s+/g, ' ').trim());
        return rows.length ? rows.slice(0, 50).join('\n') : '当前没有运行中的应用。';
      },
    },
    refresh: {
      description: '刷新进程列表',
      handler: ({ clickText, $$ }) => { clickText('刷新'); return `已刷新，${$$('.tm-table tbody tr').length} 个进程。`; },
    },
    end_task: {
      description: '点击指定进程的「结束」按钮（会弹出系统确认框，需用户确认）',
      params: { pid: '进程 PID（数字）或 app 名称关键字，传其中一个' },
      handler: ({ args, $$ }) => {
        const needle = String(args.pid ?? args.app ?? '').trim().toLowerCase();
        if (!needle) throw new Error('需要 pid 或 app');
        const row = $$('.tm-table tbody tr').find(tr => tr.textContent.toLowerCase().includes(needle));
        if (!row) throw new Error(`没有找到进程：${needle}`);
        const btn = row.querySelector('.tm-kill');
        if (!btn) throw new Error('这一行没有结束按钮');
        btn.click();
        return `已请求结束进程（请确认弹窗）：${row.textContent.replace(/\s+/g, ' ').trim().slice(0, 100)}`;
      },
    },
    get_state: {
      description: '读取进程总数、统计与表格前几行',
      handler: ({ text, $$ }) => `${text('.tm-stats')}\n${$$('.tm-table tbody tr').slice(0, 15).map(tr => tr.textContent.replace(/\s+/g, ' ').trim()).join('\n')}`,
    },
  },
};
