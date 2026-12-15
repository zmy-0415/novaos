/* Modal UI for custom toolchain paths and .ps1/.bat/.cmd loaders. */
import { el } from '../../../system/sdk/dom.js';
import { CUSTOM_KINDS } from './custom.js';

function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
export function createToolchainManager(handlers) {
  const overlay = el('div', { class: 'jr-modal jr-hidden' });
  const card = el('section', { class: 'jr-modal-card' });
  const closeBtn = el('button', { class: 'jr-btn jr-ghost jr-small', text: '关闭' });
  const head = el('div', { class: 'jr-modal-head' }, el('div', { class: 'jr-modal-title', text: '自定义工具链' }), closeBtn);
  const pathKind = el('select', { class: 'jr-select jr-smallsel' });
  for (const k of CUSTOM_KINDS) pathKind.appendChild(el('option', { value: k.id }, k.label));
  const pathInput = el('input', { class: 'jr-input jr-custom-input', placeholder: 'JDK/Node 安装目录、Maven/Gradle 可执行文件或 IDEA 安装目录', spellcheck: 'false' });
  const addPathBtn = el('button', { class: 'jr-btn', text: '添加路径' });
  const appendPath = el('div', { class: 'jr-modal-row' }, pathKind, pathInput, addPathBtn);
  const scriptInput = el('input', { class: 'jr-input jr-custom-input', placeholder: '脚本路径：C:\\...\\toolchains.ps1 或 setup.bat', spellcheck: 'false' });
  const addScriptBtn = el('button', { class: 'jr-btn', text: '加载脚本' });
  const appendScript = el('div', { class: 'jr-modal-row' }, scriptInput, addScriptBtn);
  const pathTitle = el('div', { class: 'jr-custom-title' });
  const scriptTitle = el('div', { class: 'jr-custom-title' });
  const pathList = el('div', { class: 'jr-custom-body' });
  const scriptList = el('div', { class: 'jr-custom-body' });
  const msg = el('div', { class: 'jr-custom-msg' });
  const logBox = el('pre', { class: 'jr-custom-log' });
  const reloadBtn = el('button', { class: 'jr-btn jr-ghost', text: '重新加载脚本' });
  const hint = el('div', { class: 'jr-hint jr-custom-hint' },
    '脚本可以执行 set "JAVA_HOME=..."（PowerShell 用 $env:JAVA_HOME）设置 JAVA_HOME / NODE_HOME / MAVEN_HOME / GRADLE_HOME / IDEA_HOME；或者直接输出 JSON 清单：{"jdks":["C:\\\\jdk"],"nodes":["C:\\\\node"]}。仅支持 .ps1 / .bat / .cmd。');
  const foot = el('div', { class: 'jr-modal-foot' }, hint, reloadBtn);
  const pre = el('div', { class: 'jr-form-title', text: '按路径添加' });
  const post = el('div', { class: 'jr-form-title', text: '按脚本加载（PS1 / BAT / CMD）' });
  card.append(head, pre, appendPath, post, appendScript, pathTitle, pathList, scriptTitle, scriptList, logBox, msg, foot);
  overlay.appendChild(card);

  let busy = false;
  function setMsg(text, cls = '') { msg.textContent = String(text || ''); msg.className = 'jr-custom-msg ' + cls; }
  function open() { overlay.classList.remove('jr-hidden'); }
  function close() { overlay.classList.add('jr-hidden'); }
  function setBusy(v) {
    busy = v;
    for (const b of [addPathBtn, addScriptBtn, reloadBtn]) b.disabled = v;
  }
  function act(fn) {
    if (busy || typeof fn !== 'function') return;
    setBusy(true);
    Promise.resolve().then(fn).then(res => {
      if (res && res.message) setMsg(res.message, res.ok === false ? 'error' : 'ok');
      if (res && res.ok && res.clearInput === 'path') pathInput.value = '';
      if (res && res.ok && res.clearInput === 'script') scriptInput.value = '';
    }).catch(e => setMsg(e?.message || String(e), 'error')).finally(() => setBusy(false));
  }

  function render(custom, logs) {
    const paths = custom?.paths || [], scripts = custom?.scripts || [];
    pathTitle.textContent = `已添加路径（${paths.length}）`;
    scriptTitle.textContent = `已保存脚本（${scripts.length}）`;
    clear(pathList); clear(scriptList);
    if (!paths.length) pathList.appendChild(el('div', { class: 'jr-hint', text: '还没有自定义路径。上面的路径和脚本会在每次刷新环境时重新加载。' }));
    if (!scripts.length) scriptList.appendChild(el('div', { class: 'jr-hint', text: '还没有脚本。' }));
    paths.forEach((p, i) => {
      const del = el('button', { class: 'jr-btn jr-ghost jr-small jr-danger-text', text: '移除' });
      del.addEventListener('click', () => act(() => handlers.onRemovePath(i)));
      pathList.appendChild(el('div', { class: 'jr-custom-row' },
        el('span', { class: 'jr-badge jr-badge-soft', text: (CUSTOM_KINDS.find(k => k.id === p.kind) || {}).label || p.kind }),
        el('span', { class: 'jr-custom-path', title: p.path, text: p.path }), del));
    });
    scripts.forEach((s, i) => {
      const del = el('button', { class: 'jr-btn jr-ghost jr-small jr-danger-text', text: '移除' });
      del.addEventListener('click', () => act(() => handlers.onRemoveScript(i)));
      scriptList.appendChild(el('div', { class: 'jr-custom-row' },
        el('span', { class: 'jr-badge jr-kind-npm', text: 'SCRIPT' }),
        el('span', { class: 'jr-custom-path', title: s.path, text: `${s.name || ''} · ${s.path}` }), del));
    });
    logBox.textContent = (logs || []).slice(-6).join('\n').slice(-5000);
    logBox.hidden = !logBox.textContent;
  }

  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  addPathBtn.addEventListener('click', () => {
    const p = pathInput.value.trim(); if (!p) return setMsg('请输入工具链路径。', 'error');
    act(() => handlers.onAddPath(pathKind.value, p));
  });
  addScriptBtn.addEventListener('click', () => {
    const p = scriptInput.value.trim(); if (!p) return setMsg('请输入脚本文件路径。', 'error');
    act(() => handlers.onAddScript(p));
  });
  reloadBtn.addEventListener('click', () => act(() => handlers.onReload()));
  pathInput.addEventListener('keydown', e => { if (e.key === 'Enter') addPathBtn.click(); });
  scriptInput.addEventListener('keydown', e => { if (e.key === 'Enter') addScriptBtn.click(); });

  return { el: overlay, open, close, render, setMessage: setMsg };
}
