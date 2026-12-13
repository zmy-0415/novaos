/* AI 面板：用量与计费展示（底部状态条 · 单条消息的 meta 行）
 * 数据全部来自 system/services/ai.js 的公开导出（active/monthUsage/ready）。
 */
import { ai } from '../../services/ai.js';

/** 消息底部 meta：服务商 · 模型 · 本轮 token 用量 · 中断提示 */
export function metaText(meta) {
  if (!meta) return '';
  const bits = [meta.provider, meta.model];
  const toks = (meta.inTokens || 0) + (meta.outTokens || 0);
  if (toks) bits.push(`~${toks} tokens`);
  if (meta.interrupted) bits.push('连接中断，已保留部分回复');
  return bits.filter(Boolean).join(' · ');
}

export const usageMethods = {
  /** 兼容方法形式调用（历史上是 AiPanel 的实例方法） */
  metaText(meta) { return metaText(meta); },

  /** 状态条：当前服务商/模型 + 本月调用次数与 token 合计；未配置时整体置灰并露出引导 */
  renderStatus() {
    const a = ai.active();
    const u = ai.monthUsage();
    const head = this._busy ? '生成中…' : `${a.name} · ${a.model}`;
    const tail = u.count ? ` · 本月 ${u.count} 次 / ~${u.inTokens + u.outTokens} tokens` : ' · 未配置时点击去设置';
    if (this.statusEl) this.statusEl.textContent = head + tail;
    const unconfigured = !ai.ready();
    this.root.classList.toggle('unconfigured', unconfigured);
    if (this.setupHint) this.setupHint.hidden = !unconfigured;
  },
};
