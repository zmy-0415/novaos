export default {
  summary: '终端：提交命令、读取输出尾部、读取历史、清屏。命令在 NovaOS 终端自己的命令解释器/宿主中执行。',
  methods: {
    run: {
      description: '在终端输入并提交一条命令（异步；稍后用 get_output 读结果）',
      params: { command: '要执行的命令，如 help、ls、pwd、git status' },
      handler: async ({ args, setValue, press, text, wait }) => {
        const command = String(args.command ?? '').trim();
        if (!command) throw new Error('command 不能为空');
        setValue('.term-input', command);
        press('Enter', '.term-input');
        await wait(120);
        return `已提交：${command}\n当前输出尾部：\n${String(text('.term-out') || '').slice(-900)}`;
      },
    },
    get_output: {
      description: '读取终端输出尾部',
      params: { tail: '读取末尾字符数（默认 2400，最多 6000）' },
      handler: ({ args, $ }) => { const n = Math.max(200, Math.min(6000, Math.round(Number(args.tail) || 2400))); return String($('.term-out')?.innerText || '').slice(-n) || '（终端暂无输出）'; },
    },
    get_history: {
      description: '读取最近提交过的命令历史',
      handler: ({ api, $, args }) => { const list = api?.historyLines?.() || []; const n = Math.max(1, Math.min(100, Number(args.limit) || 30)); return list.slice(-n).join('\n') || '（没有历史记录）'; },
    },
    clear: {
      description: '清空终端屏幕（Ctrl+L）',
      handler: ({ press, text }) => { press('l', '.term-input', ['ctrl']); return '已清屏。'; },
    },
    get_state: {
      description: '读取提示符、当前命令行与终端输出尾部',
      handler: ({ text, $ }) => `提示符：${text('.term-prompt')}；输入框：${$('.term-input')?.value || '（空）'}\n${String(text('.term-out') || '').slice(-1400)}`,
    },
  },
};
