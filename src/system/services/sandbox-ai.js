/* NovaOS 沙箱 —— 应用级 AI 方法桥（host 侧）
 *
 * 从 sandbox-host.js 拆出：等待 guest 的 setup() 完成（started），
 * 把 AI 面板的 app_call 转成 ai-call 消息发进 iframe，再把 ai-ret 还原。
 * 方法清单在注册时由 sandbox-probe 采集；handler 代码永远不离开沙箱 realm。
 */
import { AI_CALL_TIMEOUT, cloneable } from './sandbox-protocol.js';

/** 给新 SandboxHost 装配 AI 桥状态。 */
export function initSandboxAi(host) {
  host._started = false;
  host._startError = null;
  host._startWaiters = [];
  host._aiSeq = 0;
  host._aiPending = new Map();
}

export function onSandboxStarted(host) {
  host._started = true;
  host._startError = null;
  settleStart(host);
}

export function onSandboxError(host, err) {
  host._startError = err;
  settleStart(host, err);
}

export function onSandboxAiRet(host, msg) {
  const w = host._aiPending.get(msg.id);
  if (!w) return;
  host._aiPending.delete(msg.id);
  clearTimeout(w.timer);
  if (msg.ok) w.resolve(msg.v);
  else w.reject(new Error(String(msg.error || '应用 AI 方法执行失败').slice(0, 500)));
}

function settleStart(host, err = null) {
  const waiters = host._startWaiters.splice(0);
  for (const w of waiters) {
    clearTimeout(w.timer);
    if (err) w.reject(err); else w.resolve();
  }
}

/** 等 guest 的 setup() 完成：launch 返回后马上 app_call 也不会撞上「尚未 started」。 */
function waitStarted(host, timeoutMs = AI_CALL_TIMEOUT) {
  if (host._started) return Promise.resolve();
  if (host._startError) return Promise.reject(host._startError);
  if (host.closed) return Promise.reject(new Error('应用已关闭'));
  return new Promise((resolve, reject) => {
    const w = { resolve, reject, timer: 0 };
    w.timer = setTimeout(() => {
      const i = host._startWaiters.indexOf(w);
      if (i >= 0) host._startWaiters.splice(i, 1);
      reject(new Error('应用启动超时'));
    }, timeoutMs);
    host._startWaiters.push(w);
  });
}

/** 调用沙箱应用在 default export 的 ai.methods.<name>.handler（在 iframe 内执行）。 */
export async function callSandboxAiMethod(host, method, args = {}) {
  if (host.closed) throw new Error('应用已关闭');
  const name = String(method || '');
  const methods = host.app?.ai?.methods;
  if (!methods || !Object.prototype.hasOwnProperty.call(methods, name)) {
    throw new Error(`应用未声明 AI 方法：${name}`);
  }
  await waitStarted(host);
  if (host.closed) throw new Error('应用已关闭');
  const id = `ai${++host._aiSeq}`;
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      host._aiPending.delete(id);
      reject(new Error(`AI 方法执行超时：${name}`));
    }, AI_CALL_TIMEOUT);
    host._aiPending.set(id, { resolve, reject, timer });
    try {
      host.post({ k: 'ai-call', id, method: name, args: cloneable(args ?? {}) });
    } catch (e) {
      clearTimeout(timer);
      host._aiPending.delete(id);
      reject(e);
    }
  });
}

/** dispose 时拒绝失去所属窗口的 AI 调用，避免 Promise 永远悬着。 */
export function disposeSandboxAi(host) {
  const gone = new Error('应用已关闭');
  settleStart(host, gone);
  for (const w of host._aiPending.values()) { clearTimeout(w.timer); w.reject(gone); }
  host._aiPending.clear();
}
