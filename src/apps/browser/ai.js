export default {
  summary: 'Nova 浏览器：导航网址/搜索、前进后退、刷新、新建标签页、读取标签状态。',
  methods: {
    navigate: {
      description: '在当前标签页打开网址或搜索词',
      params: { url: '网址、搜索词或 nova://home、nova://history、nova://bookmarks' },
      handler: async ({ args, setValue, press, text, wait }) => {
        setValue('.br-addr', String(args.url ?? '').trim());
        press('Enter', '.br-addr');
        await wait(160);
        return `已导航：${text('.br-status-msg') || text('.br-tab-title') || args.url}`;
      },
    },
    new_tab: { description: '新建一个浏览器标签页', handler: ({ click, text }) => { click('.br-tab-new'); return `当前共 ${text('.br-tabs') ? '多个' : ''}标签页；新标签页已打开。`; } },
    back: { description: '后退', handler: ({ click }) => { click('button[title^="后退"]'); return '已后退。'; } },
    forward: { description: '前进', handler: ({ click }) => { click('button[title^="前进"]'); return '已前进。'; } },
    reload: { description: '重新加载当前页面', handler: ({ click }) => { click('button[title^="重新加载"]'); return '已重新加载。'; } },
    home: { description: '回到起始页', handler: ({ click }) => { click('button[title="起始页"]'); return '已回到起始页。'; } },
    list_tabs: {
      description: '列出所有打开的浏览器标签页',
      handler: ({ $$ }) => $$('.br-tab-title').map((x, i) => `${i + 1}. ${x.textContent.trim()}${x.closest('.br-tab')?.classList.contains('on') ? '（当前）' : ''}`).join('\n') || '（无标签页）',
    },
    get_state: {
      description: '读取当前地址栏、标签页与加载状态',
      handler: ({ $, text, $$ }) => `地址：${$('.br-addr')?.value || ''}；标签：${$$('.br-tab-title').map(x => x.textContent.trim()).join(' | ') || '无'}；状态：${text('.br-status-msg') || '就绪'}`,
    },
  },
};
