/* 开发者工具箱：SM4 国密分组密码（lib/sm4.js，已过 GB/T 32904 向量） */
import { el, inp, ta, row, mainRow, btn, hint, copy, seg } from '../ui.js';
import { sm4Encrypt, sm4Decrypt } from '../lib/sm4.js';

export default {
  id: 'sm4',
  name: 'SM4',
  setup(box) {
    const keyIn = inp({ placeholder: '密钥 hex（16 字节 = 32 hex 字符）', value: '0123456789abcdeffedcba9876543210', class: 'mono grow' });
    const ivIn = inp({ placeholder: 'IV hex（16 字节，CBC 用）', value: '00000000000000000000000000000000', class: 'mono', style: { width: '280px' } });
    const modeSeg = seg([['ecb', 'ECB'], ['cbc', 'CBC']], 'cbc');
    const input = ta('输入文本…', 'grow');
    const outTA = ta('结果（hex）', 'grow out');
    const msg = el('div', { class: 'hint', text: 'SM4 分组密码（GB/T 32904-2016）· 128 bit 分组/密钥 · PKCS#7 填充' });

    const run = (decrypt) => {
      try {
        const key = keyIn.value.trim();
        if (!/^[0-9a-fA-F]{32}$/.test(key)) throw new Error('密钥须为 32 位 hex（16 字节）');
        const opts = { mode: modeSeg.value };
        if (modeSeg.value === 'cbc') {
          const iv = ivIn.value.trim();
          if (!/^[0-9a-fA-F]{32}$/.test(iv)) throw new Error('CBC 模式 IV 须为 32 位 hex');
          opts.iv = iv;
        }
        if (!decrypt) {
          outTA.value = sm4Encrypt(input.value, key, opts);
          msg.textContent = '✓ 加密成功'; msg.className = 'hint ok';
        } else {
          const text = sm4Decrypt(input.value.trim(), key, opts);
          outTA.value = text;
          msg.textContent = '✓ 解密成功'; msg.className = 'hint ok';
        }
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    box.append(
      hint('SM4 对称分组密码 · 纯 JS 实现 · 标准向量自检：key=明文=0123456789abcdeffedcba9876543210 → 681edf34…'),
      row(modeSeg.el),
      row(el('span', { class: 'hint', text: '密钥' }), keyIn),
      row(el('span', { class: 'hint', text: 'IV' }), ivIn),
      mainRow(input, outTA),
      row(btn('加密', true, () => run(false)), btn('解密', false, () => run(true)), btn('复制结果', false, () => copy(outTA.value))),
      msg,
    );
  },
};