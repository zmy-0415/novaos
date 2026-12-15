const VIEW = { edit: '1', split: '0', preview: '2' };

export default {
  summary: 'Markdown 编辑器：读取/写入源文本、保存、切换视图、读出大纲。',
  methods: {
    get_text: { description: '读取 Markdown 源文本', handler: ({ $ }) => String($('.md-src')?.value ?? '') },
    set_text: {
      description: '替换 Markdown 源文本（触发预览刷新，不自动保存）',
      params: { text: '完整的 Markdown 文本' },
      handler: async ({ args, setValue, wait, $ }) => { setValue('.md-src', args.text ?? ''); await wait(40); return `已更新 ${String($('.md-src')?.value ?? '').length} 个字符，预览已安排刷新。`; },
    },
    save: {
      description: '保存当前 Markdown 文档（Ctrl+S）',
      handler: async ({ click, text, wait }) => { click('button[title^="保存 (Ctrl+S)"]'); await wait(120); return text('.md-status') || '已请求保存。'; },
    },
    set_view: {
      description: '切换编辑/分栏/预览视图',
      params: { view: 'edit | split | preview' },
      handler: ({ args, $, click, wait, text }) => {
        const layout = VIEW[String(args.view || '').toLowerCase()];
        if (!layout) throw new Error('view 仅支持 edit / split / preview');
        const btn = $(`.md-viewbtn[data-layout="${layout}"]`);
        if (!btn) throw new Error('找不到视图按钮');
        btn.click(); return text('.md-status') || `已切换视图：${args.view}`;
      },
    },
    list_outline: {
      description: '列出当前文档的大纲标题',
      handler: ({ $$ }) => $$('.md-outline-text').map(x => x.textContent.trim()).join('\n') || '（没有标题）',
    },
    get_state: {
      description: '读取文件路径、统计、状态和源文本长度',
      handler: ({ text, $ }) => `路径：${text('.md-path')}；${text('.md-stat')}；字数：${String($('.md-src')?.value || '').length}；${text('.md-status') || ''}`,
    },
  },
};
