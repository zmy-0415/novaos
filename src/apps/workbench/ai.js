import { ipc } from '../../system/sdk/bus.js';

export default {
  summary: '代码工作台：打开文件、读写当前编辑器文本、保存/保存全部、列标签页、切换标签页与状态。',
  methods: {
    open_file: {
      description: '在代码工作台打开文件并定位到行',
      params: { path: 'VFS 路径', line: '可选，行号（1 起）' },
      handler: async ({ args, text, wait }) => {
        const p = String(args.path || '').trim(); if (!p) throw new Error('path 不能为空');
        ipc.emit('workbench/open', { path: p, line: Number(args.line) || 0 });
        await wait(160);
        return `当前标签：${text('.wb-tab.on .wb-tab-name') || p}`;
      },
    },
    get_text: { description: '读取当前编辑器里的完整文本', handler: ({ $ }) => String($('.wb-ta')?.value ?? '') },
    set_text: {
      description: '替换当前编辑器文本（标脏，不自动保存）',
      params: { text: '新的完整文本' },
      handler: async ({ args, setValue, wait, $ }) => { setValue('.wb-ta', args.text ?? ''); await wait(30); return `已写入 ${String($('.wb-ta')?.value ?? '').length} 个字符（未保存）。`; },
    },
    save: {
      description: '保存当前文件（Ctrl+S）',
      handler: async ({ click, text, wait }) => { click('button[title^="保存当前文件"]'); await wait(120); return text('.wb-status') || '已请求保存。'; },
    },
    save_all: {
      description: '保存所有打开的文件（Ctrl+Shift+S）',
      handler: async ({ press, text, wait }) => { press('s', '.wb-ta', ['ctrl', 'shift']); await wait(160); return text('.wb-status') || '已请求保存全部。'; },
    },
    list_tabs: {
      description: '列出工作台的标签页与活动状态',
      handler: ({ $$ }) => $$('.wb-tab').map((tab, i) => `${i + 1}. ${tab.querySelector('.wb-tab-name')?.textContent || ''}${tab.classList.contains('on') ? '（当前）' : ''}${tab.classList.contains('dirty') ? ' *未保存' : ''}`).join('\n') || '（没有标签页）',
    },
    switch_tab: {
      description: '切换到指定标签页',
      params: { index: '标签页序号（从 0 开始），也可用 name 关键字' },
      handler: async ({ args, $$, text, wait }) => {
        const tabs = $$('.wb-tab');
        let tab = args.index !== undefined ? tabs[Number(args.index)] : null;
        if (!tab && args.name) tab = tabs.find(x => (x.querySelector('.wb-tab-name')?.textContent || '').includes(String(args.name)));
        if (!tab) throw new Error('找不到标签页；先用 list_tabs 查看。');
        tab.click(); await wait(40);
        return `当前标签：${text('.wb-tab.on .wb-tab-name')}`;
      },
    },
    get_state: {
      description: '读取当前标签、全部标签、选区与状态栏',
      handler: ({ text, $, $$ }) => `当前：${text('.wb-tab.on .wb-tab-name') || '（无）'}；全部：${$$('.wb-tab-name').map(x => x.textContent).join(' | ')}；选区 ${$('.wb-ta')?.selectionStart}-${$('.wb-ta')?.selectionEnd}；${text('.wb-status')}`,
    },
  },
};
