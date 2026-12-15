import ai from './ai.js';
/* NovaOS 应用：扫雷 —— 三档难度 / 首击安全 / 计时 / 最佳纪录 */
import { sound } from '../../system/sdk/audio.js';
import { el } from '../../system/sdk/dom.js';
import { notify } from '../../system/sdk/notify.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';





useStyle(import.meta.url);

const DIFFS = {
  easy: { label: '初级', w: 9, h: 9, m: 10, cell: 32 },
  mid: { label: '中级', w: 16, h: 16, m: 40, cell: 28 },
  hard: { label: '高级', w: 24, h: 16, m: 99, cell: 24 },
};

export default {
  ai,
  id: 'minesweeper',
  title: '扫雷',
  width: 640, height: 640,

  setup(ctx) {
    const { win } = ctx;
    let diff = 'easy';
    let cols = 0, rows = 0, mines = 0;
    let grid = [];
    let openedCount = 0;
    let over = false;
    let placed = false;
    let t0 = 0;
    let timer = null;

    const mineLabel = el('span', { class: 'ms-counter mono', text: '010' });
    const faceBtn = el('button', { class: 'ms-face', title: '重新开始' });
    const timeLabel = el('span', { class: 'ms-counter mono', text: '000' });
    const bestEl = el('div', { class: 'hint', text: '' });
    const board = el('div', { class: 'ms-board' });
    const banner = el('div', { class: 'ms-banner', hidden: true });

    const diffBar = el('div', { class: 'seg ms-diffs' });
    const diffBtns = {};
    for (const [id, d] of Object.entries(DIFFS)) {
      const b = el('button', {
        class: id === diff ? 'on' : '', text: d.label,
        onclick: () => {
          diff = id;
          /* 同步选中态：否则高亮永远停在初始难度上 */
          for (const [k, btn] of Object.entries(diffBtns)) btn.classList.toggle('on', k === id);
          start();
        },
      });
      diffBtns[id] = b;
      diffBar.append(b);
    }

    win.body.classList.add('app-mines');
    win.body.append(
      el('div', { class: 'ms-top row' }, diffBar, el('span', { class: 'grow' }), bestEl),
      el('div', { class: 'ms-panel' },
        el('div', { class: 'ms-hud row' }, mineLabel, faceBtn, timeLabel),
        el('div', { class: 'ms-wrap' }, board, banner),
      ),
    );

    const around = (i) => {
      const x = i % cols, y = Math.floor(i / cols);
      const out = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < cols && ny < rows) out.push(ny * cols + nx);
      }
      return out;
    };

    function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }

    function start() {
      const d = DIFFS[diff];
      cols = d.w; rows = d.h; mines = d.m;
      grid = Array.from({ length: cols * rows }, () => ({ mine: false, open: false, flag: false, boom: false, n: 0 }));
      openedCount = 0; over = false; placed = false;
      stopTimer();
      faceBtn.textContent = '🙂';
      timeLabel.textContent = '000';
      board.style.gridTemplateColumns = `repeat(${cols}, ${d.cell}px)`;
      board.style.setProperty('--ms-cell', d.cell + 'px');
      banner.hidden = true;
      renderBest();
      render();
    }

    function placeMines(exclude) {
      const banned = new Set([exclude, ...around(exclude)]);
      let n = 0;
      while (n < mines) {
        const i = Math.floor(Math.random() * grid.length);
        if (grid[i].mine || banned.has(i)) continue;
        grid[i].mine = true;
        n++;
      }
      for (let i = 0; i < grid.length; i++) grid[i].n = around(i).filter(j => grid[j].mine).length;
      placed = true;
      t0 = Date.now();
      timer = setInterval(() => {
        timeLabel.textContent = String(Math.min(999, Math.floor((Date.now() - t0) / 1000))).padStart(3, '0');
      }, 250);
    }

    function render() {
      board.innerHTML = '';
      for (let i = 0; i < grid.length; i++) {
        const c = grid[i];
        if (c.open) {
          board.append(el('div', {
            class: `ms-cell open${c.boom ? ' boom' : c.n ? ` n${c.n}` : ''}`,
            text: c.mine ? '💥' : (c.n || ''),
          }));
        } else {
          board.append(el('div', { class: 'ms-cell' + (c.flag ? ' flag' : ''), text: c.flag ? '🚩' : '' }));
        }
      }
      mineLabel.textContent = String(Math.max(0, mines - grid.filter(c => c.flag && !c.open).length)).padStart(3, '0');
    }

    function reveal(startIdx) {
      const stack = [startIdx];
      while (stack.length) {
        const i = stack.pop();
        const c = grid[i];
        if (!c || c.open || c.flag) continue;
        c.open = true;
        if (c.mine) { c.boom = true; lose(); return; }
        openedCount++;
        if (c.n === 0) for (const j of around(i)) stack.push(j);
      }
      if (openedCount === cols * rows - mines) onWin();
    }

    function lose() {
      over = true;
      stopTimer();
      grid.forEach(c => { if (c.mine) c.open = true; });
      faceBtn.textContent = '😵';
      sound.error();
      showBanner('💥 踩雷了', `用时 ${Math.floor((Date.now() - t0) / 1000)} 秒 · 点笑脸再来一局`, false);
      render();
    }
    function onWin() {
      over = true;
      stopTimer();
      faceBtn.textContent = '😎';
      const sec = Math.floor((Date.now() - t0) / 1000);
      const bests = settings.get('msBest', {});
      if (!bests[diff] || sec < bests[diff]) {
        bests[diff] = sec;
        settings.set('msBest', bests);
        notify.push({ title: '🎉 新纪录', body: `${DIFFS[diff].label} ${sec} 秒完成`, icon: 'default', source: '扫雷' });
      }
      renderBest();
      sound.notify();
      showBanner('😎 扫雷成功', `${DIFFS[diff].label} · ${sec} 秒完成${bests[diff] === sec ? ' · 新纪录！' : ''}`, true);
      render();
    }
    function showBanner(title, sub, win) {
      banner.hidden = false;
      banner.className = 'ms-banner ' + (win ? 'win' : 'lose');
      banner.innerHTML = '';
      banner.append(
        el('div', { class: 'ms-banner-t', text: title }),
        el('div', { class: 'ms-banner-d', text: sub }),
        el('button', { class: 'btn sm', text: '再来一局', onclick: start }),
      );
    }
    function renderBest() {
      const b = settings.get('msBest', {})[diff];
      bestEl.textContent = b ? `最佳纪录 ${b} 秒` : '';
    }

    board.addEventListener('click', e => {
      const cell = e.target.closest('.ms-cell');
      if (!cell || over) return;
      const i = [...board.children].indexOf(cell);
      if (i < 0 || grid[i].flag || grid[i].open) return;
      if (!placed) placeMines(i);
      reveal(i);
      render();
    });
    board.addEventListener('contextmenu', e => {
      const cell = e.target.closest('.ms-cell');
      if (!cell || over) return;
      e.preventDefault();
      const i = [...board.children].indexOf(cell);
      if (i < 0 || grid[i].open) return;
      grid[i].flag = !grid[i].flag;
      render();
    });
    faceBtn.addEventListener('click', start);

    start();
    return { destroy() { stopTimer(); } };
  },
};
