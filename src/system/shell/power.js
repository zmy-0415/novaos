/* NovaOS Shell：电源管理 —— 锁屏 / 注销 / 重启 / 关机 / BSOD 彩蛋 */
import { el } from '../sdk/dom.js';
import { ipc } from '../../kernel/bus.js';
import { processMgr } from '../../kernel/process.js';
import { vfs } from '../services/fs.js';
import { sound } from '../../driver/audio.web.js';
import { Login } from './login.js';

export const power = {
  init() {
    ipc.on('sys/session', ({ action }) => {
      if (action === 'lock') this.lock();
      else if (action === 'logout') this.logout();
      else if (action === 'restart') this.restart();
      else if (action === 'shutdown') this.shutdown();
      else if (action === 'bsod') this.bsod();
    });
  },

  lock() {
    /* 已在登录/锁屏画面（含开机首次登录）时不重建：
       重建会顶掉 main.js 正在 await 的登录 Promise，导致引导链中断白屏 */
    const scr = document.getElementById('lock-screen');
    if (scr && !scr.hidden) return;
    sound.lock();
    Login.show({ mode: 'lock' });
  },

  async logout() {
    sound.lock();
    /* AI 会话级状态先清：确认记忆作废 + 生成中的请求中止（密钥在 settings 里，
       随用户切换天然隔离——访客语义见 services/ai.js 的 endSession） */
    try { (await import('../services/ai.js')).ai.endSession(); } catch { /* AI 服务不可用忽略 */ }
    for (const p of processMgr.list()) processMgr.kill(p.pid);
    await vfs.flush().catch(() => {});
    Login.show({ mode: 'login' });
  },

  async restart() {
    await vfs.flush().catch(() => {});
    setTimeout(() => location.reload(), 250);
  },

  shutdown() {
    vfs.flush().catch(() => {});
    const scr = document.getElementById('power-screen');
    scr.hidden = false;
    scr.classList.remove('bsod');
    scr.innerHTML = '';
    scr.append(el('div', { class: 'power-screen' }, el('div', { class: 'power-msg', text: '正在关机…' })));
    setTimeout(() => {
      scr.innerHTML = '';
      scr.append(el('div', { class: 'power-screen' },
        el('div', { class: 'power-icon', html: '⏻' }),
        el('div', { class: 'power-msg', text: '系统已关闭' }),
        el('div', { class: 'power-sub', text: '现在可以安全地关闭此浏览器标签页' }),
        el('button', { class: 'btn primary', text: '重新开机', onclick: () => location.reload() }),
      ));
      scr.classList.add('off');
    }, 1200);
  },

  bsod() {
    const scr = document.getElementById('power-screen');
    scr.hidden = false;
    scr.classList.add('bsod');
    scr.innerHTML = '';
    scr.append(el('div', { class: 'bsod-wrap' },
      el('div', { class: 'bsod-face', text: ':(' }),
      el('div', { class: 'bsod-line', text: 'NovaOS 遇到问题，需要重新启动。我们只收集部分错误信息，然后为你重新启动。' }),
      el('div', { class: 'bsod-pct', text: '0% 完成' }),
      el('div', { class: 'bsod-code mono', text: '停止代码: NOVA_SHELL_TERMINATED' }),
    ));
    sound.bsod();
    let p = 0;
    const timer = setInterval(() => {
      p = Math.min(100, p + Math.ceil(Math.random() * 9));
      const el2 = scr.querySelector('.bsod-pct');
      if (el2) el2.textContent = `${p}% 完成`;
      if (p >= 100) { clearInterval(timer); setTimeout(() => location.reload(), 900); }
    }, 280);
    scr.onclick = () => { clearInterval(timer); location.reload(); };
  },
};
