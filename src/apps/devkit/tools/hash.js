/* 开发者工具箱：哈希(hash) —— MD5 / SHA-1 / SHA-256 / SHA-384 / SHA-512（纯 JS，node 同算法） */
import { ta, row, mainRow, btn, hint, copy } from '../ui.js';
import { md5 } from '../lib/md5.js';
import { sha1, sha256, sha384, sha512 } from '../lib/sha.js';

export default {
  id: 'hash',
  name: '哈希(hash)',
  setup(box) {
    const input = ta('输入要计算哈希的文本…', 'grow');
    const out = ta('结果（十六进制）', 'grow out');
    let upper = false;
    const calc = () => {
      const s = input.value;
      const rows = [
        ['MD5', md5(s)],
        ['SHA-1', sha1(s)],
        ['SHA-256', sha256(s)],
        ['SHA-384', sha384(s)],
        ['SHA-512', sha512(s)],
      ];
      out.value = rows.map(([k, v]) => `${k}: ${upper ? v.toUpperCase() : v}`).join('\n');
    };
    box.append(
      hint('文本哈希 · MD5 / SHA-1 / SHA-256 / SHA-384 / SHA-512（纯 JS 实现）'),
      mainRow(input, out),
      row(
        btn('计算哈希', true, calc),
        btn('复制结果', false, () => copy(out.value)),
        btn('大写/小写', false, () => { upper = !upper; calc(); }),
      ),
    );
    calc();
  },
};