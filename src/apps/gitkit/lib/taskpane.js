/* NovaOS Git 工作台 —— 任务页签视图（脚本列表 / 常用命令 / 运行条 / 控制台）
 *
 * 只做 DOM 与渲染：任务的启动、输出轮询、中止由应用层的 runInTasks 负责，
 * 这里通过 api.run / api.stop / api.setPill 回调，并把控制台写入能力暴露给应用层。
 */
import { el } from '../../../system/sdk/dom.js';
import { icon } from '../../../system/sdk/icons.js';
import { settings } from '../../../system/sdk/settings.js';
import { RENDER_CAP } from './ops.js';

/** 任务页签：左侧 package.json scripts + 常用命令 + 提交后自动运行，右侧运行条与控制台 */
export function createTasksView(api) {
  const pane = el('div', { class: 'gk-pane', 'data-tab': '任务' });
  const side = el('div', { class: 'gk-tk-side' });
  const consoleEl = el('pre', { class: 'gk-console mono' });
  const input = el('input', { class: 'input gk-tk-input', type: 'text', placeholder: '自定义命令，如 npm run dev / pnpm build / git log --oneline -5' });
  const btnRun = el('button', { class: 'btn primary', text: '运行' });
  const btnStop = el('button', { class: 'btn danger', text: '中止', disabled: 'disabled' });
  const hist = el('div', { class: 'gk-tk-hist hint' });
  pane.append(el('div', { class: 'gk-tk-split' },
    side,
    el('div', { class: 'gk-tk-main' },
      el('div', { class: 'gk-tk-runbar' }, input, btnRun, btnStop),
      el('div', { class: 'gk-tk-conwrap' }, consoleEl),
      hist)));

  btnRun.addEventListener('click', () => {
    const cmd = input.value.trim();
    if (cmd) api.run(cmd, cmd.split(' ').slice(0, 3).join(' '));
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); btnRun.click(); } });
  btnStop.addEventListener('click', () => api.stop());

  /** 追加一行控制台输出（超出上限后丢最早的行），并滚到底部 */
  function line(text, cls = '') {
    const node = el('div', { class: 'gk-cline' + (cls ? ' ' + cls : ''), text });
    consoleEl.append(node);
    while (consoleEl.children.length > RENDER_CAP) consoleEl.firstChild.remove();
    const wrap = consoleEl.parentElement;
    if (wrap) wrap.scrollTop = wrap.scrollHeight;
    return node;
  }

  function setStopEnabled(on) {
    if (on) btnStop.removeAttribute('disabled');
    else btnStop.setAttribute('disabled', 'disabled');
  }

  function setHistory(text) { hist.textContent = text; }

  /** r 来自 ops.readScripts：{ ok, name, scripts, error }；整块侧栏按当前设置重建 */
  function renderScripts(r) {
    side.innerHTML = '';
    side.append(el('div', { class: 'gk-side-title', text: 'package.json scripts' }));
    if (!r.ok) {
      side.append(el('div', { class: 'hint', text: r.error === '文件为空' ? '仓库根目录没有 package.json。' : 'package.json 解析失败：' + r.error }));
    } else {
      if (!r.scripts.length) side.append(el('div', { class: 'hint', text: `${r.name || 'package.json'} 里没有 scripts。` }));
      for (const s of r.scripts) {
        side.append(el('button', {
          class: 'gk-script', title: s.command,
          onclick: () => api.run(`npm run ${s.name}`, `npm run ${s.name}`),
        }, el('span', { class: 'gk-script-name', text: s.name }), el('span', { class: 'gk-script-cmd hint', text: s.command })));
      }
    }
    const presets = settings.get('gitkit.tasks', []) || [];
    side.append(el('div', { class: 'gk-side-title', text: '常用命令' }));
    const pbox = el('div', { class: 'gk-presets' });
    const renderPresets = () => {
      pbox.innerHTML = '';
      if (!presets.length) pbox.append(el('div', { class: 'hint', text: '（在运行条里点「存为常用」把当前命令加进来）' }));
      for (const p of presets) {
        pbox.append(el('div', { class: 'gk-preset' },
          el('button', { class: 'gk-preset-run', text: p.label || p.cmd, title: p.cmd, onclick: () => api.run(p.cmd, p.label || p.cmd) }),
          el('button', {
            class: 'gk-preset-x', html: icon('x', 11), title: '移除',
            onclick: () => { presets.splice(presets.indexOf(p), 1); settings.set('gitkit.tasks', presets); renderPresets(); },
          })));
      }
    };
    renderPresets();
    side.append(pbox);
    side.append(el('button', {
      class: 'btn sm gk-preset-add', text: '存为常用',
      onclick: () => {
        const cmd = input.value.trim();
        if (!cmd) return api.setPill('先输入要保存的命令');
        if (presets.some(p => p.cmd === cmd)) return api.setPill('已在常用里');
        presets.push({ cmd, label: cmd.split(' ')[0] === 'npm' ? cmd.split(' ').slice(0, 3).join(' ') : cmd.split(' ')[0] });
        settings.set('gitkit.tasks', presets);
        renderPresets();
      },
    }));

    /* 提交后自动运行（留空 = 关闭）：测试失败会显示在任务控制台 */
    side.append(el('div', { class: 'gk-side-title', text: '提交后自动运行' }));
    const pcInp = el('input', { class: 'input mono', placeholder: '如 npm test（留空关闭）', value: settings.get('gitkit.postCommitTest', '') });
    pcInp.addEventListener('change', () => settings.set('gitkit.postCommitTest', pcInp.value.trim()));
    side.append(pcInp);
  }

  return { pane, line, setStopEnabled, setHistory, renderScripts };
}
