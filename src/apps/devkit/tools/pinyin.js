/* 开发者工具箱：汉字转拼音（vendored pinyin-pro UMD，MIT） */
import { el, inp, ta, row, mainRow, btn, hint, copy, seg, check } from '../ui.js';

export default {
  id: 'pinyin',
  name: '汉字转拼音',
  setup(box) {
    /* pinyin-pro UMD 加载后挂到 globalThis.pinyinPro */
    const pp = globalThis.pinyinPro;
    if (!pp) {
      box.append(el('div', { class: 'hint err', text: '⚠ pinyin 词典未加载（lib/pinyinpro.js 缺失？）' }));
      return;
    }
    const input = ta('输入含汉字的文本…', 'grow');
    const outTA = ta('拼音结果', 'grow out');
    const msg = el('div', { class: 'hint', text: '基于 pinyin-pro（MIT）· 支持多音字智能选择' });
    const toneCheck = check('声调', true);
    const typeSeg = seg([['string', '字符串'], ['array', '数组']], 'string');
    const patternSeg = seg([['pinyin', '全拼'], ['initial', '声母'], ['first', '首字母'], ['num', '数字声调']], 'pinyin');
    const polyIn = inp({ placeholder: '多音字查询：输入单个汉字，如 重', class: 'mono', style: { width: '260px' } });

    const on = (labelEl) => labelEl.querySelector('input').checked;

    const run = () => {
      try {
        const text = input.value;
        if (!text) throw new Error('请输入文本');
        const opts = {
          tone: on(toneCheck),
          type: typeSeg.value,
          pattern: patternSeg.value,
        };
        const result = pp.pinyin(text, opts);
        outTA.value = Array.isArray(result) ? result.join(' ') : String(result);
        msg.textContent = '✓ 转换完成'; msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    const runPoly = () => {
      try {
        const ch = polyIn.value.trim();
        if (!ch) throw new Error('请输入汉字');
        const list = pp.polyphonic(ch.charAt(0));
        outTA.value = Array.isArray(list) ? list.join('、') : String(list);
        msg.textContent = '✓ 多音字查询完成'; msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    box.append(
      hint('汉字转拼音 · pinyin-pro 词典（vendored UMD）· 多音字按上下文智能选择'),
      mainRow(input, outTA),
      row(toneCheck, typeSeg.el, patternSeg.el),
      row(btn('转换', true, run), polyIn, btn('多音字查询', false, runPoly), btn('复制结果', false, () => copy(outTA.value))),
      msg,
    );
    input.value = '中央处理器';
  },
};