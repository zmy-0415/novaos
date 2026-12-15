import ai from './ai.js';
/* NovaOS 应用：贪吃蛇 —— Canvas / 方向键·WASD / 三档速度 / 暂停 / 最佳纪录 */
import { sound } from '../../system/sdk/audio.js';
import { el } from '../../system/sdk/dom.js';
import { notify } from '../../system/sdk/notify.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';





useStyle(import.meta.url);

const N = 21;      // 网格 21×21
const CELL = 20;
const SPEEDS = { slow: { label: '慢速', ms: 165 }, mid: { label: '中速', ms: 105 }, fast: { label: '快速', ms: 70 } };

export default {
  ai,
  id: 'snake',
  title: '贪吃蛇',
  width: 500, height: 570,
  resizable: false,

  setup(ctx) {
    const { win } = ctx;
    let speed = 'mid';
    let snake = [], dir = null, nextDir = null, food = null;
    let score = 0, alive = false, paused = false;
    let timer = null;

    const cv = el('canvas', { width: N * CELL, height: N * CELL, class: 'snake-canvas' });
    const g = cv.getContext('2d');
    const scoreEl = el('span', { class: 'snake-score mono', text: '0' });
    const bestEl = el('span', { class: 'mono snake-best', text: '—' });
    const overStats = el('div', { class: 'snake-stats' });
    const overlay = el('div', { class: 'snake-overlay' },
      el('div', { class: 'snake-panel card' },
        el('div', { class: 'snake-title', text: '方向键 / WASD 移动 · 空格暂停' }),
        overStats,
        el('button', { class: 'btn primary lg', text: '开始游戏', onclick: startGame }),
      ));
    overlay.hidden = false;

    const diffBar = el('div', { class: 'seg' });
    const speedBtns = {};
    for (const [id, s] of Object.entries(SPEEDS)) {
      const b = el('button', {
        class: id === speed ? 'on' : '', text: s.label,
        onclick: () => {
          speed = id;
          /* 同步选中态：否则高亮永远停在初始速度上 */
          for (const [k, btn] of Object.entries(speedBtns)) btn.classList.toggle('on', k === id);
          updateBestLabel(); startGame();
        },
      });
      speedBtns[id] = b;
      diffBar.append(b);
    }

    win.body.classList.add('app-snake');
    win.body.append(
      el('div', { class: 'snake-top row' },
        diffBar, el('span', { class: 'grow' }),
        el('span', { class: 'hint', text: '得分' }), scoreEl,
        el('span', { class: 'hint', style: { marginLeft: '10px' }, text: '最佳' }), bestEl,
      ),
      el('div', { class: 'snake-wrap' }, cv, overlay),
    );

    function spawnFood() {
      do {
        food = { x: Math.floor(Math.random() * N), y: Math.floor(Math.random() * N) };
      } while (snake.some(s => s.x === food.x && s.y === food.y));
    }

    function reset() {
      snake = [{ x: 10, y: 10 }, { x: 9, y: 10 }, { x: 8, y: 10 }];
      dir = { x: 1, y: 0 };
      nextDir = dir;
      score = 0;
      scoreEl.textContent = '0';
      alive = true;
      paused = false;
      spawnFood();
      draw();
    }
    function startGame() {
      overlay.hidden = true;
      reset();
      if (timer) clearInterval(timer);
      timer = setInterval(tick, SPEEDS[speed].ms);
    }

    function tick() {
      if (!alive || paused) return;
      dir = nextDir;
      const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
      if (head.x < 0 || head.y < 0 || head.x >= N || head.y >= N) { die(); return; }
      const willEat = head.x === food.x && head.y === food.y;
      /* 不吃食物时尾格会腾出，追尾判定排除当前尾节点，避免误死 */
      const body = willEat ? snake : snake.slice(0, -1);
      if (body.some(s => s.x === head.x && s.y === head.y)) { die(); return; }
      snake.unshift(head);
      if (head.x === food.x && head.y === food.y) {
        score += 10;
        scoreEl.textContent = String(score);
        spawnFood();
        sound.click();
      } else {
        snake.pop();
      }
      draw();
    }

    function draw() {
      g.fillStyle = '#10141a';
      g.fillRect(0, 0, cv.width, cv.height);
      g.strokeStyle = 'rgba(255,255,255,.045)';
      g.lineWidth = 1;
      for (let i = 1; i < N; i++) {
        g.beginPath(); g.moveTo(i * CELL, 0); g.lineTo(i * CELL, cv.height); g.stroke();
        g.beginPath(); g.moveTo(0, i * CELL); g.lineTo(cv.width, i * CELL); g.stroke();
      }
      if (food) {
        g.fillStyle = '#e5484d';
        g.beginPath();
        g.arc(food.x * CELL + CELL / 2, food.y * CELL + CELL / 2, CELL / 2 - 2, 0, Math.PI * 2);
        g.fill();
      }
      snake.forEach((s, i) => {
        g.fillStyle = i === 0 ? '#4cc2ff' : `rgba(76,194,255,${Math.max(.3, .9 - i * .03)})`;
        g.beginPath();
        g.roundRect ? g.roundRect(s.x * CELL + 2, s.y * CELL + 2, CELL - 4, CELL - 4, 5)
          : g.rect(s.x * CELL + 2, s.y * CELL + 2, CELL - 4, CELL - 4);
        g.fill();
      });
      if (paused && alive) {
        g.fillStyle = 'rgba(0,0,0,.55)';
        g.fillRect(0, 0, cv.width, cv.height);
        g.fillStyle = '#fff';
        g.font = '16px system-ui';
        g.textAlign = 'center';
        g.fillText('已暂停 · 按空格继续', cv.width / 2, cv.height / 2);
      }
    }

    function die() {
      alive = false;
      if (timer) { clearInterval(timer); timer = null; }
      const bests = settings.get('snakeBest', {});
      let isNew = false;
      if (!bests[speed] || score > bests[speed]) {
        bests[speed] = score;
        settings.set('snakeBest', bests);
        isNew = true;
        notify.push({ title: '🎉 新纪录', body: `${SPEEDS_LABEL[speed]} ${score} 分`, icon: 'default', source: '贪吃蛇' });
      }
      updateBestLabel();
      overlay.hidden = false;
      overlay.querySelector('.snake-title').textContent = isNew ? '🎉 新纪录！' : '游戏结束';
      overlay.querySelector('.btn').textContent = '再来一局';
      overStats.innerHTML = '';
      overStats.append(
        el('div', { class: 'snake-stat' }, el('b', { text: String(score) }), el('span', { class: 'hint', text: '本局得分' })),
        el('div', { class: 'snake-stat' }, el('b', { text: String(bests[speed] || 0) }), el('span', { class: 'hint', text: SPEEDS_LABEL[speed] + '最佳' })),
        el('div', { class: 'snake-stat' }, el('b', { text: String(snake.length) }), el('span', { class: 'hint', text: '蛇身长度' })),
      );
      sound.error();
    }
    const SPEEDS_LABEL = { slow: '慢速', mid: '中速', fast: '快速' };
    function updateBestLabel() {
      const b = settings.get('snakeBest', {})[speed];
      bestEl.textContent = b ? String(b) : '—';
    }

    win.body.addEventListener('keydown', e => {
      const k = e.key.toLowerCase();
      const dirs = {
        arrowup: { x: 0, y: -1 }, w: { x: 0, y: -1 },
        arrowdown: { x: 0, y: 1 }, s: { x: 0, y: 1 },
        arrowleft: { x: -1, y: 0 }, a: { x: -1, y: 0 },
        arrowright: { x: 1, y: 0 }, d: { x: 1, y: 0 },
      };
      if (dirs[k]) {
        e.preventDefault();
        if (!alive) return;
        if (dirs[k].x !== -dir.x || dirs[k].y !== -dir.y) nextDir = dirs[k];
      } else if (e.key === ' ') {
        e.preventDefault();
        if (!alive) return;
        paused = !paused;
        draw();
      }
    });

    updateBestLabel();
    reset();
    return { destroy() { if (timer) clearInterval(timer); } };
  },
};
