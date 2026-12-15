const DIFF_INDEX = { easy: 0, mid: 1, hard: 2 };
const COLS = [9, 16, 24];

export default {
  summary: '扫雷：新开一局、切换难度、翻开/标记格子、读取状态。',
  methods: {
    new_game: {
      description: '开始新一局扫雷',
      handler: ({ click, text }) => { click('.ms-face'); return `已重开；剩余雷数 ${text('.ms-counter')}`; },
    },
    set_difficulty: {
      description: '切换难度并开始新一局',
      params: { difficulty: 'easy | mid | hard' },
      handler: ({ args, $$, text }) => {
        const i = DIFF_INDEX[String(args.difficulty || '').toLowerCase()];
        const btns = $$('.ms-diffs button');
        if (i === undefined || !btns[i]) throw new Error('difficulty 仅支持 easy / mid / hard');
        btns[i].click();
        return `难度已切换为 ${btns[i].textContent.trim()}，雷数 ${text('.ms-counter')}`;
      },
    },
    reveal: {
      description: '翻开指定行列的格子（行列从 0 开始）',
      params: { row: '行号，从 0 开始', column: '列号，从 0 开始' },
      handler: ({ args, $$, click, text }) => {
        const active = $$('.ms-diffs button').findIndex(b => b.classList.contains('on'));
        const cols = COLS[active >= 0 ? active : 0];
        const cells = $$('.ms-board .ms-cell');
        const index = Math.round(Number(args.row)) * cols + Math.round(Number(args.column));
        if (!Number.isFinite(index) || index < 0 || index >= cells.length) throw new Error(`格子超出棋盘范围（每行 ${cols} 列，0 起）`);
        click(cells[index]);
        return `已点击第 ${args.row} 行第 ${args.column} 列；${text('.ms-banner') ? '提示：' + text('.ms-banner') : '界面已更新。'}`;
      },
    },
    flag: {
      description: '在指定行列的格子上切换旗帜标记',
      params: { row: '行号，从 0 开始', column: '列号，从 0 开始' },
      handler: ({ args, $$, fire, text }) => {
        const active = $$('.ms-diffs button').findIndex(b => b.classList.contains('on'));
        const cols = COLS[active >= 0 ? active : 0];
        const cells = $$('.ms-board .ms-cell');
        const index = Math.round(Number(args.row)) * cols + Math.round(Number(args.column));
        if (!Number.isFinite(index) || index < 0 || index >= cells.length) throw new Error(`格子超出棋盘范围（每行 ${cols} 列，0 起）`);
        fire(cells[index], 'contextmenu', { cancelable: true });
        return `已切换标记；剩余雷数 ${text('.ms-counter')}`;
      },
    },
    get_state: {
      description: '读取剩余雷数、用时、难度与胜负提示',
      handler: ({ text, $$, $ }) => `剩余雷：${text('.ms-counter')}；用时：${$$('.ms-counter')[1]?.textContent?.trim() || '—'}；难度：${text('.ms-diffs button.on')}；${$('.ms-banner')?.hidden ? '游戏进行中' : '提示：' + text('.ms-banner')}`,
    },
  },
};
