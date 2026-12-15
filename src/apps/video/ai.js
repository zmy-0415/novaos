export default {
  summary: '视频播放器：播放/暂停、上一/下一、音量、进度、选择播放列表、扫描。',
  methods: {
    toggle_play: {
      description: '播放或暂停当前视频',
      handler: ({ click, $ }) => { click('.vd-bar .btn.primary'); return `paused=${!!$('.vd-player')?.paused}`; },
    },
    next: { description: '下一个视频', handler: ({ click, text }) => { click('button[title="下一个"]'); return text('.vd-title'); } },
    prev: { description: '上一个视频', handler: ({ click, text }) => { click('button[title="上一个"]'); return text('.vd-title'); } },
    scan: { description: '重新扫描媒体库', handler: async ({ click, text, wait }) => { click('.vd-refresh'); await wait(300); return text('.vd-title') || '已扫描。'; } },
    play_index: {
      description: '播放媒体库中的指定视频',
      params: { index: '媒体库序号，从 0 开始' },
      handler: ({ args, $$, text }) => {
        const btn = $$('.vd-item')[Number(args.index) || 0];
        if (!btn) throw new Error('index 超出媒体库条目数量');
        btn.click(); return `已选择：${text('.vd-title') || btn.textContent.trim()}`;
      },
    },
    set_volume: {
      description: '设置视频音量',
      params: { volume: '0 到 1 的小数' },
      handler: ({ args, $, fire }) => {
        const v = Number(args.volume); if (!Number.isFinite(v) || v < 0 || v > 1) throw new Error('volume 需要 0 到 1 的小数');
        const el = $('.vd-player'); el.volume = v; fire(el, 'volumechange'); return `音量：${v}`;
      },
    },
    seek: {
      description: '跳转到视频的指定秒数',
      params: { seconds: '秒数，0 到视频时长' },
      handler: ({ args, $ }) => { const v = $('.vd-player'); const sec = Math.max(0, Number(args.seconds) || 0); v.currentTime = sec; return `已跳转到 ${sec} 秒（时长 ${Number(v.duration) || '未知'} 秒）。`; },
    },
    get_state: {
      description: '读取当前视频标题、播放状态、时间与媒体库',
      handler: ({ $, text, $$ }) => { const v = $('.vd-player'); return `标题：${text('.vd-title') || '未播放'}；paused=${!!v?.paused}；${Number(v?.currentTime || 0).toFixed(1)}/${Number(v?.duration || 0).toFixed(1)} 秒；媒体库：${$$('.vd-item-name').map(x => x.textContent.trim()).join(', ') || '（空）'}`; },
    },
  },
};
