function keyOf(cell) { return String(cell || '').trim().toUpperCase(); }

export default {
  summary: '轻量表格：读取/写入单元格（A1 记法）、撤销/重做、保存与状态。',
  methods: {
    get_cell: {
      description: '读取一个单元格当前显示值',
      params: { cell: 'A1 记法，例如 A1、B3' },
      handler: ({ args, $ }) => {
        const key = keyOf(args.cell); const el = $(`.sh-cell[data-key="${key}"]`);
        if (!el) throw new Error(`找不到单元格 ${key}`);
        return `${key} = ${el.textContent.trim() || '(空)'}`;
      },
    },
    set_cell: {
      description: '写入一个单元格（可写 =SUM(A1:A3) 公式）',
      params: { cell: 'A1 记法', value: '内容或 =公式' },
      handler: async ({ args, $, dblclick, press, text, wait }) => {
        const key = keyOf(args.cell); const cell = $(`.sh-cell[data-key="${key}"]`);
        if (!cell) throw new Error(`找不到单元格 ${key}`);
        dblclick(cell); await wait(0);
        const ed = $('.sh-editor'); if (!ed) throw new Error('没有打开单元格编辑器');
        ed.value = String(args.value ?? '');
        press('Enter', ed); await wait(20);
        return `${key} = ${$(`.sh-cell[data-key="${key}"]`)?.textContent.trim() || '(空)'}`;
      },
    },
    undo: { description: '撤销上一步编辑', handler: ({ clickText }) => { clickText('撤销', '.sh-tbtn'); return '已撤销。'; } },
    redo: { description: '重做', handler: ({ clickText }) => { clickText('重做', '.sh-tbtn'); return '已重做。'; } },
    save: { description: '保存当前表格', handler: async ({ clickText, text, wait }) => { clickText('保存', '.sh-tbtn'); await wait(100); return text('.sh-status') || '已请求保存。'; } },
    get_state: {
      description: '读取当前选中格、公式栏与已填单元格摘要',
      handler: ({ text, $, $$ }) => {
        const filled = $$('.sh-cell').filter(x => x.textContent.trim()).slice(0, 24).map(x => `${x.dataset.key}=${x.textContent.trim()}`).join('；');
        return `选中：${text('.sh-name')}；公式栏：${$('.sh-fx')?.value || ''}；${text('.sh-status')}；非空示例：${filled || '（空表）'}`;
      },
    },
  },
};
