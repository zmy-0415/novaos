export default {
  summary: '性能监视器：暂停/继续采样、重置峰值、复制报告。',
  methods: {
    toggle_sampling: {
      description: '暂停或继续实时采样',
      handler: ({ click, text }) => { click('.pf-head .btn.sm:not(.ghost)'); return text('.pf-status') || '已切换采样状态'; },
    },
    reset_peak: {
      description: '重置采样峰值和图表',
      handler: ({ clickText, text }) => { clickText('重置峰值'); return text('.pf-status') || '峰值已重置'; },
    },
    copy_report: {
      description: '把当前性能报告复制到剪贴板',
      handler: ({ clickText }) => { clickText('复制报告'); return '已请求复制性能报告。'; },
    },
    get_state: {
      description: '读取 FPS、帧时间、堆、进程与 DOM 节点统计',
      handler: ({ $$, text }) => `${text('.pf-status')}；${$$('.pf-card').map(x => x.textContent.replace(/\s+/g, ' ').trim()).join('；')}`,
    },
  },
};
