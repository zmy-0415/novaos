/* 开发者工具箱：Websocket 客户端 */
import { el, inp, ta, row, btn, hint } from '../ui.js';

export default {
  id: 'websocket',
  name: 'Websocket',
  setup(box) {
    const urlIn = inp({ placeholder: 'wss://echo.websocket.org', value: 'wss://echo.websocket.org', class: 'mono grow' });
    const sendIn = inp({ placeholder: '要发送的消息…', class: 'grow' });
    const log = el('pre', { class: 'dev-out-pre', text: '（消息日志）' });
    const status = el('div', { class: 'hint', text: '未连接' });
    let ws = null;

    const addLog = (dir, text) => {
      const time = new Date().toTimeString().slice(0, 8);
      const line = `[${time}] ${dir} ${text}`;
      log.textContent = (log.textContent === '（消息日志）' ? '' : log.textContent + '\n') + line;
      log.scrollTop = log.scrollHeight;
    };
    const setStatus = (t, cls) => { status.textContent = t; status.className = 'hint ' + (cls || ''); };

    const connect = () => {
      disconnect();
      const url = urlIn.value.trim();
      if (!/^wss?:\/\//i.test(url)) { setStatus('⚠ URL 须以 ws:// 或 wss:// 开头', 'err'); return; }
      try {
        ws = new WebSocket(url);
      } catch (e) { setStatus('⚠ ' + e.message, 'err'); return; }
      setStatus('连接中…');
      ws.onopen = () => { setStatus('✓ 已连接', 'ok'); addLog('→', 'CONNECT ' + url); };
      ws.onmessage = (ev) => addLog('↓', typeof ev.data === 'string' ? ev.data : '[binary ' + (ev.data.size ?? '?') + 'B]');
      ws.onerror = () => setStatus('✗ 连接错误', 'err');
      ws.onclose = (ev) => { setStatus('已关闭（code ' + ev.code + '）'); addLog('×', 'CLOSE ' + ev.code); ws = null; };
    };
    const disconnect = () => {
      if (ws) { try { ws.close(); } catch { /* ignore */ } ws = null; }
    };
    const send = () => {
      if (!ws || ws.readyState !== 1) { setStatus('⚠ 未连接', 'err'); return; }
      const text = sendIn.value;
      if (text === '') return;
      ws.send(text);
      addLog('↑', text);
    };
    sendIn.addEventListener('keydown', e => { if (e.key === 'Enter') send(); });

    box.append(
      hint('Websocket 客户端 · 连接 / 发送 / 消息日志'),
      row(urlIn, btn('连接', true, connect), btn('断开', false, disconnect)),
      row(sendIn, btn('发送', false, send)),
      status,
      log,
    );
    return { destroy: disconnect };
  },
};