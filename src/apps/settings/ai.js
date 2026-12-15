const SECTION_LABEL = { personal: '个性化', apps: '应用管理', ai: 'AI 服务', system: '系统', users: '用户', sound: '声音', account: '用户', personalize: '个性化', display: '系统' };

export default {
  summary: 'NovaOS 设置：切换分区（个性化/应用/AI/系统/用户/声音）。',
  methods: {
    open_section: {
      description: '切换到指定设置分区',
      params: { section: 'personal | apps | ai | system | users | sound（也可写中文标签）' },
      handler: async ({ args, $$, text, wait }) => {
        const wanted = String(args.section ?? '').trim();
        const label = SECTION_LABEL[wanted] || wanted;
        const btn = $$('.set-nav-item').find(b => (b.textContent || '').trim() === label || (b.textContent || '').includes(label));
        if (!btn) throw new Error(`没有找到设置分区：${wanted}。可用：${$$('.set-nav-item').map(b => b.textContent.trim()).join('、')}`);
        btn.click(); await wait(30);
        return `已打开「${text('.set-nav-item.on')}」设置页。`;
      },
    },
    get_state: {
      description: '读取当前设置分区与页面文字摘要',
      handler: ({ text, body }) => `分区：${text('.set-nav-item.on') || '（未知）'}\n${String(body.innerText || '').trim().slice(0, 2200)}`,
    },
  },
};
