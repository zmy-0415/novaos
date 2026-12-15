export default {
  summary: 'Hello 示例：计数器、输入文本并保存到文件。',
  methods: {
    increment: {
      description: '点击计数器按钮，使 hello.count 加一',
      handler: ({ clickText, text }) => { clickText('点我 +1'); return `当前计数：${text('.hello-row .mono')}`; },
    },
    set_input: {
      description: '写入 Hello 的文本输入框（不保存）',
      params: { text: '要输入的内容' },
      handler: ({ args, setValue }) => { setValue('.hello-input', args.text ?? ''); return '已更新输入框。'; },
    },
    save: {
      description: '把当前输入保存到 ~/文档/Hello 保存.txt',
      handler: async ({ clickText, text, wait }) => { clickText('保存到文件系统'); await wait(80); return text('.app-hello .hint') || '已触发保存。'; },
    },
    get_state: {
      description: '读取问候语、计数器、输入框与保存提示',
      handler: ({ text, $ }) => `问候：${text('.hello-greet')}；计数：${text('.hello-row .mono')}；输入：${$('.hello-input')?.value || ''}；提示：${text('.app-hello .hint')}`,
    },
  },
};
