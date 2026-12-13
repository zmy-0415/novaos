/* 开发者工具箱：正则表达式测试 */
import { el, ta, inp, row, btn, esc } from '../ui.js';

export default {
  id: 'regex',
  name: '正则表达式',
  setup(box) {
    const pat = el('input', { class: 'dev-input mono grow', placeholder: '正则表达式，例如：\\d{4}-\\d{2}-\\d{2}' });
    const flags = el('input', { class: 'dev-input mono', placeholder: 'gimsuy', value: 'g', style: { width: '64px' } });
    const text = ta('在这里粘贴测试文本…', 'grow');
    const result = el('pre', { class: 'dev-pre', text: '' });

    const run = () => {
      result.textContent = '';
      result.classList.remove('err');
      let re;
      try { re = new RegExp(pat.value, flags.value); }
      catch (e) { result.textContent = '⚠ 正则语法错误：' + e.message; result.classList.add('err'); return; }
      const src = text.value;
      if (!src) { result.textContent = '（等待测试文本）'; return; }
      const re2 = re.flags.includes('g') ? re : new RegExp(re.source, re.flags + 'g');
      const matches = [];
      for (let m = re2.exec(src), guard = 0; m && guard++ < 500; m = re2.global ? re2.exec(src) : null) {
        matches.push(m);
        if (m[0] === '') re2.lastIndex++;
        if (!re2.global) break;
      }
      let html = '', last = 0;
      for (const m of matches) {
        html += esc(src.slice(last, m.index)) + `<mark>${esc(m[0])}</mark>`;
        last = m.index + m[0].length;
      }
      html += esc(src.slice(last));
      result.innerHTML = `<div class="dev-match-info">共 ${matches.length} 处匹配</div><div class="dev-hl">${html || '<span class="hint">（无输出）</span>'}</div>`;
      if (matches.length) {
        result.innerHTML += '<div class="dev-match-list">' + matches.slice(0, 30).map((m, i) =>
          `<div class="mono">#${i + 1} [${m.index}] ${esc(JSON.stringify(m[0]))}${m.length > 1 ? '  捕获组: ' + esc(JSON.stringify(m.slice(1))) : ''}</div>`).join('') + '</div>';
      }
    };

    box.append(
      row(el('span', { class: 'hint', text: '/' }), pat, el('span', { class: 'hint', text: '/' }), flags, btn('测试', true, run)),
      text,
      result,
    );
    pat.value = '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}';
    text.value = '联系我们：support@novaos.dev 或 zhang.san@example.com，工单号 2024-0815。';
    run();
  },
};