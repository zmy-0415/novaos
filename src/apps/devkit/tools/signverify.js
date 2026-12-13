/* 开发者工具箱：签名/验签（HMAC 纯 JS；RSA-SHA256 WebCrypto） */
import { el, inp, ta, row, mainRow, btn, hint, copy, seg } from '../ui.js';
import { enc, bytesToHex, b64enc, b64dec, pemToDer } from './wcbits.js';
import { hmac, HMAC_ALGS } from '../lib/hmac.js';

export default {
  id: 'signverify',
  name: '签名/验签',
  setup(box, ctx) {
    const typeSeg = seg([['hmac', 'HMAC（MD5/SHA 系）'], ['rsa', 'RSA-SHA256（PEM）']], ctx.args?.tab === 'rsa' ? 'rsa' : 'hmac');
    const hmacAlgSel = seg(HMAC_ALGS.map(a => [a, a.toUpperCase()]), 'sha256');
    const keyIn = ta('密钥（HMAC 用字符串）或 PEM 私钥（RSA 用）', 'one');
    const msgIn = ta('消息…', 'one');
    const sigIn = inp({ placeholder: '签名（验签用，Base64 或 Hex）', class: 'mono grow' });
    const outTA = ta('签名结果', 'grow out');
    const msg = el('div', { class: 'hint', text: '' });

    const sign = async () => {
      try {
        if (typeSeg.value === 'hmac') {
          const sig = hmac(hmacAlgSel.value, keyIn.value, msgIn.value);
          outTA.value = 'HEX: ' + sig.toUpperCase() + '\nBASE64: ' + hexToB64(sig);
          msg.textContent = '✓ HMAC-' + hmacAlgSel.value.toUpperCase() + ' 签名完成'; msg.className = 'hint ok';
        } else {
          const der = pemToDer(keyIn.value);
          const k = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
          const buf = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k, enc.encode(msgIn.value));
          outTA.value = 'BASE64: ' + b64enc(new Uint8Array(buf)) + '\nHEX: ' + bytesToHex(new Uint8Array(buf));
          msg.textContent = '✓ RSA-SHA256 签名完成'; msg.className = 'hint ok';
        }
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    const verify = async () => {
      try {
        const sigText = sigIn.value.trim();
        if (!sigText) throw new Error('请填写签名');
        if (typeSeg.value === 'hmac') {
          const expect = hmac(hmacAlgSel.value, keyIn.value, msgIn.value);
          const got = /^[0-9a-fA-F]+$/.test(sigText) && sigText.length % 2 === 0
            ? sigText.toLowerCase()
            : [...b64dec(sigText)].map(b => b.toString(16).padStart(2, '0')).join('');
          const ok = got === expect.toLowerCase();
          msg.textContent = ok ? '✓ 验签通过' : '✗ 验签失败'; msg.className = ok ? 'hint ok' : 'hint err';
          if (!ok) outTA.value += '\n期望签名（当前密钥+消息）: ' + expect.toUpperCase();
        } else {
          const { pemToDer: _p } = await import('./wcbits.js');
          /* RSA 验签需要公钥——此处用私钥导出公钥不可行，提示用户填公钥 */
          const pubPem = keyIn.value.includes('PUBLIC KEY') ? keyIn.value : '';
          if (!pubPem) throw new Error('RSA 验签请在密钥框粘贴 PUBLIC KEY PEM');
          const der = pemToDer(pubPem);
          const k = await crypto.subtle.importKey('spki', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
          const sigBytes = /^[0-9a-fA-F]+$/.test(sigText) && sigText.length % 2 === 0
            ? new Uint8Array(sigText.match(/.{2}/g).map(h => parseInt(h, 16)))
            : b64dec(sigText);
          const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, sigBytes, enc.encode(msgIn.value));
          msg.textContent = ok ? '✓ 验签通过' : '✗ 验签失败'; msg.className = ok ? 'hint ok' : 'hint err';
        }
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    function hexToB64(hexSig) {
      const bytes = new Uint8Array(hexSig.length / 2);
      for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hexSig.substr(i * 2, 2), 16);
      return b64enc(bytes);
    }

    typeSeg.el.addEventListener('click', () => setTimeout(() => {
      hmacAlgSel.el.style.display = typeSeg.value === 'hmac' ? '' : 'none';
    }, 0));

    box.append(
      hint('签名/验签 · HMAC 与 lib/hmac（已过 node oracle 交叉验证）一致；RSA 用 WebCrypto'),
      row(typeSeg.el, hmacAlgSel.el),
      row(keyIn),
      mainRow(msgIn, outTA),
      row(sigIn, btn('签名', true, sign), btn('验签', false, verify), btn('复制结果', false, () => copy(outTA.value))),
      msg,
    );
    hmacAlgSel.el.style.display = typeSeg.value === 'hmac' ? '' : 'none';
    msgIn.value = 'Hello, NovaOS!';
    keyIn.value = 'secret-key-2026';
  },
};