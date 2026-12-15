/* NovaOS Shell：登录 / 锁屏（同一画面，两种模式） */
import { el } from '../sdk/dom.js';
import { icon, avatarSvg } from '../sdk/icons.js';
import { users } from '../services/users.js';
import { settings } from '../services/settings.js';
import { wallpaperStyle, wallpaperTone } from './wallpapers.js';
import { sound } from '../../driver/audio.web.js';
import { ipc } from '../../kernel/bus.js';

let _resolve = null;
let _pending = null;      // 当前登录/锁屏画面的 Promise（重入保护用）
let _clockTimer = null;

export const Login = {
  show({ mode = 'login' } = {}) {
    /* 重入保护：已有未完成的登录/锁屏流程时直接返回同一 Promise。
       否则 _resolve 会被覆盖，main.js 引导里 await 的 Promise 永远无人 resolve，
       登录成功后桌面环境不会初始化（整页白屏，只能刷新）。 */
    if (_pending) return _pending;
    _pending = new Promise(resolve => {
      _resolve = resolve;
      const scr = document.getElementById('lock-screen');
      scr.hidden = false;
      scr.dataset.mode = mode;
      scr.classList.remove('fade');
      scr.innerHTML = '';
      scr.style.background = wallpaperStyle(settings.all());
      scr.dataset.tone = wallpaperTone(settings.all());
      scr.append(buildUI(mode));
      setTimeout(() => scr.querySelector('input')?.focus(), 80);
    });
    return _pending;
  },

  finish(user) {
    const prev = users.currentUser();
    users.setCurrent(user);
    /* 用户切换（注销后换人登录）：通知桌面/开始菜单刷新各自缓存的用户信息 */
    if (!prev || prev.id !== user.id) ipc.emit('sys/user-changed', user);
    sound.unlock();
    const scr = document.getElementById('lock-screen');
    scr.classList.add('fade');
    clearInterval(_clockTimer);
    setTimeout(() => {
      scr.classList.remove('fade');
      scr.hidden = true;
      scr.innerHTML = '';
    }, 380);
    const r = _resolve; _resolve = null; _pending = null;
    r?.(user);
  },
};

function buildUI(mode) {
  const list = users.list();
  const current = users.currentUser();
  const pending = current && list.some(u => u.id === current.id) ? current : list[0];

  /* 时钟 */
  const time = el('div', { class: 'lc-time' });
  const date = el('div', { class: 'lc-date' });
  const tick = () => {
    const d = new Date();
    time.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const wd = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][d.getDay()];
    date.textContent = `${d.getMonth() + 1}月${d.getDate()}日 ${wd}`;
  };
  tick();
  clearInterval(_clockTimer);
  _clockTimer = setInterval(tick, 1000);

  const err = el('div', { class: 'lc-err' });
  const passWrap = el('div', { class: 'lc-pass' });
  const card = el('div', { class: 'lc-card' }, passWrap);

  const tryLogin = async (user, pass) => {
    const ok = await users.verify(user.name, pass);
    if (ok) return Login.finish(ok);
    err.textContent = '密码不正确，请重试';
    sound.error();
    card.classList.add('shake');
    setTimeout(() => { card.classList.remove('shake'); err.textContent = ''; }, 1500);
  };

  const buildCard = (user) => {
    passWrap.innerHTML = '';
    passWrap.append(
      el('div', { class: 'lc-username', text: user.name }),
      el('div', { class: 'lc-pass-row' },
        el('input', { class: 'input lc-input', type: 'password', placeholder: '密码（未设密码直接回车）' }),
        el('button', { class: 'lc-go', title: '登录', html: icon('chev-r', 16) }),
      ),
    );
    const input = passWrap.querySelector('input');
    const go = passWrap.querySelector('.lc-go');
    const submit = () => tryLogin(user, input.value);
    go.addEventListener('click', submit);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  };
  buildCard(pending);

  const avatarRow = el('div', { class: 'lc-avatars' });
  for (const u of list) {
    avatarRow.append(el('button', {
      class: 'lc-avatar' + (u.id === pending.id ? ' on' : ''),
      'data-uid': u.id,
      title: u.name,
      html: avatarSvg(u.name, u.avatarHue, 76),
      onclick: () => {
        avatarRow.querySelectorAll('.lc-avatar').forEach(a => a.classList.toggle('on', a.dataset.uid === u.id));
        err.textContent = '';
        buildCard(u);
        setTimeout(() => passWrap.querySelector('input')?.focus(), 40);
      },
    }));
  }

  const bottom = el('div', { class: 'lc-bottom' },
    el('div', { class: 'lc-hint', text: mode === 'lock' ? '已锁定 · 解锁以继续' : 'NovaOS · 请登录以继续' }),
    el('div', { class: 'lc-power' },
      el('button', { class: 'lc-pbtn', title: '重启', html: icon('refresh', 16), onclick: () => ipc.emit('sys/session', { action: 'restart' }) }),
      el('button', { class: 'lc-pbtn', title: '关机', html: icon('power', 16), onclick: () => ipc.emit('sys/session', { action: 'shutdown' }) }),
    ),
  );

  return el('div', { class: 'lock-wrap' },
    el('div', { class: 'lc-top' }, time, date),
    el('div', { class: 'lc-mid' }, avatarRow, el('div', { class: 'lc-panel' }, card, err)),
    bottom,
  );
}
