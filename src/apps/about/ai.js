export default {
  summary: '关于 NovaOS：读取系统规格，检查更新，打开使用指南。',
  methods: {
    get_info: {
      description: '读取关于页显示的系统信息',
      handler: ({ body }) => String(body.innerText || '').trim().slice(0, 2500) || '（没有可读内容）',
    },
    check_update: {
      description: '点击检查更新（通过通知反馈版本信息）',
      handler: ({ click }) => { click('.ab-btns .btn.primary'); return '已检查更新（结果在通知中心）。'; },
    },
    open_guide: {
      description: '打开 NovaOS 使用指南（文本编辑器）',
      handler: ({ clickText }) => { clickText('使用指南'); return '已请求打开使用指南。'; },
    },
  },
};
