/* AI 面板：AI 自动审批（ai.agent.autoApprove）
 * 开启后，一轮回复里的 nova-tool 工具卡不再逐张等用户点「执行」，由这里按卡片顺序自动执行并回传结果。
 * 与手动执行走同一个 onToolRun → execTool，路径授权、大小上限等约束完全一致。
 * 中途关闭自动审批或点「停止」：已完成的保留，余下卡片退回手动「执行 / 忽略」。
 */
import { settings } from '../../services/settings.js';
import { listToolCards } from '../../services/ai.js';

export const autoApproveMethods = {
  /** AI 自动审批开关（设置 → AI 服务，或 AI 面板顶部的「自动审批」按钮） */
  autoApproveEnabled() {
    return settings.get('ai.agent.autoApprove', false) === true;
  },

  /** 自动审批：不等待用户逐张点「执行」，按卡片顺序依次执行并把结果回传。 */
  async _autoRunTools(run) {
    if (!run || this._toolRun !== run || this._autoRun) return;
    const token = { run, cancelled: false };
    this._autoRun = token;
    try {
      if (typeof this.setGenerating === 'function') this.setGenerating(true);
      for (const { index, call } of listToolCards(run.msg.content)) {
        if (this._toolRun !== run || this._autoRun !== token) return;
        if (token.cancelled || !this.autoApproveEnabled()) break;
        if (run.msg.toolResults?.[index]) continue;   // 已执行的卡不重复执行（中途开启自动审批时）
        run.running = index;
        this.renderMsgs();
        await this.onToolRun(call, { index, msg: run.msg });
        run.running = null;
        if (this._toolRun !== run) return;   // 本轮已全部跑完：continueAfterTools 已发起下一轮
        this.renderMsgs();
      }
    } catch (e) {
      console.warn('[ai] 自动审批执行异常', e);
    } finally {
      /* 只清理自己持有的 token：停止、新一轮或重新开启自动审批已接管时不要误清对方的状态 */
      if (this._autoRun === token) {
        this._autoRun = null;
        run.running = null;
        if (this._toolRun === run) {
          // 被停止 / 自动审批被关闭：余下的卡片恢复手动确认
          if (typeof this.setGenerating === 'function') this.setGenerating(false);
          this.renderMsgs();
        } else if (!this._controller && typeof this.setGenerating === 'function') {
          // 本轮没有发起下一轮（如会话已切换）：复位「进行中」状态
          this.setGenerating(false);
        }
      }
    }
  },
};
