import { registry } from '../../system/sdk/apps.js';

export default {
  summary: '文件资源管理器：查看当前文件夹/条目、搜索、刷新、前进后退、打开条目、在新窗口打开路径。',
  methods: {
    search: {
      description: '在当前文件夹中按名称过滤',
      params: { query: '过滤文本；留空恢复全部' },
      handler: async ({ args, setValue, text, wait }) => { setValue('.ex-search', args.query ?? ''); await wait(30); return text('.ex-status') || '已更新过滤。'; },
    },
    refresh: { description: '刷新当前文件夹内容', handler: async ({ click, text, wait }) => { click('button[title^="刷新"]'); await wait(120); return text('.ex-status') || '已刷新。'; } },
    go_up: { description: '进入上一级文件夹', handler: async ({ click, text, wait }) => { click('button[title^="上一级"]'); await wait(80); return text('.ex-crumbs') || '已返回上一级。'; } },
    back: { description: '后退历史记录', handler: ({ click }) => { click('button[title="后退"]'); return '已后退。'; } },
    forward: { description: '前进历史记录', handler: ({ click }) => { click('button[title="前进"]'); return '已前进。'; } },
    open_item: {
      description: '打开当前文件夹里的一个文件或子文件夹',
      params: { name: '条目名称（可写一部分）' },
      handler: async ({ args, $$, text, wait }) => {
        const q = String(args.name || '').trim().toLowerCase();
        const item = $$('.ex-item').find(x => (x.textContent || '').toLowerCase().includes(q) || (x.title || '').toLowerCase().includes(q));
        if (!q || !item) throw new Error('找不到该条目。先用 get_state 列出当前项目。');
        item.click(); await wait(80);
        return `已打开：${args.name}；当前位置：${text('.ex-crumbs') || '已切换'}`;
      },
    },
    open_path: {
      description: '在新的资源管理器窗口打开指定 VFS 路径（如 /mnt/proj）',
      params: { path: 'VFS 路径' },
      handler: async ({ args, wait }) => {
        const p = String(args.path || '').trim(); if (!p) throw new Error('path 不能为空');
        await registry.launch('explorer', { path: p }); await wait(80);
        return `已打开资源管理器：${p}`;
      },
    },
    get_state: {
      description: '读取当前位置、状态栏与当前文件夹条目',
      handler: ({ text, $$ }) => `位置：${text('.ex-crumbs')}；${text('.ex-status')}；条目：${$$('.ex-item').slice(0, 60).map(x => x.textContent.replace(/\s+/g, ' ').trim()).join(' | ')}`,
    },
  },
};
