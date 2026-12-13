/* 开发者工具箱：SM2 国密椭圆曲线（lib/sm2bundle.js，移植自 sm-crypto MIT） */
import { el, inp, ta, row, mainRow, btn, hint, copy, seg } from '../ui.js';
import { sm2 } from '../lib/sm2bundle.js';

export default {
  id: 'sm2',
  name: 'SM2',
  setup(box) {
    const modeSeg = seg([['enc', '加密/解密'], ['sign', '签名/验签'], ['key', '密钥']], 'enc');
    const pubIn = inp({ placeholder: '公钥 hex（04 开头 130 字符或 128 字符）', class: 'mono grow' });
    const privIn = inp({ placeholder: '私钥 hex（64 字符）', class: 'mono grow' });
    const modeCipherSeg = seg([['1', 'C1C3C2（新国标）'], ['0', 'C1C2C3（旧）']], '1');
    const input = ta('输入文本（UTF-8）…', 'one');
    const sigIn = ta('签名 hex（r||s 共 128 字符；验签用）', 'one');
    const outTA = ta('结果', 'grow out');
    const msg = el('div', { class: 'hint', text: '' });

    const genKey = () => {
      try {
        const kp = sm2.generateKeyPairHex();
        privIn.value = kp.privateKey;
        pubIn.value = kp.publicKey;
        outTA.value = '私钥: ' + kp.privateKey + '\n公钥: ' + kp.publicKey;
        msg.textContent = '✓ 密钥对已生成'; msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    const runEnc = (decrypt) => {
      try {
        if (!decrypt) {
          if (!pubIn.value.trim()) throw new Error('请填写公钥');
          const ct = sm2.doEncrypt(input.value, pubIn.value.trim(), Number(modeCipherSeg.value));
          outTA.value = '密文(hex): ' + ct;
          msg.textContent = '✓ 加密成功'; msg.className = 'hint ok';
        } else {
          if (!privIn.value.trim()) throw new Error('请填写私钥');
          const ctHex = input.value.trim();
          const pt = sm2.doDecrypt(ctHex, privIn.value.trim(), Number(modeCipherSeg.value));
          outTA.value = '明文: ' + pt;
          msg.textContent = '✓ 解密成功'; msg.className = 'hint ok';
        }
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    const runSign = (verify) => {
      try {
        if (!verify) {
          if (!privIn.value.trim()) throw new Error('请填写私钥');
          const sig = sm2.doSignature(input.value, privIn.value.trim());
          outTA.value = '签名(r||s hex): ' + sig;
          sigIn.value = sig;
          msg.textContent = '✓ 签名完成（已填入签名框）'; msg.className = 'hint ok';
        } else {
          if (!pubIn.value.trim()) throw new Error('请填写公钥');
          const ok = sm2.doVerifySignature(input.value, sigIn.value.trim().split('\n')[0], pubIn.value.trim());
          msg.textContent = ok ? '✓ 验签通过' : '✗ 验签失败'; msg.className = ok ? 'hint ok' : 'hint err';
        }
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    modeSeg.el.addEventListener('click', () => setTimeout(() => {
      const m = modeSeg.value;
      pubIn.parentElement.style.display = m === 'sign' ? '' : (m === 'enc' ? '' : 'none');
      privIn.parentElement.style.display = m === 'key' ? 'none' : '';
      modeCipherSeg.el.style.display = m === 'enc' ? '' : 'none';
    }, 0));

    box.append(
      hint('SM2 国密椭圆曲线 · 基于 sm-crypto（MIT）打包 · SM3 用本项目已验证实现 · 公钥 04+X||Y'),
      row(modeSeg.el, modeCipherSeg.el),
      row(el('span', { class: 'hint', text: '公钥' }), pubIn),
      row(el('span', { class: 'hint', text: '私钥' }), privIn),
      mainRow(el('div', {}, input, sigIn), outTA),
      row(
        btn('生成密钥对', false, genKey),
        btn('加密', true, () => runEnc(false)),
        btn('解密', false, () => runEnc(true)),
        btn('签名', true, () => runSign(false)),
        btn('验签', false, () => runSign(true)),
        btn('复制结果', false, () => copy(outTA.value)),
      ),
      msg,
    );
    input.value = '你好，SM2！';
  },
};