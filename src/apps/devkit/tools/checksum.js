/* 开发者工具箱：校验和（CRC-8 / CRC-16-CCITT-FALSE / CRC-32 / LRC / BCC） */
import { ta, row, btn, hint, sel, check, copy, outTA } from '../ui.js';
import * as C from '../lib/g2_crc.js';

const ALGOS = [
  ['crc32', 'CRC-32（IEEE，反射）'],
  ['crc16', 'CRC-16-CCITT-FALSE'],
  ['crc8', 'CRC-8（poly 0x07）'],
  ['lrc', 'LRC（字节和取补）'],
  ['bcc', 'BCC（字节异或和）'],
];
const FN = { crc32: C.crc32, crc16: C.crc16CcittFalse, crc8: C.crc8, lrc: C.lrc, bcc: C.bcc };
const TAB2ALGO = { crc: 'crc32', lrc: 'lrc', bcc: 'bcc' };

export default {
  id: 'checksum',
  name: '校验和 CRC/LRC/BCC',
  setup(box, ctx) {
    const tab = ctx?.args?.tab;
    let algo = TAB2ALGO[tab] || 'crc32';
    let isHex = false;

    const input = ta('输入文本（如 123456789）…', 'grow');
    const out = outTA('结果');
    const stat = hint('选择算法后输入文本，实时计算');
    const algoSel = sel(ALGOS);
    algoSel.value = algo;
    const hexChk = check('十六进制输入', false, (v) => { isHex = v; run(); });

    const run = () => {
      try {
        if (input.value === '') { stat.textContent = '请输入内容'; stat.className = 'hint'; out.value = ''; return; }
        const r = FN[algo](input.value, isHex);
        out.value = 'HEX  ' + r.hex + '\nDEC  ' + r.dec + '\nBIN  ' + r.bin;
        stat.textContent = (isHex ? '十六进制输入' : 'UTF-8 文本输入') + ' · ' + r.hex.length * 4 + ' bit';
        stat.className = 'hint ok';
      } catch (e) {
        out.value = '';
        stat.textContent = '⚠ ' + e.message;
        stat.className = 'hint err';
      }
    };
    algoSel.addEventListener('change', () => { algo = algoSel.value; run(); });
    input.addEventListener('input', run);

    box.append(
      row(algoSel, hexChk, btn('复制结果', false, () => copy(out.value))),
      input,
      out,
      stat,
    );
    run();
  },
};