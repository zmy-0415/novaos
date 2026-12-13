/* NovaOS 服务 —— 运行期异常收集
 *
 * 以前未捕获错误只写 console（boot 屏那次显示在桌面出现后就再也看不到了）。
 * 这里把异常落到一个真实文件 /system/logs/runtime.log，logview 打开即可用
 * file:line 链接跳回工作台——"页面报错 → 定位到代码"这条链才闭得上。
 */
import { vfs } from './fs.js';
import { ipc } from '../../kernel/bus.js';
import { notify } from './notify.js';

export const LOG_PATH = '/system/logs/runtime.log';
const MAX_LINES = 400;          // 内存环形缓冲
const MAX_BYTES = 256 * 1024;   // 落盘上限，超了截尾
const DEDUPE_MS = 30_000;

const stamp = () => new Date().toISOString().replace('T', ' ').slice(5, 19);

class CrashLog {
  entries = [];       // { at, source, message, where, count }
  _recent = new Map(); // signature → { at, entry }
  _writeTimer = null;
  _installed = false;

  /** 记录一条异常；同一签名在 DEDUPE_MS 内合并计数，不刷屏 */
  record(message, { source = 'system', stack = '', toast = true } = {}) {
    const msg = String(message || '未知错误').slice(0, 500);
    const where = this._firstFrame(stack);
    const sig = `${source}|${msg}|${where}`;
    const last = this._recent.get(sig);
    if (last && Date.now() - last.at < DEDUPE_MS) {
      last.entry.count++;
      last.at = Date.now();
      this._scheduleWrite();
      return last.entry;
    }
    const entry = { at: Date.now(), source, message: msg, where, count: 1 };
    this.entries.push(entry);
    if (this.entries.length > MAX_LINES) this.entries.splice(0, this.entries.length - MAX_LINES);
    this._recent.set(sig, { at: Date.now(), entry });
    this._scheduleWrite();
    ipc.emit('sys/error', entry);
    if (toast) {
      notify.push({
        title: entry.count > 1 ? `系统异常（重复 ${entry.count} 次）` : '系统异常',
        body: `${msg}${where ? `\n${where}` : ''}`,
        icon: 'alert', source: '错误收集', timeout: 9000,
        action: () => import('./fileops.js').then(m => m.openPath(LOG_PATH)).catch(() => { }),
      });
    }
    return entry;
  }

  /** 从堆栈里挑第一条"像本项目源码"的帧，输出 src/x/y.js:123（去掉协议与主机端口） */
  _firstFrame(stack) {
    const lines = String(stack || '').split('\n');
    const hit = lines.find(l => /src\/[\w./-]+\.js:\d+/.test(l)) || lines[1] || '';
    const cleaned = hit.replace(/https?:\/\/[^/\s]+\//g, '');
    const m = cleaned.match(/([\w./-]+\.js):(\d+)/);
    return m ? `${m[1]}:${m[2]}` : hit.trim().slice(0, 160);
  }

  text() {
    return this.entries.map(e =>
      `${stamp()} [${e.source}] ${e.message}${e.where ? ` @ ${e.where}` : ''}${e.count > 1 ? ` (x${e.count})` : ''}`,
    ).join('\n');
  }

  tail(n = 50) { return this.entries.slice(-n); }
  clear() { this.entries = []; this._recent.clear(); this._write(true); }

  _scheduleWrite() {
    clearTimeout(this._writeTimer);
    this._writeTimer = setTimeout(() => this._write(), 800);
  }

  async _write(force = false) {
    clearTimeout(this._writeTimer);
    if (!force && !this.entries.length) return;
    try {
      await vfs.ensureDir('/system/logs');
      const prev = force ? '' : (await vfs.read(LOG_PATH).catch(() => '')).slice(-MAX_BYTES / 2);
      let body = (prev ? prev.replace(/^[^\n]*\n/, '') + '\n' : '') + this.text();
      if (body.length > MAX_BYTES) body = body.slice(-MAX_BYTES);
      await vfs.write(LOG_PATH, body + '\n');
      if (force) this.entries = [];
    } catch (e) {
      console.warn('[crashlog] 落盘失败', e);   // 日志本身失败不能再抛异常，否则死循环
    }
  }

  /** 接管全局异常：boot 屏仍可显示致命错误（由调用方传 onFatal） */
  install(onFatal) {
    if (this._installed || typeof window === 'undefined') return this;
    this._installed = true;
    window.addEventListener('error', (e) => {
      this.record(`未捕获错误: ${e.message}`, { source: 'window', stack: e.error?.stack });
      onFatal?.(`未捕获错误: ${e.message}\n${e.filename || ''}:${e.lineno || ''}`);
    });
    window.addEventListener('unhandledrejection', (e) => {
      const reason = e.reason;
      this.record(`Promise 异常: ${String(reason?.message || reason)}`, { source: 'promise', stack: reason?.stack });
      onFatal?.(`Promise 异常: ${String(reason?.stack || reason)}`);
    });
    /* 关页面前尽力落盘（异常记录不该只活在内存里） */
    window.addEventListener('pagehide', () => { this._writeTimer && clearTimeout(this._writeTimer); this._write(); });
    return this;
  }
}

export const crashlog = new CrashLog();
