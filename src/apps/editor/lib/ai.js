/* 文本编辑器 AI 能力：改写/翻译（diff 确认）、续写、解释与上下文钩子
 * 这里集中处理 AI 调用；编辑器 app.js 只负责文档标签与界面。
 */
import { ai, contextBlock } from '../../../system/sdk/ai.js';
import { ipc } from '../../../system/sdk/bus.js';
import { basename, el } from '../../../system/sdk/dom.js';
import { modal } from '../../../system/sdk/modal.js';
import { notify } from '../../../system/sdk/notify.js';
import { lineDiff } from './diff.js';

const AI_MAX_CHARS = 20000;

/**
 * @param {object} opts
 * @param {HTMLTextAreaElement} opts.area
 * @param {() => string|null} opts.getPath
 * @param {() => void} opts.bump 程序化改缓冲区后同步标题/行号/高亮
 */
export function createEditorAi({ area, getPath, bump }) {
  let aiBusy = false;
  const pathOf = () => getPath() || '';
  const titleOf = () => (pathOf() ? basename(pathOf()) : '未命名');

  function aiGuide() {
    modal.alert({ title: '先配置 AI 服务', message: '尚未配置 AI 服务：到 设置 → AI 服务 选择服务商并填入你自己的 API Key（密钥只保存在本机）。' });
  }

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
      area.scrollTop = area.scrollHeight;
    };
    try {
      const r = await ai.chat([
        { role: 'system', content: '你是编辑器续写助手。直接输出续写的正文：不要解释、不要重复已有内容、不要代码围栏；与上文语言和风格保持一致。' },
        { role: 'user', content: `${contextBlock({ title: titleOf(), content: before })}\n\n请从上述正文结尾处自然续写一段（120 字以内）。` },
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
        action: () => {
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

  function aiExplain() {
    const sel = area.value.slice(area.selectionStart, area.selectionEnd);
    const ctx = {
      kind: 'file',
      title: titleOf(),
      path: pathOf(),
      selection: sel || '',
      content: sel ? '' : area.value.slice(0, AI_MAX_CHARS),
    };
    ipc.emit('shell/toggle-ai', { ask: sel ? '请解释选中的这段内容' : '请解释当前文件的内容', ctx });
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

  function aiRunTranslate() {
    const sel = area.value.slice(area.selectionStart, area.selectionEnd);
    const cjk = (sel.match(/[\u4e00-\u9fff]/g) || []).length;
    const instr = cjk * 2 >= sel.length
      ? 'Translate the following text into natural English. Output only the translation.'
      : '请把下面的文本翻译成通顺的中文，只输出译文。';
    aiRun(instr);
  }

  function menuItems(hasSel) {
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

  function context() {
    const sel = area.value.slice(area.selectionStart, area.selectionEnd);
    return {
      kind: 'file',
      title: titleOf(),
      path: pathOf(),
      selection: sel || '',
      content: area.value.slice(0, AI_MAX_CHARS),
    };
  }

  return { menuItems, context };
}
