/* 设置 · 声音 —— 系统音量 / 静音 / 测试提示音
 *
 * 页面契约：export default { id, title, render(ctx) }
 * ctx 由 app.js 提供：{ win, args, pane, ipc, rerender(), track(off) }
 */
import { sound } from '../../../system/sdk/audio.js';
import { el } from '../../../system/sdk/dom.js';
import { settings } from '../../../system/sdk/settings.js';
import { section, row, pageEl, toggleRow } from './ui.js';

export default {
  id: 'sound',
  title: '声音',

  render(ctx) {
    const muted = settings.get('muted', false);
    ctx.pane.append(pageEl(
      section('系统声音'),
      row(el('span', { text: '系统音量' }),
        el('input', {
          type: 'range', min: 0, max: 100, value: Math.round(settings.get('volume', .7) * 100), style: { width: '220px' },
          oninput: e => settings.set('volume', e.target.value / 100),
        })),
      toggleRow('静音', {
        on: muted,
        onText: '已静音（点击取消）',
        offText: '开启静音',
        danger: true,
        onclick: () => { settings.set('muted', !settings.get('muted', false)); ctx.rerender(); },
      }),
      row(el('span', { text: '测试提示音' }),
        el('button', { class: 'btn', text: '播放提示音', onclick: () => sound.notify() })),
    ));
  },
};
