/* NovaOS Shell：系统托盘弹层 —— 音量 / 网络 / 电池 / 时钟日历
 * 从 taskbar.js 拆出：弹层只依赖 settings 与 DOM 构建器，
 * 与任务栏本体（应用按钮、工作区、端口条）不共享任何状态。
 * 挂载、动画与关闭时机仍由 taskbar._popup 统一管理。
 */
import { el } from '../sdk/dom.js';
import { icon } from '../sdk/icons.js';
import { settings } from '../services/settings.js';

/** 任务栏时钟文案：HH:MM + YYYY/MM/DD */
export function syncClock(hmEl, dateEl, d = new Date()) {
  const p = x => String(x).padStart(2, '0');
  hmEl.textContent = `${p(d.getHours())}:${p(d.getMinutes())}`;
  dateEl.textContent = `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())}`;
}

/** 按种类构造弹层；未知种类返回 null（调用方据此不改弹层状态） */
export function buildFlyout(kind) {
  if (kind === 'vol') return volFlyout();
  if (kind === 'net') return netFlyout();
  if (kind === 'bat') return batFlyout();
  if (kind === 'clock') return calendarFlyout();
  return null;
}

function volFlyout() {
  const vol = Math.round(settings.get('volume', .7) * 100);
  const muted = settings.get('muted', false);
  const slider = el('input', { type: 'range', min: 0, max: 100, value: muted ? 0 : vol, style: { width: '170px' } });
  slider.addEventListener('input', () => {
    settings.set('muted', false);
    settings.set('volume', slider.value / 100);
  });
  return el('div', { class: 'flyout' },
    el('div', { class: 'fly-title', text: '音量' }),
    el('div', { class: 'row', style: { gap: '10px', padding: '6px 2px' } },
      el('span', { html: icon('volume', 16) }), slider),
    el('div', { class: 'hint', style: { marginTop: '6px' }, text: '作用于系统提示音与合成音乐' }),
  );
}

function netFlyout() {
  return el('div', { class: 'flyout' },
    el('div', { class: 'fly-title', text: '网络' }),
    el('div', { class: 'row', style: { gap: '10px', padding: '6px 2px' } },
      el('span', { html: icon('wifi', 18) }),
      el('div', null,
        el('div', { text: 'Browser-Net' }),
        el('div', { class: 'hint', text: '已连接 · 网络能力由浏览器提供' }))),
  );
}

function batFlyout() {
  return el('div', { class: 'flyout' },
    el('div', { class: 'fly-title', text: '电源' }),
    el('div', { class: 'row', style: { gap: '10px', padding: '6px 2px' } },
      el('span', { html: icon('battery', 18) }),
      el('div', { text: '浏览器供电 · 无真实电池' })),
  );
}

function calendarFlyout() {
  const now = new Date();
  let y = now.getFullYear(), m = now.getMonth();
  const grid = el('div', { class: 'cal-fly' });
  const render = () => {
    const first = new Date(y, m, 1);
    const startWd = (first.getDay() + 6) % 7; // 周一开头
    const days = new Date(y, m + 1, 0).getDate();
    const prevDays = new Date(y, m, 0).getDate();
    grid.innerHTML = '';
    grid.append(el('div', { class: 'fly-title row' },
      el('div', { class: 'grow', text: `${y} 年 ${m + 1} 月` }),
      el('button', { class: 'tb-btn', html: icon('chev-u', 12), onclick: () => { m--; if (m < 0) { m = 11; y--; } render(); } }),
      el('button', { class: 'tb-btn', html: icon('chev-d', 12), onclick: () => { m++; if (m > 11) { m = 0; y++; } render(); } }),
    ));
    const head = el('div', { class: 'cal-grid' });
    for (const wd of ['一', '二', '三', '四', '五', '六', '日']) head.append(el('div', { class: 'cal-wd', text: wd }));
    const cells = el('div', { class: 'cal-grid cal-days' });
    for (let i = 0; i < startWd; i++) cells.append(el('div', { class: 'cal-day dim', text: String(prevDays - startWd + 1 + i) }));
    for (let d = 1; d <= days; d++) {
      const isToday = d === now.getDate() && m === now.getMonth() && y === now.getFullYear();
      cells.append(el('div', { class: 'cal-day' + (isToday ? ' today' : ''), text: String(d) }));
    }
    grid.append(head, cells);
  };
  render();
  return el('div', { class: 'flyout flyout-cal' }, grid);
}
