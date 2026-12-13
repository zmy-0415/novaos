/* 开发者工具箱：代码（格式化 / 运行） */
import { el, ta, inp, sel, row, mainRow, btn, hint, copy, seg } from '../ui.js';
import { beautifyJs, beautifyHtml, beautifyCss } from '../lib/g2_fmt.js';
import { formatSql } from '../sqlfmt.js';

export default {
  id: 'code',
  name: '代码',
  setup(box, ctx) {
    const initial = ctx.args?.tab === 'run' ? 'run' : 'format';
    const tabSeg = seg([['format', '格式化'], ['run', '运行']], initial);
    const paneFormat = el('div', { class: 'dev-tool' });
    const paneRun = el('div', { class: 'dev-tool' });
    box.append(tabSeg.el, paneFormat, paneRun);

    /* ---- 格式化 ---- */
    const langSel = sel([['js', 'JavaScript'], ['json', 'JSON'], ['html', 'HTML'], ['css', 'CSS'], ['sql', 'SQL']]);
    const fIn = ta('粘贴代码…', 'grow');
    const fOut = ta('结果', 'grow out');
    const fMsg = el('div', { class: 'hint', text: '' });
    const doFormat = () => {
      try {
        const lang = langSel.value;
        let r;
        if (lang === 'js') r = beautifyJs(fIn.value);
        else if (lang === 'json') r = JSON.stringify(JSON.parse(fIn.value), null, 2);
        else if (lang === 'html') r = beautifyHtml(fIn.value);
        else if (lang === 'css') r = beautifyCss(fIn.value);
        else r = formatSql(fIn.value);
        fOut.value = r;
        fMsg.textContent = '✓ 已格式化'; fMsg.className = 'hint ok';
      } catch (e) { fMsg.textContent = '⚠ ' + e.message; fMsg.className = 'hint err'; }
    };
    paneFormat.append(
      row(langSel, btn('格式化', true, doFormat), btn('复制结果', false, () => copy(fOut.value))),
      mainRow(fIn, fOut),
      fMsg,
    );

    /* ---- 运行 ---- */
    const runLang = sel([['js', 'JavaScript（console 捕获）'], ['html', 'HTML（iframe 预览）'], ['css', 'CSS（iframe 预览）']]);
    const rIn = ta('// 运行 JS：console.log 输出会显示在下方\nconsole.log("Hello", 1 + 1);', 'grow');
    const rOut = el('pre', { class: 'dev-out-pre', text: '（输出）' });
    const rFrame = el('iframe', { style: { width: '100%', height: '260px', border: '1px solid rgba(255,255,255,.15)', 'border-radius': '8px', background: '#fff', display: 'none' } });
    const rMsg = el('div', { class: 'hint', text: '同步 JS 死循环会卡住页面，请避免 while(true) 之类代码' });
    const doRun = () => {
      const lang = runLang.value;
      if (lang === 'js') {
        rFrame.style.display = 'none';
        rOut.style.display = '';
        const logs = [];
        const fakeConsole = {
          log: (...a) => logs.push(a.map(x => { try { return typeof x === 'object' ? JSON.stringify(x) : String(x); } catch { return String(x); } }).join(' ')),
          error: (...a) => logs.push('✗ ' + a.join(' ')),
          warn: (...a) => logs.push('⚠ ' + a.join(' ')),
        };
        rOut.textContent = '';
        try {
          /* eslint-disable no-new-func */
          new Function('console', rIn.value)(fakeConsole);
          rOut.textContent = logs.slice(0, 200).join('\n') || '（无输出）';
          if (logs.length > 200) rOut.textContent += `\n…（截断，共 ${logs.length} 行）`;
          rMsg.textContent = '✓ 执行完成'; rMsg.className = 'hint ok';
        } catch (e) {
          rOut.textContent = logs.join('\n') + '\n✗ ' + e.message;
          rMsg.textContent = '✗ 运行错误'; rMsg.className = 'hint err';
        }
      } else {
        rOut.style.display = 'none';
        rFrame.style.display = '';
        const html = lang === 'html'
          ? rIn.value
          : `<!DOCTYPE html><html><head><style>${rIn.value}</style></head><body><div class="preview-box">CSS 预览</div><p>下方段落应用了上面的样式。</p></body></html>`;
        rFrame.srcdoc = html;
        rMsg.textContent = lang === 'html' ? '✓ HTML 预览已刷新' : '✓ CSS 预览已刷新'; rMsg.className = 'hint ok';
      }
    };
    paneRun.append(
      row(runLang, btn('运行', true, doRun)),
      rIn,
      rOut,
      rFrame,
      rMsg,
    );

    const sync = () => {
      const v = tabSeg.value;
      paneFormat.style.display = v === 'format' ? '' : 'none';
      paneRun.style.display = v === 'run' ? '' : 'none';
    };
    tabSeg.set(initial, true);
    tabSeg.el.addEventListener('click', () => setTimeout(sync, 0));
    sync();

    fIn.value = 'function greet(name){console.log("hi "+name)}greet("nova")';
  },
};