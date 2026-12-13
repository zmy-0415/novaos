/* 代码工作台 —— AI 内联编辑界面（Ctrl+K）
 * 流程：自然语言指令 → 内联输入条 → 请求 AI → 逐条 diff 卡片确认 → 落到编辑器。
 * 协议见 lib/aiedit.js；修改仍走 session.setDoc/spliceDoc 保住原生撤销栈，路径必须落在项目内。
 */
import { ai } from '../../../system/sdk/ai.js';
import { dirname, el } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';
import { icon } from '../../../system/sdk/icons.js';
import { modal } from '../../../system/sdk/modal.js';
import { notify } from '../../../system/sdk/notify.js';
import { langOf } from '../../editor/highlight.js';
import { parseAiEditReply, resolveProjectPath, applyEditToText, lineDiff } from './aiedit.js';
import { buildAiMessages, projectRel } from './aiprompt.js';

const AI_DIFF_ROWS = 400;

/**
 * @param {object} deps
 * @param {object} deps.view
 * @param {object} deps.session
 * @param {() => string} deps.getRoot
 * @param {(p: string) => Promise<Array>} deps.listDir
 * @param {{close: () => void}} deps.palette
 * @param {() => void} deps.refreshTree
 * @param {() => void} deps.refreshGit
 */
