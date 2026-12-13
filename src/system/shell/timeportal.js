/* NovaOS 外壳 —— 时光机：「以前的版本」查看与恢复
 * 两个来源合并展示（新→旧）：
 *   · 单文件历史（services/history.js）：每次保存记一版，粒度最细；
 *   · 全量快照（services/backup.js）：整盘定期快照，找回"保存之前"的版本。
 * 恢复 = 把历史内容写回原路径（history.restore 会先记下当前内容，不会丢版）。
 */
import { el } from '../sdk/dom.js';
import { modal } from '../sdk/modal.js';
import { vfs } from '../services/fs.js';
import { versionsOf } from '../services/backup.js';
import { history } from '../services/history.js';

const p2 = (x) => String(x).padStart(2, '0');
const fmtTime = (d) => d ? `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}` : '未知时间';

/** 在「以前的版本」对话框中展示某路径的历史版本；可预览与恢复 */
export function showVersionHistory(vfsPath) {
  modal.open(async (card, close) => {
    card.append(el('h3', { text: '以前的版本' }),
      el('div', { class: 'modal-msg hint', text: vfsPath }),
      el('div', { class: 'hint', text: '正在扫描历史…' }));

    const [fine, snaps] = await Promise.all([
      history.list(vfsPath).catch(() => []),
      versionsOf(vfsPath).catch(() => []),
    ]);
    const versions = [
      ...fine.map(h => ({ time: new Date(h.t), content: h.content ?? '', source: h.source || '保存', id: h.id })),
      ...snaps.map(s => ({ time: s.time, content: s.node.content ?? '', source: '快照', id: null })),
    ].sort((a, b) => (b.time?.getTime() || 0) - (a.time?.getTime() || 0));

    card.innerHTML = '';
    if (!versions.length) {
      card.append(
        el('h3', { text: '以前的版本' }),
        el('div', { class: 'modal-msg hint', text: `${vfsPath}\n\n还没有这个文件的历史版本。在编辑器里保存一次即会记录；整盘快照按「设置 → 系统」中的策略自动生成。` }),
        el('div', { class: 'modal-btns' }, el('button', { class: 'btn primary', text: '关闭', onclick: () => close(false) })),
      );
      return;
    }

    const listEl = el('div', { class: 'tp-list' });
    const preEl = el('pre', { class: 'tp-preview', text: '（选择一个版本查看内容）' });
    const btnRestore = el('button', { class: 'btn primary', text: '恢复此版本', disabled: true });
    let picked = null;

    for (const v of versions) {
      const row = el('button', { class: 'tp-row' },
        el('span', { class: 'tp-time', text: fmtTime(v.time) }),
        el('span', { class: 'tp-size hint', text: `${v.source} · ${(v.content || '').length} 字符` }),
      );
      row.addEventListener('click', () => {
        listEl.querySelectorAll('.tp-row.on').forEach(x => x.classList.remove('on'));
        row.classList.add('on');
        picked = v;
        btnRestore.disabled = false;
        const c = v.content;
        preEl.textContent = c.length > 4000 ? c.slice(0, 4000) + `\n…（共 ${c.length} 字符，恢复后查看全文）` : c;
      });
      listEl.append(row);
    }

    btnRestore.addEventListener('click', async () => {
      if (!picked) return;
      const exists = vfs.exists(vfsPath);
      const ok = await modal.confirm({
        title: '恢复此版本',
        message: exists
          ? `将用 ${fmtTime(picked.time)} 的内容覆盖当前文件：\n${vfsPath}\n（当前内容会先存为「恢复前」一版）`
          : `文件当前已不存在，将恢复到原位置：\n${vfsPath}`,
        okText: '恢复', danger: exists,
      });
      if (!ok) return;
      try {
        if (picked.id != null) await history.restore(vfsPath, picked.id);
        else {
          /* 快照版本：同样先把当前内容记进单文件历史，再写回 */
          const cur = await vfs.read(vfsPath).catch(() => null);
          if (typeof cur === 'string' && cur !== picked.content) await history.record(vfsPath, cur, { source: '恢复前' });
          await vfs.write(vfsPath, picked.content);
          await history.record(vfsPath, picked.content, { source: '恢复' });
        }
        close(true);
        modal.alert({ title: '已恢复', message: `已将 ${fmtTime(picked.time)} 的版本写回：\n${vfsPath}` });
      } catch (e) {
        modal.alert({ title: '恢复失败', message: e.message });
      }
    });

    card.append(
      el('h3', { text: '以前的版本' }),
      el('div', { class: 'modal-msg hint', text: vfsPath }),
      listEl,
      el('div', { class: 'hint', text: '预览' }),
      preEl,
      el('div', { class: 'modal-btns' },
        el('button', { class: 'btn', text: '关闭', onclick: () => close(false) }),
        btnRestore,
      ),
    );
  });
}
