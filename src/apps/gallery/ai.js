export default {
  summary: '相册：打开缩略图、上一张/下一张、缩放旋转、设为壁纸。',
  methods: {
    open_image: {
      description: '在相册中打开一张图片（按文件名）',
      params: { name: '缩略图上的文件名（可只写一部分）' },
      handler: async ({ args, $$, text, wait }) => {
        const q = String(args.name || '').trim().toLowerCase();
        const btn = $$('.gal-thumb').find(x => (x.title || x.textContent || '').toLowerCase().includes(q));
        if (!q || !btn) throw new Error('找不到该缩略图；先 get_state 查看名称或返回缩略图。');
        btn.click(); await wait(180);
        return `正在查看：${text('.gal-label') || q}`;
      },
    },
    next_image: { description: '下一张图片', handler: ({ click, text }) => { click('button[title^="下一张"]'); return text('.gal-label') || '已切换'; } },
    prev_image: { description: '上一张图片', handler: ({ click, text }) => { click('button[title^="上一张"]'); return text('.gal-label') || '已切换'; } },
    back_to_grid: { description: '返回缩略图网格', handler: ({ clickText, $$ }) => { clickText('缩略图', '.gal-bar button'); return '已返回缩略图。'; } },
    zoom_in: { description: '放大图片', handler: ({ click }) => { click('button[title^="放大"]'); return '已放大。'; } },
    zoom_out: { description: '缩小图片', handler: ({ click }) => { click('button[title^="缩小"]'); return '已缩小。'; } },
    zoom_fit: { description: '适应窗口', handler: ({ click }) => { click('button[title^="适应窗口"]'); return '已适应窗口。'; } },
    rotate: { description: '顺时针旋转 90°', handler: ({ click }) => { click('button[title^="旋转"]'); return '已旋转。'; } },
    set_wallpaper: { description: '把当前图片设为桌面壁纸', handler: async ({ click, wait }) => { click('button[title="设为壁纸"]'); await wait(120); return '已请求设为壁纸。'; } },
    get_state: {
      description: '读取当前图片名、信息与是否在查看模式',
      handler: ({ text, $, $$ }) => `图片：${$('.gal-img')?.alt || '未打开'}；信息：${text('.gal-label')}；缩略图 ${$$('.gal-thumb').length} 张；${$('.gal-viewer')?.classList.contains('is-open') ? '查看模式' : '网格模式'}`,
    },
  },
};
