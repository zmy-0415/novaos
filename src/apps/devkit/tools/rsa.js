/* 开发者工具箱：RSA - 加密/解密/签名/验签（WebCrypto）
 * 加密：RSA-OAEP（WebCrypto 不支持裸 PKCS#1 v1.5 加密）；签名：RSASSA-PKCS1-v1_5 + SHA-256。
 */
import { el, inp, ta, row, mainRow, btn, hint, copy, seg } from '../ui.js';
import { enc, dec, bytesToHex, b64enc, b64dec, derToPem, pemToDer } from './wcbits.js';

export default {
  id: 'rsa',
  name: 'RSA',
  setup(box) {
    const pubTA = ta('公钥 PEM（SPKI）', 'one');
    const privTA = ta('私钥 PEM（PKCS#8）', 'one');
    const input = ta('输入文本…', 'one');
    const outTA = ta('结果', 'grow out');
    const msg = el('div', { class: 'hint', text: '生成密钥对后粘贴到上方，或粘贴已有 PEM' });

    const genPair = async () => {
      try {
        msg.textContent = '生成 2048 位密钥对中…（约 1 秒）'; msg.className = 'hint';
        const kp = await crypto.subtle.generateKey(
          { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
          true, ['encrypt', 'decrypt']);
        const spki = await crypto.subtle.exportKey('spki', kp.publicKey);
        const pkcs8 = await crypto.subtle.exportKey('pkcs8', kp.privateKey);
        pubTA.value = derToPem(new Uint8Array(spki), 'PUBLIC KEY');
        privTA.value = derToPem(new Uint8Array(pkcs8), 'PRIVATE KEY');
        msg.textContent = '✓ 密钥对已生成'; msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    const importPriv = async () => {
      const der = pemToDer(privTA.value);
      return crypto.subtle.importKey('pkcs8', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
    };
    const importPub = async () => {
      const der = pemToDer(pubTA.value);
      return crypto.subtle.importKey('spki', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
    };

    const encrypt = async () => {
      try {
        const k = await importPub();
        const buf = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, k, enc.encode(input.value));
        outTA.value = 'BASE64: ' + b64enc(new Uint8Array(buf));
        msg.textContent = '✓ 加密成功（OAEP-SHA256，输出 ≤ 190 字节明文）'; msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };
    const decrypt = async () => {
      try {
        const k = await importPriv();
        const buf = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, k, b64dec(input.value.trim()));
        outTA.value = 'TEXT: ' + dec.decode(buf);
        msg.textContent = '✓ 解密成功'; msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    /* 签名/验签（RSASSA-PKCS1-v1_5, SHA-256）——需要单独导入带签名用法的私钥 */
    const sigIn = inp({ placeholder: '签名 Base64（验签用）', class: 'mono grow' });
    const sign = async () => {
      try {
        const der = pemToDer(privTA.value);
        const k = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
        const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k, enc.encode(input.value));
        const b64 = b64enc(new Uint8Array(sig));
        outTA.value = 'BASE64: ' + b64 + '\nHEX: ' + bytesToHex(new Uint8Array(sig));
        sigIn.value = b64;
        msg.textContent = '✓ 签名完成（已填入签名框，可直接验签）'; msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };
    const verify = async () => {
      try {
        const der = pemToDer(pubTA.value);
        const k = await crypto.subtle.importKey('spki', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
        const sigB64 = sigIn.value.trim() || input.value.trim().split('\n')[0].replace(/^BASE64:\s*/i, '');
        const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, b64dec(sigB64), enc.encode(input.value));
        msg.textContent = ok ? '✓ 验签通过' : '✗ 验签失败';
        msg.className = ok ? 'hint ok' : 'hint err';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    box.append(
      hint('RSA（WebCrypto）· 加密 RSA-OAEP(SHA-256) · 签名 RSASSA-PKCS1-v1_5(SHA-256) · 密钥 PEM 格式'),
      row(btn('生成 2048 密钥对', true, genPair), btn('复制公钥', false, () => copy(pubTA.value)), btn('复制私钥', false, () => copy(privTA.value))),
      mainRow(el('div', {}, pubTA, privTA), el('div', {}, input, outTA)),
      row(btn('加密', false, encrypt), btn('解密', false, decrypt), btn('签名', false, sign)),
      row(sigIn, btn('验签', false, verify), btn('复制结果', false, () => copy(outTA.value))),
      msg,
    );
  },
};