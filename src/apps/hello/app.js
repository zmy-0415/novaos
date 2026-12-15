import ai from './ai.js';
/* NovaOS 应用模板：Hello —— 新应用开发的活骨架，照着改即可。
 * 演示：窗口 DOM 构建、args 传参、设置持久化、系统通知、VFS 读写、事件监听、清理。
 */
import { el } from '../../system/sdk/dom.js';
import { vfs } from '../../system/sdk/fs.js';
import { notify } from '../../system/sdk/notify.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';






useStyle(import.meta.url);

export default {
  ai,
  id: 'hello',
  title: 'Hello 示例',
  width: 420, height: 320,
  resizable: true,
  singleton: true,          // 再次启动时聚焦已有窗口而不是开新窗口

  /**
   * setup 是应用的唯一入口。
   * ctx = { pid, args, win, ipc }：
   *   - args：启动参数，如 registry.launch('hello', { name: '小明' })
   *   - win ：窗口对象，win.body 是你的内容区
   *   - ipc ：受管事件总线（进程退出自动退订，优先用它）
   * 返回 { destroy, onCloseRequest? } 负责清理。
   */
  setup(ctx) {
    const { win, args } = ctx;

    /* ---- 1. 用 el() 构建 DOM（无框架，纯函数式辅助） ---- */
    const greeting = el('div', { class: 'hello-greet', text: `你好，${args.name || 'NovaOS'}！` });

    const counterBtn = el('button', { class: 'btn', text: '点我 +1' });
    const counterVal = el('span', { class: 'mono', text: '0' });
    let count = settings.get('hello.count', 0);        // 设置持久化：重启后数字还在
    counterVal.textContent = String(count);
    counterBtn.addEventListener('click', () => {
      settings.set('hello.count', ++count);
      counterVal.textContent = String(count);
      if (count % 10 === 0) notify.push({ title: 'Hello 示例', body: `已经点了 ${count} 次！`, icon: 'app', source: 'Hello' });
    });

    const input = el('input', { class: 'hello-input', placeholder: `输入内容，保存到 ${users.homeOf()}/文档` });
    const saveBtn = el('button', { class: 'btn primary', text: '保存到文件系统' });
    const fileLine = el('div', { class: 'hint', text: '' });
    saveBtn.addEventListener('click', async () => {
      if (!input.value.trim()) return;
      const dir = `${users.homeOf()}/文档`;
      await vfs.ensureDir(dir);                    // 关键：写文件前先确保父目录存在（write 不会自动创建）
      const path = `${dir}/Hello 保存.txt`;
      await vfs.write(path, input.value);
      fileLine.textContent = `已保存：${path}`;
    });

    /* 监听文件系统变化：别的应用改了我们的文件时自动刷新（进程退出自动退订） */
    ctx.ipc.on('sys/vfs-change', ({ type, path }) => {
      if (type === 'write' && path?.endsWith('Hello 保存.txt')) fileLine.textContent = `（检测到外部修改）${path}`;
    });

    win.body.classList.add('app-hello');
    win.body.append(
      greeting,
      el('div', { class: 'hello-row' }, counterBtn, counterVal),
      el('div', { class: 'hello-row' }, input, saveBtn),
      fileLine,
    );

    /* ---- 2. 生命周期 ---- */
    return {
      destroy() { /* ctx.ipc 已自动退订；这里只清理手动 addEventListener 的全局监听 */ },
      async onCloseRequest() { return false; /* 返回 true 可拦截关闭（如有未保存内容） */ },
    };
  },
};
