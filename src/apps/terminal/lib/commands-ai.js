/* 终端：ai 命令（问答 / 管道 / -f 文件 / --list）
 * 流式输出行与中止句柄由应用层提供：core.appendLiveRow / core.setAiAbort / core.scrollToBottom。 */
import { ai, contextBlock } from '../../../system/sdk/ai.js';
import { el, escapeHtml } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';

export function createAiCommands(core) {
  return {
    ai: {
      desc: 'AI 问答（支持管道与 -f 文件）', usage: 'ai 问题 · cat 文件 | ai 问题 · ai -f 文件 问题 · ai --list',
      async run(a, raw, stdin) {
        let file = null, doList = false;
        const words = [];
        for (let i = 0; i < a.length; i++) {
          if (a[i] === '-f') file = a[++i];
          else if (a[i] === '--list') doList = true;
          else words.push(a[i]);
        }
        if (doList) {
          const rows = ai.list().map(p =>
            `<span class="t-cyan">${escapeHtml(p.id).padEnd(12)}</span><span class="t-dim">${escapeHtml(p.name)} · ${escapeHtml(p.model || '(未配置模型)')}${p.endpoint ? '' : ' · 未配置 endpoint'}</span>`);
          core.print(rows.join('<br>'));
          return;
        }
        if (!ai.ready()) {
          core.print('<span class="t-warn">ai: 尚未配置 AI 服务 —— 到「设置 → AI 服务」选择服务商并填入你的 API Key。</span>');
          return;
        }
        let context = (stdin || '').trim();
        if (file) {
          try { context = (await vfs.read(core.resolvePath(file))).slice(0, 20000); }
          catch (e) { return core.printText(`ai: ${e.message}`); }
        }
        const question = words.join(' ') || (context ? '请总结上面的内容' : '');
        if (!question) return core.printText('用法: ai 问题 · cat 文件 | ai 总结 · ai -f 文件 问题 · ai --list');

        /* 生成中 Ctrl+C 中止（AbortController）；输出走终端彩色行，provider 水印收尾 */
        const ctl = new AbortController();
        core.setAiAbort(ctl);
        const row = el('div', { class: 'term-row term-ai' });
        core.appendLiveRow(row);
        let acc = '';
        let raf = 0;
        try {
          const prompt = context
            ? `${contextBlock({ title: file || 'stdin', content: context })}\n\n用户的问题：${question}`
            : question;
          const r = await ai.chat([{ role: 'user', content: prompt }], {
            appId: 'terminal', signal: ctl.signal,
            onDelta: (d) => {
              acc += d;
              if (!raf) raf = requestAnimationFrame(() => { raf = 0; row.textContent = acc; core.scrollToBottom(); });
            },
          });
          if (raf) { cancelAnimationFrame(raf); raf = 0; row.textContent = acc; }
          core.print(`<span class="t-dim">── ${escapeHtml(ai.active().name)} · ${escapeHtml(r.model)} · ~${r.inTokens + r.outTokens} tokens${r.interrupted ? ' · 已中断，保留部分输出' : ''}</span>`);
        } catch (e) {
          if (e?.code === 'AI_ABORTED') core.print('<span class="t-warn">^C 已中止</span>');
          else core.print(`<span class="t-warn">ai: ${escapeHtml(String(e?.message || e))}</span>`);
        } finally {
          core.setAiAbort(null);
        }
      },
    },
  };
}
