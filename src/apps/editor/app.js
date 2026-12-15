/* NovaOS 应用：文本编辑器 —— 行号 / 语法高亮 / 查找替换 / 未保存保护 / 打开保存 / AI 子菜单 */
import { ai, contextBlock } from '../../system/sdk/ai.js';
import { ipc } from '../../system/sdk/bus.js';
import { el, basename } from '../../system/sdk/dom.js';
import { fmtTime } from '../../system/sdk/env.js';
import { pickFile as pickTextFile } from '../../system/sdk/filepicker.js';
import { vfs } from '../../system/sdk/fs.js';
import { history } from '../../system/sdk/history.js';
import { icon } from '../../system/sdk/icons.js';
import { showMenu } from '../../system/sdk/menu.js';
import { modal } from '../../system/sdk/modal.js';
import { notify } from '../../system/sdk/notify.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';







import { highlight, langOf, langLabel } from './highlight.js';





useStyle(import.meta.url);

const AI_MAX_CHARS = 20000;   // 发送给模型的文本上限

/* 行级 LCS diff：返回 [{ t: ' '|'-'|'+', s }] */
export function lineDiff(oldText, newText) {
  const a = String(oldText).split('\n');
  const b = String(newText).split('\n');
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const rows = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { rows.push({ t: ' ', s: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { rows.push({ t: '-', s: a[i] }); i++; }
    else { rows.push({ t: '+', s: b[j] }); j++; }
  }
  while (i < n) rows.push({ t: '-', s: a[i++] });
  while (j < m) rows.push({ t: '+', s: b[j++] });
  return rows;
}

export default {
  id: 'editor',
  title: '文本编辑器',
  width: 780, height: 540,

  setup(ctx) {
    const { win, args, ipc } = ctx;
    let path = args?.path || null;
    let dirty = false;

    /* ---------- DOM ---------- */
    win.body.classList.add('app-editor');
    const gutter = el('div', { class: 'ed-gutter mono' });
    const area = el('textarea', { class: 'ed-area mono', spellcheck: 'false', placeholder: '开始输入…' });
    area.setAttribute('wrap', 'off');   // 关闭软换行：高亮层与输入层的行列才能严格对齐
    const hl = el('pre', { class: 'ed-hl mono', 'aria-hidden': 'true' });
    const scroller = el('div', { class: 'ed-wrap' }, gutter, area);

    const btnNew = el('button', { class: 'ed-btn', title: '新建', html: icon('file', 15) });
    const btnOpen = el('button', { class: 'ed-btn', title: '打开', html: icon('folder', 15) });
    const btnSave = el('button', { class: 'ed-btn', title: '保存 (Ctrl+S)', html: icon('save', 15) });
    const btnSaveAs = el('button', { class: 'ed-btn ed-wide', text: '另存为' });
    const btnFind = el('button', { class: 'ed-btn ed-wide', text: '查找' });
    const toolbar = el('div', { class: 'ed-toolbar' }, btnNew, btnOpen, btnSave, btnSaveAs, btnFind,
      el('span', { class: 'grow' }));

    const findInput = el('input', { class: 'input', placeholder: '查找', style: { width: '150px' } });
    const repInput = el('input', { class: 'input', placeholder: '替换为', style: { width: '150px' } });
    const findBar = el('div', { class: 'ed-find', hidden: true },
      findInput, repInput,
      el('button', { class: 'btn', text: '下一个', onclick: findNext }),
      el('button', { class: 'btn', text: '替换', onclick: replaceOne }),
      el('button', { class: 'btn', text: '全部替换', onclick: replaceAll }),
      el('button', {
        class: 'btn', title: '关闭 (Esc)', html: icon('chrome-close', 10),
        onclick: () => { findBar.hidden = true; area.focus(); },
      }),
    );

    const status = el('div', { class: 'ed-status' });
    win.body.append(toolbar, findBar, el('div', { class: 'ed-body' }, gutter, hl, area), status);

    /* ---------- 语法高亮 ---------- */
    let lang = langOf(path || '');
    const langTag = el('span', { class: 'ed-lang' });
    function renderHl() {
      hl.innerHTML = highlight(area.value, lang) + '\n';
      langTag.textContent = langLabel(lang);
    }
    function setPath(p) { path = p; lang = langOf(p || ''); }

    /* ---------- 状态 ---------- */
    const title = () => `${dirty ? '• ' : ''}${path ? basename(path) : '未命名'} - 文本编辑器`;
    const syncTitle = () => win.setTitle(title());

    function updateGutter() {
      const n = area.value.split('\n').length;
      gutter.innerHTML = Array.from({ length: n }, (_, i) => `<div>${i + 1}</div>`).join('');
      gutter.scrollTop = area.scrollTop;
    }
    function updateStatus() {
      const pos = area.value.slice(0, area.selectionStart);
      const ln = pos.split('\n').length;
      const col = pos.length - pos.lastIndexOf('\n');
      const st = vfs.stat(path)?.modified || Date.now();
      status.innerHTML = '';
      status.append(
        el('span', { text: `Ln ${ln}, Col ${col}` }),
        el('span', { text: `${area.value.length} 字符` }),
        langTag,
        path
          ? el('span', { class: 'ed-path', title: path, text: `${path} · ${fmtTime(st)}` })
          : el('span', { class: 'ed-path', text: '未保存' }),
      );
    }

    /* 程序化修改缓冲区（setRangeText / value 赋值）不会触发 input 事件，
       必须手动同步标题/行号栏/状态栏/高亮层——否则透明 textarea 底下的高亮层
       停留在旧内容，屏幕显示与真实缓冲区脱节 */
    const bump = () => { dirty = true; syncTitle(); updateGutter(); updateStatus(); renderHl(); };

    area.addEventListener('input', bump);
    area.addEventListener('scroll', () => { gutter.scrollTop = area.scrollTop; hl.scrollTop = area.scrollTop; hl.scrollLeft = area.scrollLeft; });
    area.addEventListener('keyup', updateStatus);
    area.addEventListener('click', updateStatus);

    /* 右键：编辑操作 */
    area.addEventListener('contextmenu', e => {
      e.preventDefault();
      const hasSel = area.value.slice(area.selectionStart, area.selectionEnd).length > 0;
      showMenu(e.clientX, e.clientY, [
        { label: '剪切', icon: 'scissors', shortcut: 'Ctrl+X', disabled: !hasSel, action: async () => {
          try { await navigator.clipboard.writeText(area.value.slice(area.selectionStart, area.selectionEnd)); } catch { /* 剪贴板不可用 */ }
          area.setRangeText('', area.selectionStart, area.selectionEnd, 'end');
          bump();
        } },
        { label: '复制', icon: 'copy', shortcut: 'Ctrl+C', disabled: !hasSel, action: async () => {
          try { await navigator.clipboard.writeText(area.value.slice(area.selectionStart, area.selectionEnd)); } catch { /* 忽略 */ }
        } },
        { label: '粘贴', icon: 'clipboard', shortcut: 'Ctrl+V', action: async () => {
          try {
            const t = await navigator.clipboard.readText();
            area.setRangeText(t, area.selectionStart, area.selectionEnd, 'end');
            bump();
          } catch { /* 权限拒绝时静默 */ }
        } },
        { label: '全选', icon: 'grid', shortcut: 'Ctrl+A', action: () => area.select() },
        { sep: true },
        { label: 'AI', icon: 'sparkle', submenu: aiMenuItems(hasSel) },
      ]);
    });
    area.addEventListener('keydown', e => {
      if (e.ctrlKey && (e.key === 's' || e.key === 'S')) { e.preventDefault(); save(); }
      else if (e.ctrlKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); findBar.hidden = false; findInput.focus(); }
      else if (e.key === 'Tab') {
        e.preventDefault();
        const s = area.selectionStart, epos = area.selectionEnd;
        area.setRangeText('    ', s, epos, 'end');
        bump();
      }
    });

    /* ---------- AI 集成（docs/ai-design.md §6.1） ----------
     * 原则：改写/替换一律先 diff 确认再落地；未配置 key 时入口引导去设置。 */
    let aiBusy = false;

    function aiGuide() {
      modal.alert({ title: '先配置 AI 服务', message: '尚未配置 AI 服务：到 设置 → AI 服务 选择服务商并填入你自己的 API Key（密钥只保存在本机）。' });
    }

    /** 行级 diff 确认卡：+绿 −红，确认后才应用到缓冲区 */
    function showDiffConfirm({ title, original, updated }) {
      return new Promise(resolve => {
        modal.open((card, close) => {
          const rows = lineDiff(original, updated);
          const list = el('div', { class: 'ed-diff mono' });
          for (const r of rows) {
            list.append(el('div', { class: `ed-diff-row ${r.t === '+' ? 'add' : r.t === '-' ? 'del' : 'ctx'}` },
              el('span', { class: 'ed-diff-sign', text: r.t }),
              el('span', { class: 'ed-diff-txt', text: r.s })));
          }
          card.append(
            el('h3', { text: title || 'AI 修改预览' }),
            el('div', { class: 'hint', style: { marginBottom: '8px' }, text: '+ 将写入的内容 · − 将被替换的内容。确认前不会改动文件。' }),
            list,
            el('div', { class: 'modal-btns' },
              el('button', { class: 'btn', text: '放弃', onclick: () => close(false) }),
              el('button', { class: 'btn primary', text: '应用到文本', onclick: () => close(true) })),
          );
        }).then(ok => resolve(!!ok));
      });
    }

    /* 改写 / 翻译 / 自定义指令 共用执行体见 aiRun（AI 输出 → diff 确认 → 应用，绝不静默改写） */

    /* 续写：取光标前约 2000 字作上下文，流式打字插入；完成后可撤销本次插入 */
    async function aiContinue() {
      if (aiBusy) return;
      if (!ai.ready()) { aiGuide(); return; }
      const pos = area.selectionStart;
      const before = area.value.slice(Math.max(0, pos - 2000), pos);
      if (!before.trim()) { modal.alert({ title: '续写', message: '光标前没有可参考的内容，先写一点再续写。' }); return; }
      aiBusy = true;
      const ctl = new AbortController();
      const snap = { value: area.value, start: pos, end: area.selectionEnd };
      let insertAt = pos;
      let pending = '';
      let raf = 0;
      const paint = () => {
        raf = 0;
        if (!pending) return;
        area.setRangeText(pending, insertAt, insertAt, 'end');
        insertAt += pending.length;
        pending = '';
        bump();
        area.setSelectionRange(insertAt, insertAt);
        area.scrollTop = area.scrollHeight;   // 跟随流式光标
      };
      try {
        const r = await ai.chat([
          { role: 'system', content: '你是编辑器续写助手。直接输出续写的正文：不要解释、不要重复已有内容、不要代码围栏；与上文语言和风格保持一致。' },
          { role: 'user', content: `${contextBlock({ title: path ? basename(path) : '未命名', content: before })}\n\n请从上述正文结尾处自然续写一段（120 字以内）。` },
        ], {
          appId: 'editor', signal: ctl.signal,
          onDelta: (delta) => {
            pending += delta;
            if (!raf) raf = requestAnimationFrame(paint);
          },
        });
        if (raf) { cancelAnimationFrame(raf); paint(); }
        notify.push({
          title: '续写完成',
          body: r.interrupted ? '连接中断，已保留部分插入' : `已插入约 ${r.text.length} 字`,
          icon: 'sparkle', source: '编辑器 · AI',
          action: () => {   // 撤销本次插入（不依赖原生 undo）
            area.value = snap.value;
            area.setSelectionRange(snap.start, snap.end);
            bump();
            area.focus();
          },
        });
      } catch (e) {
        if (e?.code !== 'AI_ABORTED') modal.alert({ title: 'AI 调用失败', message: String(e?.message || e) });
      } finally {
        aiBusy = false;
      }
    }

    /* 解释这段：带选区/全文上下文打开 AI 侧边栏提问，不改动文本 */
    function aiExplain() {
      const sel = area.value.slice(area.selectionStart, area.selectionEnd);
      const ctx = {
        kind: 'file',
        title: path ? basename(path) : '未命名',
        path: path || '',
        selection: sel || '',
        content: sel ? '' : area.value.slice(0, AI_MAX_CHARS),
      };
      ipc.emit('shell/toggle-ai', { ask: sel ? '请解释选中的这段内容' : '请解释当前文件的内容', ctx });
    }

    function aiMenuItems(hasSel) {
      if (!ai.ready()) {
        return [{ label: 'AI 未配置 — 去设置…', icon: 'gear', action: aiGuide }];
      }
      return [
        { label: '改写润色', icon: 'pencil', disabled: !hasSel || aiBusy, action: () => aiRun('请改写润色下面的文本：保持原意与语言，表达更通顺专业，只输出改写结果。') },
        { label: '翻译（中 ↔ 英）', icon: 'globe', disabled: !hasSel || aiBusy, action: () => aiRunTranslate() },
        { label: '续写', icon: 'chev-r', disabled: aiBusy, action: aiContinue },
        { label: '解释这段', icon: 'info', action: aiExplain },
        { label: '自定义指令…', icon: 'sliders', disabled: aiBusy, action: async () => {
          const cmd = await modal.prompt({ title: '自定义 AI 指令', label: '对选中文本执行什么操作？', value: '' });
          if (!cmd || !cmd.trim()) return;
          aiRun(cmd.trim());
        } },
      ];
    }

    function aiRunTranslate() {
      const sel = area.value.slice(area.selectionStart, area.selectionEnd);
      const cjk = (sel.match(/[\u4e00-\u9fff]/g) || []).length;
      const instr = cjk * 2 >= sel.length
        ? 'Translate the following text into natural English. Output only the translation.'
        : '请把下面的文本翻译成通顺的中文，只输出译文。';
      aiRun(instr);
    }

    async function aiRun(instruction) {
      if (aiBusy) return;
      if (!ai.ready()) { aiGuide(); return; }
      const original = area.value.slice(area.selectionStart, area.selectionEnd);
      if (!original) return;
      aiBusy = true;
      try {
        const r = await ai.chat([
          { role: 'system', content: '你是 NovaOS 编辑器助手。只输出处理后的正文本身，不要任何解释，不要代码围栏。' },
          { role: 'user', content: `${instruction}\n\n<context>${original}</context>` },
        ], { stream: false, appId: 'editor', temperature: 0.4 });
        const ok = await showDiffConfirm({ title: 'AI 修改预览', original, updated: r.text.trim() });
        if (ok) {
          area.setRangeText(r.text.trim(), area.selectionStart, area.selectionEnd, 'end');
          bump();
          area.focus();
        }
      } catch (e) {
        modal.alert({ title: 'AI 调用失败', message: String(e?.message || e) });
      } finally {
        aiBusy = false;
      }
    }

    /* ---------- 文件操作 ---------- */
    async function load() {
      if (!path) return;
      try {
        area.value = await vfs.read(path);
        dirty = false;
        syncTitle(); updateGutter(); updateStatus(); renderHl();
      } catch (e) {
        modal.alert({ title: '打开失败', message: e.message });
      }
    }
    async function save() {
      if (!path) return saveAs();
      try {
        await vfs.write(path, area.value);
        await history.record(path, area.value);
        dirty = false;
        syncTitle(); updateStatus();
        return true;
      } catch (e) { modal.alert({ title: '保存失败', message: e.message }); return false; }
    }
    async function saveAs() {
      const def = `${users.homeOf()}/文档/未命名.txt`;
      const p = await modal.prompt({ title: '另存为', label: '保存路径', value: path || def, okText: '保存' });
      if (!p) return false;
      try {
        await vfs.write(p, area.value);
        await history.record(p, area.value);
        setPath(p);
        dirty = false;
        syncTitle(); updateStatus(); renderHl();
        return true;
      } catch (e) { modal.alert({ title: '保存失败', message: e.message }); return false; }
    }
    async function pickFile() {
      /* 统一文件选择器：最近文件 + 目录浏览 + 可编辑路径，空目录也能换地方找 */
      return pickTextFile({
        title: '打开文件',
        accept: ['text/', 'txt', 'md', 'markdown', 'json', 'js', 'mjs', 'css', 'html', 'htm', 'csv', 'log', 'ini', 'xml', 'yml', 'yaml'],
        startDir: `${users.homeOf()}/文档`,
      });
    }

    btnNew.addEventListener('click', async () => {
      if (dirty && !await modal.confirm({ title: '新建', message: '当前内容未保存，确定放弃并新建？', danger: true })) return;
      area.value = ''; setPath(null); dirty = false;
      syncTitle(); updateGutter(); updateStatus(); renderHl();
    });
    btnOpen.addEventListener('click', async () => {
      if (dirty && !await modal.confirm({ title: '打开', message: '当前内容未保存，确定放弃？', danger: true })) return;
      const p = await pickFile();
      if (p) { setPath(p); await load(); }
    });
    btnSave.addEventListener('click', save);
    btnSaveAs.addEventListener('click', saveAs);
    btnFind.addEventListener('click', () => { findBar.hidden = !findBar.hidden; if (!findBar.hidden) findInput.focus(); });

    /* ---------- 查找替换 ---------- */
    function findNext() {
      const q = findInput.value;
      if (!q) return;
      const start = area.selectionEnd;
      let idx = area.value.indexOf(q, start);
      if (idx < 0) idx = area.value.indexOf(q);
      if (idx < 0) return;
      area.focus();
      area.setSelectionRange(idx, idx + q.length);
      const lineH = 21;
      area.scrollTop = Math.max(0, area.value.slice(0, idx).split('\n').length - 5) * lineH;
    }
    function replaceOne() {
      const q = findInput.value, r = repInput.value;
      if (!q) return;
      const sel = area.value.slice(area.selectionStart, area.selectionEnd);
      if (sel === q) {
        area.setRangeText(r, area.selectionStart, area.selectionEnd, 'end');
        bump();
      }
      findNext();
    }
    function replaceAll() {
      const q = findInput.value, r = repInput.value;
      if (!q) return;
      area.value = area.value.split(q).join(r);
      bump();
    }
    for (const inp of [findInput, repInput]) {
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') { findNext(); return; }
        if (e.key === 'Escape') { findBar.hidden = true; area.focus(); }
      });
    }

    /* ---------- 关闭保护 ---------- */
    const onCloseRequest = async () => {
      if (!dirty) return false;
      const saveFirst = await modal.confirm({
        title: '未保存的更改',
        message: `“${path ? basename(path) : '未命名'}” 有未保存的修改，是否保存后关闭？`,
        okText: '保存并关闭',
        cancelText: '放弃修改',
      });
      if (saveFirst) return !(await save());
      return false;
    };

    /* 初始化 */
    if (path) load();
    renderHl();
    syncTitle(); updateGutter(); updateStatus();
    setTimeout(() => area.focus(), 120);

    /* aiContext：AI 侧边栏经 WM 向焦点应用查询的上下文钩子（docs/ai-design.md §5） */
    function aiContext() {
      const sel = area.value.slice(area.selectionStart, area.selectionEnd);
      return {
        kind: 'file',
        title: path ? basename(path) : '未命名',
        path: path || '',
        selection: sel || '',
        content: area.value.slice(0, AI_MAX_CHARS),
      };
    }

    /* onCloseRequest 必须在 api 对象上（process.kill 链读取 ctx.api.onCloseRequest） */
    return { destroy() {}, onCloseRequest, aiContext };
  },
};
