const NODE_TYPES = { rect: '矩形', ellipse: '椭圆', diamond: '判断', note: '便签', text: '文本' };

export default {
  summary: '设计白板：添加节点、删除选中、撤销/重做、缩放、保存与状态。',
  methods: {
    add_node: {
      description: '在画布上添加一个节点',
      params: { type: 'rect | ellipse | diamond | note | text' },
      handler: ({ args, click, $$, text, wait }) => {
        const label = NODE_TYPES[String(args.type || '').toLowerCase()];
        if (!label) throw new Error('type 仅支持 rect / ellipse / diamond / note / text');
        click(`button[title="添加${label}"]`);
        return `已添加「${label}」节点，当前 ${$$('.sk-node').length} 个节点。`;
      },
    },
    delete_selected: { description: '删除当前选中的节点或连线', handler: ({ click, $$ }) => { click('button[title^="删除所选"]'); return `当前节点 ${$$('.sk-node').length} 个。`; } },
    undo: { description: '撤销上一步编辑', handler: ({ click }) => { click('button[title^="撤销"]'); return '已撤销。'; } },
    redo: { description: '重做', handler: ({ click }) => { click('button[title^="重做"]'); return '已重做。'; } },
    zoom_in: { description: '放大画布', handler: ({ click, text }) => { click('button[title^="放大"]'); return text('.sk-zoom-label'); } },
    zoom_out: { description: '缩小画布', handler: ({ click, text }) => { click('button[title^="缩小"]'); return text('.sk-zoom-label'); } },
    zoom_fit: { description: '适应画布内容', handler: ({ click, text }) => { click('button[title^="适应内容"]'); return text('.sk-zoom-label'); } },
    save: { description: '保存当前草图', handler: async ({ click, text, wait }) => { click('.sk-head .btn.primary'); await wait(100); return `已保存：${text('.sk-file') || '(尚未选择文件)'}`; } },
    get_state: {
      description: '读取草图名称、节点/连线数量、缩放与保存路径',
      handler: ({ text, $$ }) => `草图：${text('.sk-name')}；节点 ${$$('.sk-node').length} 个；连线 ${$$('.sk-edge').length} 条；缩放 ${text('.sk-zoom-label')}；文件：${text('.sk-file') || '(未保存)'}`,
    },
  },
};