export function createAi({ view, session, getRoot, listDir, palette, refreshTree, refreshGit }) {
  let aiBusy = false;
  let aiCtl = null;
  let aiBar = null;
  let reviewEl = null;

  function close() {
    if (aiCtl) { aiCtl.abort(); aiCtl = null; }
    aiBar?.remove();
    aiBar = null;
  }

  function open() {
    if (reviewEl) return;
    palette.close();   // 命令面板的捕获阶段 Esc 会吞掉按键，先关掉它
    const t = session.activeTab();
    if (!t) return modal.alert({ title: 'AI 编辑', message: '先打开一个文件，再描述要做的修改。' });
    if (!ai.ready()) {
      return modal.alert({ title: '先配置 AI 服务', message: '尚未配置 AI 服务：到 设置 → AI 服务 选择服务商并填入你自己的 API Key（密钥只保存在本机）。' });
    }
    if (aiBar) { aiBar.querySelector('.wb-ai-inp')?.focus(); return; }
    const taEl = view.taEl;
    const hasSel = taEl.selectionEnd > taEl.selectionStart;
    const selLen = taEl.selectionEnd - taEl.selectionStart;
    const inp = el('input', {
      class: 'wb-ai-inp', spellcheck: 'false',
      placeholder: hasSel ? '描述要对选中代码做的修改…' : '描述要对当前文件做的修改…',
    });
    const hint = el('span', { class: 'wb-ai-hint', text: hasSel ? `已选 ${selLen} 字` : '整文件 + 其它打开的文件' });
    const runBtn = el('button', { class: 'btn primary wb-mini wb-ai-run', text: '生成' });
    const cancel = el('button', { class: 'wb-btn wb-mini', text: '取消' });
    aiBar = el('div', { class: 'wb-ai-bar' },
      el('span', { class: 'wb-ai-ic', html: icon('sparkle', 14) }),
      inp, hint, cancel, runBtn);
    view.editWrap.append(aiBar);
    const submit = () => {
      const instruction = inp.value.trim();
      if (!instruction || aiBusy) return;
      runAiEdit(instruction);
    };
    runBtn.addEventListener('click', submit);
    cancel.addEventListener('click', close);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    inp.focus();
  }

  async function runAiEdit(instruction) {
    const t = session.activeTab();
    if (!t || aiBusy) return;
    aiBusy = true;
    const ctl = new AbortController();
    aiCtl = ctl;
    const runBtn = aiBar?.querySelector('.wb-ai-run');
    if (runBtn) { runBtn.disabled = true; runBtn.textContent = '生成中…'; }
    try {
      const taEl = view.taEl;
      const selection = taEl.selectionEnd > taEl.selectionStart ? taEl.value.slice(taEl.selectionStart, taEl.selectionEnd) : '';
      const rootPath = getRoot();
      const payload = buildAiMessages({
        root: rootPath, tab: t, tabs: session.tabs, selection,
        listing: await listDir(rootPath), instruction,
      });
      const r = await ai.chat(payload, {
        stream: false, appId: 'workbench', signal: ctl.signal, temperature: 0.2, maxTokens: 4096,
      });
      const { edits, note } = parseAiEditReply(r.text);
      if (!edits.length) {
        if (r.text.trim()) modal.alert({ title: 'AI 没有给出可应用的修改', message: r.text.slice(0, 1200) });
        else notify.push({ title: 'AI 返回为空', body: '换个说法再试一次。', icon: 'info', source: '代码工作台' });
        return;
      }
      close();
      await showReview(edits, note);
    } catch (e) {
      if (e?.code !== 'AI_ABORTED') modal.alert({ title: 'AI 调用失败', message: String(e?.message || e) });
    } finally {
      aiBusy = false;
      aiCtl = null;
      const bar = aiBar?.querySelector('.wb-ai-run');
      if (bar) { bar.disabled = false; bar.textContent = '生成'; }
    }
  }

  async function showReview(edits, note) {
    reviewEl?.remove();
    const cards = [];
    const projected = new Map();   // 同一文件的多条 edits 按顺序叠加，diff 才对得上
    for (const edit of edits) {
      const incoming = session.resolveIncoming(edit.path);
      const path = resolveProjectPath(getRoot(), incoming);
      if (!path) { cards.push({ edit, error: '路径不在当前项目内，已拒绝' }); continue; }
      const tab = session.tabs.find(x => x.path === path);
      let base = projected.has(path) ? projected.get(path) : (tab ? tab.text : null);
      if (base == null && vfs.exists(path)) {
        try { base = await vfs.read(path); } catch { base = null; }
      }
      const isNew = base == null;
      if (isNew && edit.content == null) { cards.push({ edit, path, error: '文件不存在，且 AI 未给出完整内容' }); continue; }
      const res = applyEditToText(base ?? '', edit);
      if (!res.ok) { cards.push({ edit, path, error: res.error }); continue; }
      if (res.text === (base ?? '')) { cards.push({ edit, path, error: '修改前后内容一致' }); continue; }
      projected.set(path, res.text);
      cards.push({ edit, path, base: base ?? '', next: res.text, isNew });
    }

    let appliedCount = 0;
    const overlay = el('div', { class: 'wb-ai-review', tabindex: '-1' });
    const list = el('div', { class: 'wb-ai-cards' });
    const allBtn = el('button', { class: 'btn primary wb-mini', text: '全部应用（0）' });
    const closeReview = () => {
      document.removeEventListener('keydown', esc, true);
      overlay.remove();
      reviewEl = null;
      if (appliedCount) {
        notify.push({ title: `已应用 ${appliedCount} 处 AI 修改`, body: '改动在编辑器里，记得 Ctrl+S 保存', icon: 'check', source: '代码工作台 · AI' });
      }
      view.taEl.focus();
    };
    const esc = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      closeReview();
    };
    const refreshAll = () => {
      const pending = cards.filter(c => !c.error && !c.done).length;
      allBtn.disabled = pending === 0;
      allBtn.textContent = pending ? `全部应用（${pending}）` : '已全部应用';
    };
    allBtn.addEventListener('click', async () => {
      allBtn.disabled = true;
      for (const card of cards) {
        if (card.error || card.done) continue;
        if (card._btn) { card._btn.disabled = true; card._status.textContent = '应用中…'; }
        const r = await applyCard(card);
        if (r.ok) {
          card.done = true; appliedCount++;
          if (card._btn) { card._btn.textContent = '已应用'; card._status.textContent = ''; }
        } else {
          if (card._btn) card._btn.disabled = false;
          if (card._status) card._status.textContent = r.error || '应用失败';
        }
      }
      refreshAll();
      reviewEl?.focus();
    });

    const head = el('div', { class: 'wb-ai-rhead' },
      el('span', { class: 'wb-ai-rtitle', html: icon('sparkle', 14) + ' AI 修改预览' }),
      el('span', { class: 'wb-ai-note', text: note || `${cards.length} 处修改 · 逐条确认后应用` }),
      el('div', { class: 'wb-grow' }),
      el('button', { class: 'wb-btn wb-mini', text: '关闭', onclick: closeReview }),
      allBtn);

    for (const card of cards) {
      const label = projectRel(getRoot(), card.path || card.edit.path);
      const status = card.error ? null : el('span', { class: 'wb-ai-dstatus' });
      const btn = card.error ? null : el('button', { class: 'btn primary wb-mini', text: '应用' });
      card._btn = btn;
      card._status = status;
      if (btn) {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          status.textContent = '应用中…';
          const r = await applyCard(card);
          if (r.ok) {
            card.done = true; appliedCount++;
            btn.textContent = '已应用';
            status.textContent = '';
          } else {
            btn.disabled = false;
            status.textContent = r.error || '应用失败';
          }
          refreshAll();
          reviewEl?.focus();
        });
      }
      let bodyEl;
      if (card.error) {
        bodyEl = el('div', { class: 'wb-ai-cerr', text: card.error });
      } else {
        const rows = lineDiff(card.base, card.next);
        const shown = rows.slice(0, AI_DIFF_ROWS);
        bodyEl = el('div', { class: 'wb-ai-diff mono' });
        for (const r of shown) {
          bodyEl.append(el('div', { class: 'wb-ai-drow ' + (r.t === '+' ? 'add' : r.t === '-' ? 'del' : 'ctx') },
            el('span', { class: 'wb-ai-dno', text: r.o ?? '' }),
            el('span', { class: 'wb-ai-dsign', text: r.t }),
            el('span', { class: 'wb-ai-dtxt', text: r.s === '' ? ' ' : r.s })));
        }
        if (rows.length > shown.length) {
          bodyEl.append(el('div', { class: 'wb-ai-dmore', text: `… 其余 ${rows.length - shown.length} 行未展开` }));
        }
      }
      list.append(el('div', { class: 'wb-ai-card' + (card.error ? ' err' : '') },
        el('div', { class: 'wb-ai-chead' },
          el('span', { class: 'wb-ai-cpath mono', text: label }),
          card.isNew ? el('span', { class: 'wb-ai-badge', text: '新建' }) : null,
          el('div', { class: 'wb-grow' }),
          status, btn),
        bodyEl));
    }

    overlay.append(head, list);
    view.editWrap.append(overlay);
    reviewEl = overlay;
    document.addEventListener('keydown', esc, true);
    refreshAll();
    overlay.focus();
  }

  /** 应用一张卡：文件不存在则开成新建标签；写回仍走 setDoc/spliceDoc 保留撤销 */
  async function applyCard(card) {
    if (!card || card.error) return { ok: false, error: card?.error || '无效的修改' };
    let idx = session.findTab(card.path);
    if (idx < 0) {
      if (card.isNew) {
        try { await vfs.ensureDir(dirname(card.path)); } catch { /* 目录已存在 */ }
        idx = session.addTab({ path: card.path, text: '', saved: '', lang: langOf(card.path), modified: 0 });
      } else {
        await session.openFile(card.path);
        idx = session.findTab(card.path);
      }
    }
    if (idx < 0) return { ok: false, error: '无法打开文件' };
    session.select(idx);
    const tab = session.tabs[idx];
    if (tab.text !== card.base) {
      /* 生成之后文件被改过：精确替换可重试，整文件重写则拒绝，避免覆盖用户新改动 */
      if (card.edit.content != null) return { ok: false, error: '文件在生成后被修改，请重新生成' };
      const res = applyEditToText(tab.text, card.edit);
      if (!res.ok) return { ok: false, error: '文件已变化：' + res.error };
      if (res.text === tab.text) return { ok: false, error: '文件已变化，应用后内容相同' };
      session.spliceDoc(res.from, res.to, res.insert, res.from + res.insert.length);
    } else if (card.edit.content != null) {
      session.setDoc(card.next, 0, 0);
    } else {
      const at = card.base.indexOf(card.edit.find);
      const repl = String(card.edit.replace ?? '');
      session.spliceDoc(at, at + card.edit.find.length, repl, at + repl.length);
    }
    refreshTree();
    refreshGit();
    return { ok: true };
  }

  function destroy() {
    close();
    reviewEl?.remove();
    reviewEl = null;
  }

  return { open, close, destroy };
}
