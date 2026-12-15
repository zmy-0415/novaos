const DIR_KEY = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
const SPEED_INDEX = { slow: 0, mid: 1, fast: 2 };

export default {
  summary: '贪吃蛇：开始/重开、切换速度、转向、暂停、读取分数。',
  methods: {
    start: {
      description: '开始或重新开始一局',
      handler: ({ click, text }) => { click('.snake-overlay .btn'); return `游戏开始，当前得分 ${text('.snake-score')}`; },
    },
    set_speed: {
      description: '切换游戏速度（会开始新一局）',
      params: { speed: 'slow | mid | fast' },
      handler: ({ args, $$, text }) => {
        const i = SPEED_INDEX[String(args.speed || '').toLowerCase()];
        const btns = $$('.snake-top .seg button');
        if (i === undefined || !btns[i]) throw new Error('speed 仅支持 slow / mid / fast');
        btns[i].click();
        return `速度已切换为 ${btns[i].textContent.trim()}，得分 ${text('.snake-score')}`;
      },
    },
    turn: {
      description: '改变贪吃蛇前进方向',
      params: { direction: 'up | down | left | right' },
      handler: ({ args, press, body }) => {
        const key = DIR_KEY[String(args.direction || '').toLowerCase()];
        if (!key) throw new Error('direction 仅支持 up / down / left / right');
        press(key, body);
        return `已发送方向键 ${key}。`;
      },
    },
    pause: {
      description: '切换暂停状态（空格）',
      handler: ({ press, body }) => { press(' ', body); return '已切换暂停。'; },
    },
    get_state: {
      description: '读取得分、最佳纪录、长度与游戏提示',
      handler: ({ text, $ }) => `得分：${text('.snake-score')}；最佳：${text('.snake-best')}；长度：${text('.snake-stats') || '进行中'}；覆盖层：${text('.snake-title')}${$('.snake-overlay')?.hidden ? '（游戏中）' : '（覆盖层显示）'}`,
    },
  },
};
