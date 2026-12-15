export default {
  summary: '音乐：播放/暂停、上一首/下一首、停止、播放内置曲目、音量与扫描。',
  methods: {
    toggle_play: {
      description: '播放或暂停当前曲目',
      handler: ({ click, text }) => { click('.mu-play'); return `当前：${text('.mu-now-title')}`; },
    },
    next: { description: '下一首', handler: ({ click, text }) => { click('button[title="下一首"]'); return text('.mu-now-title'); } },
    prev: { description: '上一首', handler: ({ click, text }) => { click('button[title="上一首"]'); return text('.mu-now-title'); } },
    stop: { description: '停止播放', handler: ({ click, text }) => { click('button[title="停止"]'); return `已停止，当前：${text('.mu-now-title')}`; } },
    play_chip: {
      description: '播放内置芯片音乐',
      params: { index: '曲目序号，从 0 开始' },
      handler: ({ args, $$, text }) => {
        const btn = $$('.mu-chip .mu-item')[Number(args.index) || 0];
        if (!btn) throw new Error('index 超出内置曲目数量');
        btn.click(); return `正在播放：${text('.mu-now-title')}`;
      },
    },
    set_volume: {
      description: '设置音量（0–100）',
      params: { volume: '0 到 100' },
      handler: ({ args, setValue, $ }) => {
        const v = Math.max(0, Math.min(100, Math.round(Number(args.volume))));
        if (!Number.isFinite(v)) throw new Error('volume 需要 0–100 的数字');
        setValue('.mu-vol', v); return `音量：${$('.mu-vol')?.value ?? v}`;
      },
    },
    scan: {
      description: '扫描「音乐」目录中的本地曲目',
      handler: async ({ clickText, text, wait }) => { clickText('扫描「音乐」目录'); await wait(300); return text('.mu-side') || '已扫描。'; },
    },
    get_state: {
      description: '读取当前曲目、播放进度与本地曲目列表',
      handler: ({ text, $$ }) => `当前：${text('.mu-now-title')}（${text('.mu-now .hint')}）；时间：${text('.mu-seekrow .hint')}；本地曲目 ${$$('.mu-list .mu-item').length} 首；音量 ${text('.mu-vol')}`,
    },
  },
};
