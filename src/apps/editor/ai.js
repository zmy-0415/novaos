export default {
  summary: '文本编辑器：读取/写入当前文档、保存、新建标签页、切换标签页与状态。',
  methods: {
    get_text: {
      description: '读取当前标签页的完整文本',
      handler: ({ $ }) => String($('.ed-area')?.value ?? ''),
    },
    set_text: {
      description: '替换当前标签页的文本（会标脏；不自动保存）',
      params: { text: '新的完整文本' },
      returns: '字符数',
      handler: async ({ args, setValue, wait, $ }) => { setValue('.ed-area', args.text ?? ''); await wait(20); return `已替换为 ${String($('.ed-area')?.value ?? '').length} 个字符（未保存）。`; },
    },
    save: {
      description: '保存当前标签页（Ctrl+S）',
      handler: async ({ click, text, wait }) => { click('button[title="保存 (Ctrl+S)"]'); await wait(120); return text('.ed-status') || '已请求保存。'; },
    },
    new_tab: {
      description: '新建一个空白标签页',
      handler: async ({ click, text, wait }) => { click('.ed-tab-add'); await wait(30); return `当前标签：${text('.ed-tab.on .ed-tab-name') || '新标签页'}`; },
    },
    list_tabs: {
      description: '列出编辑器的所有标签页',
      handler: ({ $$ }) => $$('.ed-tab').map((tab, i) => `${i + 1}. ${tab.querySelector('.ed-tab-name')?.textContent || ''}${tab.classList.contains('on') ? '（当前）' : ''}${tab.querySelector('.ed-tab-dot') ? ' *未保存' : ''}`).join('\n') || '（没有标签页）',
    },
    select_tab: {
      description: '切换到指定标签页',
      params: { index: '标签页序号（从 0 开始），也可用 name 关键字' },
      handler: async ({ args, $$, text, wait }) => {
        const tabs = $$('.ed-tab');
        let tab = args.index !== undefined ? tabs[Number(args.index)] : null;
        if (!tab && args.name) tab = tabs.find(x => (x.querySelector('.ed-tab-name')?.textContent || '').includes(String(args.name)));
        if (!tab) throw new Error('找不到标签页；先用 list_tabs 查看。');
        tab.click(); await wait(40);
        return `当前标签：${text('.ed-tab.on .ed-tab-name')}`;
      },
    },
    get_state: {
      description: '读取当前标签、脏标记、选区、状态栏与文本长度',
      handler: ({ text, $, $$ }) => `当前标签：${text('.ed-tab.on .ed-tab-name') || '（无）'}；全部：${$$('.ed-tab-name').map(x => x.textContent).join(' | ')}；脏=${!!$('.ed-tab.on .ed-tab-dot')}；选区 ${$('.ed-area')?.selectionStart}-${$('.ed-area')?.selectionEnd}；${text('.ed-status')}`,
    },
  },
};
