/* 开发者工具箱：JWT 编码/解码/验签（HS256/384/512 纯 JS；RS256/384/512 WebCrypto） */
import { el, inp, ta, row, mainRow, btn, hint, copy, seg } from '../ui.js';
import { enc, dec, b64urlEnc, b64urlDec } from './wcbits.js';
import { hmacBytes } from '../lib/hmac.js';

const HMAC_MAP = { HS256: 'sha256', HS384: 'sha384', HS512: 'sha512' };
const RSA_MAP = { RS256: 'SHA-256', RS384: 'SHA-384', RS512: 'SHA-512' };

export default {
  id: 'jwt',
  name: 'JWT',
  setup(box) {
    const algSeg = seg([['HS256', 'HS256'], ['HS384', 'HS384'], ['HS512', 'HS512'], ['RS256', 'RS256'], ['RS384', 'RS384'], ['RS512', 'RS512']], 'HS256');
    const keyIn = ta('HMAC 密钥（HS* 用）或 PEM 私钥（RS* 签名用）', 'one');
    const pubIn = ta('验签用 PEM 公钥（仅 RS* 验签需要）', 'one');
    const payloadIn = ta('Payload JSON，例如 {"sub":"1234567890","name":"John Doe"}', 'one');
    const tokenIn = ta('JWT token（解码/验签用）', 'one');
    const outTA = ta('结果', 'grow out');
    const claimsBox = el('div', { class: 'dev-pre', style: { display: 'none', 'max-height': '160px', overflow: 'auto' } });
    const msg = el('div', { class: 'hint', text: '' });

    const b64urlFromBytes = (bytes) => b64urlEnc(bytes);
    const b64urlFromStr = (s) => b64urlEnc(enc.encode(s));

    const hmacSign = (alg, secret, signingInput) => {
      const sig = hmacBytes(HMAC_MAP[alg], enc.encode(secret), enc.encode(signingInput));
      return b64urlEnc(sig);
    };

    /* claims（exp/iat/nbf）人类可读展示；已过期标红 */
    const renderClaims = (payload) => {
      claimsBox.textContent = '';
      if (!payload || typeof payload !== 'object') { claimsBox.style.display = 'none'; return; }
      const nowSec = Math.floor(Date.now() / 1000);
      const labels = { exp: '过期时间 exp', iat: '签发时间 iat', nbf: '生效时间 nbf' };
      const pad = (n) => String(n).padStart(2, '0');
      const rows = [];
      for (const key of ['exp', 'iat', 'nbf']) {
        if (typeof payload[key] !== 'number') continue;
        const d = new Date(payload[key] * 1000);
        const iso = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate())
          + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()) + ' UTC';
        let state = '';
        let red = false;
        if (key === 'exp') {
          if (payload[key] < nowSec) { state = '（已过期）'; red = true; }
          else {
            const left = payload[key] - nowSec;
            state = left >= 86400 ? '（有效，剩余约 ' + Math.floor(left / 86400) + ' 天）'
              : left >= 3600 ? '（有效，剩余约 ' + Math.floor(left / 3600) + ' 小时）'
                : '（有效，不足 1 小时）';
          }
        } else if (key === 'nbf') {
          state = payload[key] > nowSec ? '（尚未生效）' : '（已生效）';
        }
        rows.push(el('div', red ? { style: { color: 'var(--danger)' } } : {},
          labels[key] + '：' + payload[key] + ' → ' + iso + state));
      }
      if (!rows.length) { claimsBox.style.display = 'none'; return; }
      claimsBox.append(el('div', { class: 'hint', text: 'Claims（时间戳按 UTC 解读）：' }), ...rows);
      claimsBox.style.display = '';
    };

    const encode = async () => {
      try {
        const alg = algSeg.value;
        const header = { alg, typ: 'JWT' };
        let payload;
        try { payload = JSON.parse(payloadIn.value); } catch { payload = payloadIn.value; }
        const signingInput = b64urlFromStr(JSON.stringify(header)) + '.' + b64urlFromStr(JSON.stringify(payload));
        let sig;
        if (HMAC_MAP[alg]) {
          sig = hmacSign(alg, keyIn.value, signingInput);
        } else {
          const { pemToDer } = await import('./wcbits.js');
          const der = pemToDer(keyIn.value);
          const k = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: RSA_MAP[alg] }, false, ['sign']);
          const buf = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k, enc.encode(signingInput));
          sig = b64urlEnc(new Uint8Array(buf));
        }
        const token = signingInput + '.' + sig;
        outTA.value = token;
        msg.textContent = '✓ 已编码（签名 ' + (sig.length) + ' 字符）'; msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    const decodeVerify = async () => {
      try {
        const token = tokenIn.value.trim();
        const parts = token.split('.');
        if (parts.length !== 3) throw new Error('JWT 须为三段（header.payload.signature）');
        const header = JSON.parse(dec.decode(b64urlDec(parts[0])));
        const payload = JSON.parse(dec.decode(b64urlDec(parts[1])));
        renderClaims(payload);
        const alg = header.alg;
        let valid = false;
        let note = '';
        if (HMAC_MAP[alg]) {
          const expect = hmacSign(alg, keyIn.value, parts[0] + '.' + parts[1]);
          valid = expect === parts[2];
          note = 'HMAC 对称验签' + (keyIn.value ? '' : '（未填密钥，无法验签）');
        } else if (RSA_MAP[alg]) {
          const { pemToDer } = await import('./wcbits.js');
          const der = pemToDer(pubIn.value);
          const k = await crypto.subtle.importKey('spki', der, { name: 'RSASSA-PKCS1-v1_5', hash: RSA_MAP[alg] }, false, ['verify']);
          valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, b64urlDec(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
          note = 'RSA 验签（公钥）';
        } else {
          note = '不支持的算法 ' + alg;
        }
        outTA.value = 'Header: ' + JSON.stringify(header, null, 2) + '\n\nPayload: ' + JSON.stringify(payload, null, 2) + '\n\n签名验证: ' + (valid ? '✓ 通过' : '✗ 不通过/未验证') + '\n（' + note + '）';
        msg.textContent = valid ? '✓ 验签通过' : '⚠ 验签未通过'; msg.className = valid ? 'hint ok' : 'hint err';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    box.append(
      hint('JWT · HS* 用纯 JS HMAC（lib/hmac）；RS* 用 WebCrypto RSA-PKCS1 · base64url 编解码'),
      row(algSeg.el),
      row(keyIn),
      row(pubIn),
      mainRow(el('div', {}, payloadIn, tokenIn), outTA),
      claimsBox,
      row(btn('编码（签名）', true, encode), btn('解码 + 验签', false, decodeVerify), btn('复制结果', false, () => copy(outTA.value))),
      msg,
    );
    payloadIn.value = '{"sub": "1234567890", "name": "John Doe", "iat": 1516239022}';
    keyIn.value = 'your-256-bit-secret';
  },
};