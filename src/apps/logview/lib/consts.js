/* 日志检视器 —— 应用内共享常量（工具条选项、渲染上限、设置键）
 *
 * 设置键集中在一处：app.js 与各 pane 模块只引用这里的名字，
 * 避免字符串写散后"改了 key 却漏了一处"。
 */

export const ROW_OPTIONS = [200, 500, 2000, 5000];
export const FOLLOW_OPTIONS = [500, 1000, 3000];
export const RENDER_CAP = 2000;      // 日志一次进 DOM 的行数上限
export const TABLE_PAGE = 200;       // 表格每页行数
export const FONT_MIN = 11;
export const FONT_MAX = 18;

export const SK = {
  lines: 'logview.lines', followMs: 'logview.followMs', filterHistory: 'logview.filterHistory',
  lineNo: 'logview.lineNo', timeDelta: 'logview.timeDelta', wrap: 'logview.wrap',
  fontSize: 'logview.fontSize', hexCols: 'logview.hexCols', lastDir: 'logview.lastDir',
};
