const TOOL_ORDER = ['brush', 'eraser', 'line', 'rect', 'ellipse', 'fill', 'pick'];

export default {
  summary: '画图：切换工具、颜色、笔刷粗细，撤销/重做/清空/保存。',
  methods: {
    set_tool: {
      description: '切换绘图工具',
      params: { tool: 'brush | eraser | line | rect | ellipse | fill | pick' },
      handler: ({ args, $$ }) => {
        const i = TOOL_ORDER.indexOf(String(args.tool || '').toLowerCase());
        const btns = $$('.paint-tool');
        if (i < 0 || !btns[i]) throw new Error('tool 仅支持 brush / eraser / line / rect / ellipse / fill / pick');
        btns[i].click(); return `当前工具：${btns[i].title}`;
      },
    },
    set_color: {
      description: '设置颜色（十六进制，如 #ff0000）',
      params: { color: '#rrggbb' },
      handler: ({ args, setValue, $ }) => { if (!/^#[0-9a-f]{6}$/i.test(String(args.color || ''))) throw new Error('color 需要 #rrggbb'); setValue('.paint-color', args.color); return `当前颜色：${$('.paint-color')?.value}`; },
    },
    set_size: {
      description: '设置笔刷粗细（1–40）',
      params: { size: '1 到 40' },
      handler: ({ args, setValue, $ }) => { const n = Math.round(Number(args.size)); if (!Number.isFinite(n) || n < 1 || n > 40) throw new Error('size 需要 1–40'); setValue('.paint-bar input[type="range"]', n); return `笔刷粗细：${$('.paint-bar input[type="range"]')?.value}px`; },
    },
    undo: { description: '撤销上一步', handler: ({ clickText }) => { clickText('撤销'); return '已撤销上一步。'; } },
    redo: { description: '重做', handler: ({ clickText }) => { clickText('重做'); return '已重做。'; } },
    clear: { description: '清空画布', handler: ({ clickText }) => { clickText('清空'); return '已清空画布。'; } },
    save: { description: '保存为 PNG 到「图片」目录', handler: async ({ clickText, wait }) => { clickText('保存到图片'); await wait(250); return '已请求保存为 PNG。'; } },
    get_state: {
      description: '读取当前工具、颜色、粗细与画布尺寸',
      handler: ({ text, $ }) => `工具：${text('.paint-tool.on')}（title: ${$('.paint-tool.on')?.title || ''}）；颜色：${$('.paint-color')?.value}；粗细：${$('.paint-bar input[type="range"]')?.value}px；画布：${$('.paint-canvas')?.width}×${$('.paint-canvas')?.height}`,
    },
  },
};
