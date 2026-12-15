/* NovaOS Shell：AI 侧边栏 —— 系统级对话面板（Meta+A / 托盘 ✨ 呼出）
 * 入口契约：main.js 懒加载 `import('./system/shell/aipanel.js')` 后只取 `aiPanel`.init()，
 * 因此本文件保持极薄；实现分片见 ./aipanel/（panel/stream/tools/auto-approve/usage/session/markdown）。
 * 结构（docs/ai-design.md §5）：会话条 · 上下文 pills · 消息流（Markdown 流式） · 输入区 · 状态条
 * 隐私：首次使用告知（ai.privacyAcked）；ai.history=false 时不落盘、关面板即焚。
 */
import { AiPanel } from './aipanel/panel.js';

export { renderMarkdown } from './aipanel/markdown.js';

export const aiPanel = new AiPanel();
