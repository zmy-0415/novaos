/* NovaOS 设置 —— 分区页共享的小部件（分组标题 / 设置行 / 页面容器 / 分段控件）
 *
 * 六个分区页只从这里取排版部件，保证「个性化 / 应用管理 / AI 服务 / 系统 / 用户 / 声音」
 * 的分组间距、行样式与交互手感完全一致。
 */

import { el } from '../../../system/sdk/dom.js';

/** 分组：标题 + 可选说明（对应 style.css 的 .set-section） */
export const section = (title, desc) => el('div', { class: 'set-section' },
  el('h3', { text: title }), desc ? el('p', { class: 'hint', text: desc }) : null);

/** 设置行：左侧标签 + 右侧控件（对应 .set-row） */
export const row = (...kids) => el('div', { class: 'set-row' }, ...kids);

/** 分区页容器（对应 .set-page），页面内容一次性塞进去 */
export const pageEl = (...kids) => el('div', { class: 'set-page' }, ...kids);

/** 分段按钮组：items = [[value, label], ...]，选中项由 value 决定 */
export function seg(items, value, onPick) {
  return el('div', { class: 'seg' }, ...items.map(([v, label]) => el('button', {
    class: 'seg-btn' + (v === value ? ' on' : ''),
    text: label,
    onclick: () => onPick(v),
  })));
}

/** 「标签 + 按钮」开关行：按钮文案随状态切换，点击交给调用方（通常是翻转设置后重渲染） */
export function toggleRow(label, { on, onText, offText, danger = false, onclick }) {
  return row(el('span', { text: label }),
    el('button', {
      class: 'btn' + (danger && on ? ' danger' : ''),
      text: on ? onText : offText,
      onclick,
    }));
}
