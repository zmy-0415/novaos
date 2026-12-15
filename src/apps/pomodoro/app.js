import ai from './ai.js';
/* NovaOS 应用：番茄钟 —— 专注/短休息/长休息循环 + 完成通知 + 今日统计
 * 配置与进度经 settings 持久化；完成时走系统通知中心，不使用原生 alert
 */
import { sound } from '../../system/sdk/audio.js';
import { el, clamp } from '../../system/sdk/dom.js';
import { notify } from '../../system/sdk/notify.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';





useStyle(import.meta.url);

const MODES = {
  focus: { label: '专注', defaultMin: 25, cls: 'pomo-focus' },
  short: { label: '短休息', defaultMin: 5, cls: 'pomo-short' },
  long: { label: '长休息', defaultMin: 15, cls: 'pomo-long' },
};

const dayKey = () => new Date().toISOString().slice(0, 10);
const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export default {
  ai,
  id: 'pomodoro',
  title: '番茄钟',
  width: 340, height: 430,
  resizable: false,
  singleton: true,

  setup(ctx) {
    const { win } = ctx;
    /* 配置（分钟）与进度，全部经 settings 持久化 */
    const cfg = {
      focus: clamp(Number(settings.get('pomodoro.focus', MODES.focus.defaultMin)) || 25, 1, 180),
      short: clamp(Number(settings.get('pomodoro.short', MODES.short.defaultMin)) || 5, 1, 60),
      long: clamp(Number(settings.get('pomodoro.long', MODES.long.defaultMin)) || 15, 1, 90),
      rounds: clamp(Number(settings.get('pomodoro.rounds', 4)) || 4, 2, 10),
    };
    let autoNext = !!settings.get('pomodoro.auto', false);
    let cyclePos = clamp(Number(settings.get('pomodoro.cyclePos', 0)) || 0, 0, cfg.rounds - 1); // 本轮循环已完成的专注数
    let stats = settings.get('pomodoro.stats', null);
    if (!stats || stats.date !== dayKey()) stats = { date: dayKey(), done: 0, minutes: 0 };

    let mode = 'focus';
    let total = cfg.focus * 60;
    let left = total;
    let timer = null;

    /* ---------- UI ---------- */
    const tabs = el('div', { class: 'pomo-tabs' });
    const tabBtns = {};
    for (const key of Object.keys(MODES)) {
      tabBtns[key] = el('button', { class: 'pomo-tab', text: MODES[key].label, onclick: () => switchMode(key) });
      tabs.append(tabBtns[key]);
    }
    const disp = el('div', { class: 'pomo-time mono', text: mmss(total) });
    const bar = el('div', { class: 'pomo-bar' }, el('div', { class: 'pomo-bar-in' }));
    const dots = el('div', { class: 'pomo-dots' });
    const btnStart = el('button', { class: 'btn primary pomo-start', text: '开始' });
    const btnReset = el('button', { class: 'btn', text: '重置' });
    const btnSkip = el('button', { class: 'btn', text: '跳过' });
    const statLine = el('div', { class: 'pomo-stats hint', text: '' });

    const numInput = (key) => {
      const input = el('input', { class: 'input pomo-num', type: 'number', min: '1', max: '240', value: String(cfg[key]) });
      input.addEventListener('change', () => {
        const v = clamp(Math.round(Number(input.value) || cfg[key]), 1, 180);
        input.value = String(v);
        cfg[key] = v;
        settings.set(`pomodoro.${key}`, v);
        if (!timer && mode === key) { total = v * 60; left = total; render(); }
      });
      return input;
    };
    const autoChk = el('input', { type: 'checkbox' });
    autoChk.checked = autoNext;
    autoChk.addEventListener('change', () => { autoNext = autoChk.checked; settings.set('pomodoro.auto', autoNext); });
    const adv = el('details', { class: 'pomo-adv' },
      el('summary', { text: '设置' }),
      el('div', { class: 'pomo-settings' },
        el('label', {}, '专注', numInput('focus'), '分'),
        el('label', {}, '短休', numInput('short'), '分'),
        el('label', {}, '长休', numInput('long'), '分'),
        el('label', {}, '几轮后长休', el('span', { class: 'hint', text: String(cfg.rounds) })),
        el('label', { class: 'pomo-auto' }, autoChk, '自动开始下一阶段'),
      ));

    win.body.classList.add('app-pomodoro');
    win.body.append(tabs, el('div', { class: 'pomo-stage' }, disp, bar, dots),
      el('div', { class: 'pomo-ctl' }, btnStart, btnReset, btnSkip), statLine, adv);

    /* ---------- 逻辑 ---------- */
    function render() {
      disp.textContent = mmss(left);
      disp.classList.toggle('pomo-running', !!timer);
      bar.firstChild.style.width = `${total ? Math.round(((total - left) / total) * 100) : 0}%`;
      for (const key of Object.keys(tabBtns)) tabBtns[key].classList.toggle('on', key === mode);
      dots.innerHTML = '';
      for (let i = 0; i < cfg.rounds; i++) {
        dots.append(el('span', { class: 'pomo-dot' + (i < cyclePos ? ' done' : '') }));
      }
      statLine.textContent = `今日完成 ${stats.done} 个番茄 · 累计专注 ${stats.minutes} 分钟`;
      win.setTitle(`${mmss(left)} ${MODES[mode].label} — 番茄钟`);
      btnStart.textContent = timer ? '暂停' : left < total ? '继续' : '开始';
    }

    function switchMode(key) {
      mode = key;
      total = cfg[key] * 60;
      left = total;
      stopTick();
      if (autoNext) startTick();
    }

    function complete() {
      stopTick();
      const finished = mode;
      left = 0;
      if (finished === 'focus') {
        cyclePos += 1;
        stats.done += 1;
        stats.minutes += cfg.focus;
        settings.set('pomodoro.stats', stats);
        settings.set('pomodoro.cyclePos', cyclePos % cfg.rounds);
        sound.notify();
        notify.push({ title: '番茄完成！🍅', body: `专注 ${cfg.focus} 分钟结束，休息一下吧。今日第 ${stats.done} 个番茄。`, icon: 'clock', source: '番茄钟' });
        switchMode(cyclePos % cfg.rounds === 0 ? 'long' : 'short');
      } else {
        sound.notify();
        notify.push({ title: '休息结束', body: '准备好回到专注状态了吗？', icon: 'clock', source: '番茄钟' });
        switchMode('focus');
      }
    }

    /* 跳过：只推进阶段，不计入今日统计（否则连点「跳过」就能刷出假番茄） */
    function skip() {
      stopTick();
      if (mode === 'focus') {
        cyclePos += 1;
        settings.set('pomodoro.cyclePos', cyclePos % cfg.rounds);
        switchMode(cyclePos % cfg.rounds === 0 ? 'long' : 'short');
      } else switchMode('focus');
    }

    /* 时间戳驱动：浏览器后台节流时倒计时也不会漂移 */
    function startTick() {
      if (timer) return;
      const endAt = Date.now() + left * 1000;
      timer = setInterval(() => {
        left = Math.max(0, Math.round((endAt - Date.now()) / 1000));
        if (left <= 0) { complete(); return; }
        render();
      }, 250);
      render();
    }
    function stopTick() { if (timer) { clearInterval(timer); timer = null; } render(); }

    btnStart.addEventListener('click', () => { timer ? stopTick() : startTick(); });
    btnReset.addEventListener('click', () => { stopTick(); total = cfg[mode] * 60; left = total; render(); });
    btnSkip.addEventListener('click', () => { skip(); });

    render();
    return {
      destroy() {
        stopTick();
        settings.set('pomodoro.cyclePos', cyclePos % cfg.rounds);
        settings.set('pomodoro.stats', stats);
      },
    };
  },
};
