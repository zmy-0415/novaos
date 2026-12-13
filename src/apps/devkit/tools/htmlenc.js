/* 开发者工具箱：Html编码 —— HTML 实体转义/反转义 */
import { ta, btn, head, hint, copy, seg, outTA, row } from '../ui.js';

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0',
};

export function escapeHtmlText(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function unescapeHtmlText(s) {
  return String(s).replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (whole, body) => {
    if (body.charAt(0) === '#') {
      const hex = body.charAt(1) === 'x' || body.charAt(1) === 'X';
      const code = parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (!isFinite(code) || code < 0 || code > 0x10FFFF) return whole;
      try { return String.fromCodePoint(code); } catch (e) { return whole; }
    }
    const named = NAMED[body];
    return named != null ? named : whole;
  });
}

export default {
  id: 'htmlenc',
  name: 'Html编码',
  setup(box) {
    box.append(head('Html 编码', 'HTML 实体转义 / 反转义（含 &#num; 数字实体）'));

    const err = hint('', 'err');
    const guard = (fn) => () => {
      try { err.textContent = ''; fn(); }
      catch (e) { err.textContent = String((e && e.message) || e); err.className = 'hint err'; }
    };

    const input = ta('输入要转义/反转义的文本…');
    const out = outTA('结果');
    out.readOnly = true;

    let mode = 'esc';
    const render = () => {
      const s = input.value;
      if (!s) { out.value = ''; return; }
      out.value = mode === 'esc' ? escapeHtmlText(s) : unescapeHtmlText(s);
    };
    const modeSeg = seg([['esc', '转义'], ['unesc', '反转义']], 'esc', (id) => { mode = id; render(); });

    input.addEventListener('input', guard(render));
    box.append(modeSeg.el);
    box.append(input);
    box.append(row(
      btn('转换', true, guard(render)),
      btn('复制结果', false, guard(() => copy(out.value))),
    ));
    box.append(out, err);
    render();

    return undefined;
  },
};