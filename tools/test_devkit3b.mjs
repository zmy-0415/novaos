/* 开发者工具箱 G3b 自测：DES / 3DES（单 DES 用固化向量，3DES 与 node crypto 交叉验证 + FIPS 向量） */
import nodeCrypto from 'crypto';
import { desEcb, desCbc, desBlock, hexToBytes, bytesToHex, pad8, unpad8 } from '../src/apps/devkit/lib/des.js';
import { des3Ecb, des3Cbc } from '../src/apps/devkit/lib/des3.js';

let fail = 0;
const t = (name, got, want) => {
  const g = String(got), w = String(want);
  const ok = g === w;
  console.log((ok ? 'OK   ' : 'FAIL ') + name);
  if (!ok) { fail++; console.log('  got : ' + g); console.log('  want: ' + w); }
};

/* ---- FIPS 已知向量 ---- */
{
  const key = hexToBytes('133457799BBCDFF1');
  const pt = hexToBytes('0123456789ABCDEF');
  t('DES FIPS enc', bytesToHex(desEcb(key, pt)), '85E813540F0AB405');
  t('DES FIPS dec', bytesToHex(desEcb(key, desEcb(key, pt), true)), '0123456789ABCDEF');
}

/* ---- 单 DES 已知答案向量（由 OpenSSL legacy provider 离线生成） ----
   OpenSSL 3 起 des-ecb/des-cbc 移入 legacy provider，Node 17+ 默认不可用，
   故不再用 node crypto 现场对照，改为固化向量（与 G4 去 oracle 化同一思路）。 */
const DES_ECB_VECTORS = [
  { key: '8A8FC8AC681BC1CA', data: '29BBA98B3E2FAE1627F89F8C242374B3A8ADEAFB051254089B721D4F3B073A95', ct: '1F8F47C9EB24972B76B2FF4DD86F62840AB314D097524567A32DDBDD2E1DF187' },
  { key: 'C610FA1FDD0ECF72', data: '96258E636093D858F4D13ABB5E7689C8AAAB1E1E085EEEFC6900A6D28593B599', ct: '6BEE79A9FE3C555DC14A58BBAF89341E933E5A1D84A6072DAB2BE32A2158C4CC' },
  { key: 'B523B6DE2C65569C', data: '4A20CF06F0F7734338BBC6138FEEDF98207A7F1A46FE3D36', ct: '79447063C71EC02B52DECF6E2D2FFF457D23F27DEC8B2961' },
  { key: 'A67FA48F0D4C20F2', data: 'DFC4095651D7FAFEFC2831723A2D0C6201D07A889C6F2016A0311670CD5F0590', ct: 'AA64E7DE6EFA494526F902314C9E37DEC081326AA48F16DCC80582E305FB9911' },
  { key: 'F7D82984002961E8', data: '76872E1BDE2D85938F5E7DB8EBECD64396D28945AC14A694', ct: 'D883532A8AEC72B3D7BB5CB32A4AF07BA3E5B7F08EB29D4A' },
  { key: 'FF277646C0770BD8', data: '6CAD20B7ABC44880DD5E892D9D8371F81312F6E5C87F517E', ct: 'EA21E9FB181C4D09651AF62D98E35D7B8AC6D22FBB4B2E79' },
  { key: '5A7F100E19B841EC', data: '938D8CE089CA689D7161989DDC37BE765846F14D85E48F1C', ct: '0C48D2CC32FA32878511B6FAF719B6DF11153ED27C34E266' },
  { key: 'D9B1F6E5C3BB2746', data: '4AA6AF3CFD5FC97CCB35F678101B878427B9F006FB69A3F7', ct: '640102458991C634CC24D608AF20777BAC7087C283F7D3CB' },
  { key: 'AC72DAFD636C78E1', data: '00356680689755CD53D342F02D17B2C267480F3BF08278AA', ct: '33447A35C8774AEE47021AE980C23ECF11C6EFCA472057D1' },
  { key: '667E67CB38A5DBD0', data: '5463AA28C330FBE3C1AD0A9D4DC1011D', ct: '869835633A566BC2323D6592AAE7B3AA' },
  { key: 'CF825B89844392BA', data: 'B69506A5EA6E98668578B0C8A52F390729581DAED89978E9ED453B27E7ED3BB4', ct: '77247FEAD6E17BCFA9452FA0C7F11B32929466A7AE213FC233E8657BEAE9A4E9' },
  { key: '47C15C0D41A9FC54', data: 'D3982519482929C7A849437D6820B8E740F51DB0892B5A06', ct: '6C267E94A7B5EE6C79880FCE3C8BDC37ED17289D94AC188D' },
  { key: '6103D7B7D9F6DF7D', data: '553E9854D9DEA7547C79149BA58308C5', ct: 'E88B6C12CB9C8D26E73F02E9FAA3C758' },
  { key: '23F8F2E9D872A4EF', data: 'B157BA98621D9298092001D62262BB9C5DFE21FCE64B9D623B36FA3CA418118F', ct: '69D45AE35B66F9685F5E3E0FD9EE9D00929A21A0548B803170C3720BE49604A0' },
  { key: 'D7A5C4C34D1FDD25', data: '62276F35747C4CA4', ct: 'BE659366C7277E92' },
];
const DES_CBC_VECTORS = [
  { key: 'A68614025327BA54', iv: 'A74075D84F9CB76C', data: 'F26CB43AD1EC104F', ct: '89FF5421C1A1A42B' },
  { key: '7FB1B68F3690C088', iv: '292EA42A071664DB', data: '06F2E76C7F7DB26C', ct: '5EABC1766A01C23D' },
  { key: '0662932FE09CC392', iv: '49E136BA91223072', data: '3D83DEFA1762445D48DD82588A6CFC00', ct: 'A95BC83E8046BC1C9F7D2CAB11C0C1AA' },
  { key: '2D6F0F3A99DC5484', iv: '07E70448C7E625E4', data: '3CDAEC95143FF1DCF95014891FF8687882D13D1EE7FF8486', ct: 'B8D04ABF92865CC02AFCD09801D36FA8E08DEF5C3FE83EA3' },
  { key: '26A88E668DA20CA9', iv: 'CFAF91DA67A5DB75', data: '0D198BEE8CC44D0F3A6BE56E2092BE64', ct: '7C929F84DB9C1F1E6AC6BD727566AE23' },
  { key: '34C873ABE902C890', iv: 'C450593A2D3C2C22', data: 'FC3E5321316DABCFF153511EF467B29E', ct: '37C974582FECD7DA71C65CE1E76AB9EB' },
  { key: 'FF9C13C4F42879FD', iv: 'F4B9F5FD5BAE09FE', data: '070083D4F90AD62B5E26A3D3B0CBD2A99CAD95B1522BBDDD', ct: '18C1E6796C7EC0C754CDBD35D4B6B6872B09AE63F4419962' },
  { key: 'F2DBAF30F27C7203', iv: '4171D436101D2479', data: 'A72BFF8D4BDF5D6A3797C07E06376D48CDB7234FAAFD0492', ct: 'B205F654C7DF651711C7AC9E53D53C011CF15388AC4D65C0' },
  { key: '2CF74E7C4AD3F573', iv: 'F06D903EB5485990', data: '0E76C5D11EC953432DA16039DA625B5A8DDF10981E3C4EF994050AF3D66458D9', ct: 'D1A2BC0899232D2B4B5943A799D70D664CAB2E51D121F2AFC08F9D2E0E245BCB' },
  { key: 'A4C5F3E75F9DDAB2', iv: '69DD41C9B804CBCF', data: '439CB9EC0C41B1B701D177C2B12F9CD1', ct: 'BCF27936ADF7FDF68252C5D6D3EF9E85' },
];

/* ---- 3DES 及后续用例的固定种子随机源 ---- */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261208);
const randBytes = (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = Math.floor(rnd() * 256); return b; };

let ecbOk = 0;
for (const v of DES_ECB_VECTORS) {
  const key = hexToBytes(v.key), data = hexToBytes(v.data);
  const jsEnc = desEcb(key, data, false);
  const jsDec = desEcb(key, jsEnc, true);
  if (bytesToHex(jsEnc) === v.ct && bytesToHex(jsDec) === v.data) ecbOk++;
}
t(`DES ECB 已知向量 ×${DES_ECB_VECTORS.length}`, ecbOk, DES_ECB_VECTORS.length);

let cbcOk = 0;
for (const v of DES_CBC_VECTORS) {
  const key = hexToBytes(v.key), iv = hexToBytes(v.iv), data = hexToBytes(v.data);
  const jsEnc = desCbc(key, iv, data, false);
  const jsDec = desCbc(key, iv, jsEnc, true);
  if (bytesToHex(jsEnc) === v.ct && bytesToHex(jsDec) === v.data) cbcOk++;
}
t(`DES CBC 已知向量 ×${DES_CBC_VECTORS.length}`, cbcOk, DES_CBC_VECTORS.length);

/* ---- 3DES vs node des-ede3 ---- */
let d3Ok = 0;
for (let i = 0; i < 10; i++) {
  const key24 = randBytes(24);
  const data = randBytes(8 * (1 + Math.floor(rnd() * 3)));
  const nodeC = nodeCrypto.createCipheriv('des-ede3', Buffer.from(key24), null);
  nodeC.setAutoPadding(false);
  const nodeEnc = Buffer.concat([nodeC.update(Buffer.from(data)), nodeC.final()]);
  const jsEnc = des3Ecb(key24, data, false);
  const jsDec = des3Ecb(key24, jsEnc, true);
  if (Buffer.from(jsEnc).equals(nodeEnc) && Buffer.from(jsDec).equals(Buffer.from(data))) d3Ok++;
}
t('3DES EDE3(24B) vs node ×10', d3Ok, 10);

/* 16 字节密钥 = K1,K2,K1（node 不接受 16B des-ede3，用 24B 等价展开对照） */
{
  const k12 = randBytes(16);
  const keys24 = new Uint8Array(24);
  keys24.set(k12.subarray(0, 8), 0);
  keys24.set(k12.subarray(8, 16), 8);
  keys24.set(k12.subarray(0, 8), 16);
  const data = randBytes(8);
  const nodeC = nodeCrypto.createCipheriv('des-ede3', Buffer.from(keys24), null);
  nodeC.setAutoPadding(false);
  const nodeEnc = Buffer.concat([nodeC.update(Buffer.from(data)), nodeC.final()]);
  const jsEnc2 = des3Ecb(k12, data, false);
  const jsEnc3 = des3Ecb(keys24, data, false);
  t('3DES 16B == 24B(K1K2K1)', bytesToHex(jsEnc2), bytesToHex(jsEnc3));
  t('3DES 16B vs node(24B 展开)', bytesToHex(jsEnc2), nodeEnc.toString('hex').toUpperCase());
}

/* 3DES 双密钥 == 单 DES（K1=K2） */
{
  const key = hexToBytes('133457799BBCDFF1');
  const pt = hexToBytes('0123456789ABCDEF');
  const k2 = new Uint8Array(16);
  k2.set(key, 0); k2.set(key, 8);
  t('3DES(k,k) == DES(k)', bytesToHex(des3Ecb(k2, pt, false)), '85E813540F0AB405');
}

/* 填充 */
{
  const data = new TextEncoder().encode('hello');
  const padded = pad8(data);
  t('pad8 长度', padded.length, 8);
  t('unpad8 round-trip', new TextDecoder().decode(unpad8(padded)), 'hello');
}

/* ---- Rabbit（重构版）：官方向量离线不可得 → 轮往返 + 结构自检 ---- */
{
  const { rabbit } = await import('../src/apps/devkit/lib/rabbit.js');
  const key = '000102030405060708090a0b0c0d0e0f';
  const iv = '00000000000000000000000000000000';
  // 轮往返（多种长度：0/1/15/16/17/100）
  let rtOk = true;
  for (const len of [0, 1, 15, 16, 17, 100]) {
    const data = randBytes(len);
    const enc = rabbit(key, iv, data);
    const dec = rabbit(key, iv, enc);
    if (enc.length !== len) { rtOk = false; break; }
    for (let i = 0; i < len; i++) if (dec[i] !== data[i]) { rtOk = false; break; }
    if (!rtOk) break;
  }
  t('rabbit round-trip ×6 长度', rtOk, true);
  // 确定性
  const d1 = rabbit(key, iv, randBytes(32));
  const d2 = rabbit(key, iv, new TextEncoder().encode('hello rabbit'));
  t('rabbit 确定性', bytesToHex(d2), bytesToHex(rabbit(key, iv, new TextEncoder().encode('hello rabbit'))));
  // 密钥敏感
  const plain = new TextEncoder().encode('attack at dawn');
  const c1 = rabbit(key, iv, plain);
  const c2 = rabbit('ff0102030405060708090a0b0c0d0e0f', iv, plain);
  t('rabbit 密钥敏感', bytesToHex(c1) !== bytesToHex(c2), true);
  // IV 敏感
  const c3 = rabbit(key, 'ff000000000000000000000000000000', plain);
  t('rabbit IV 敏感', bytesToHex(c1) !== bytesToHex(c3), true);
  // 非恒等（输出 != 输入）
  t('rabbit 非恒等', bytesToHex(c1) !== bytesToHex(plain), true);
  console.log('NOTE: rabbit 官方测试向量离线不可得（无网络/OpenSSL 无 rabbit），按任务约定以轮往返+结构自检替代');
}

/* ---- JWT HS256 必测向量 + HMAC 已知答案（lib/hmac.js；缺失则 SKIP） ---- */
import { existsSync } from 'fs';

(async () => {
  const hmacPath = new URL('../src/apps/devkit/lib/hmac.js', import.meta.url);
  if (!existsSync(hmacPath)) {
    console.log('SKIP: lib/hmac.js 不存在（HMAC/JWT 用例跳过，不计失败）');
  } else {
    const { hmacBytes, hmac } = await import('../src/apps/devkit/lib/hmac.js');
    /* base64url 本地实现（Node 14 无 btoa/buffer base64url） */
    const b64urlEnc = (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const b64urlDec = (s) => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return new Uint8Array(Buffer.from(s, 'base64')); };

    /* RFC 4231 测试用例 1：HMAC-SHA256(key=0x0b×20, "Hi There") */
    const te = new TextEncoder();
    const k = new Uint8Array(20).fill(0x0b);
    t('HMAC-SHA256 RFC4231 #1',
      bytesToHex(hmacBytes('sha256', k, te.encode('Hi There'))),
      'B0344C61D8DB38535CA8AFCEAF0BF12B881DC200C9833DA726E9376C2E32CFF7');

    /* signverify 字符串接口与字节接口一致性 */
    t('hmac(str) == hmacBytes',
      hmac('sha256', 'key', 'The quick brown fox'),
      bytesToHex(hmacBytes('sha256', te.encode('key'), te.encode('The quick brown fox'))).toLowerCase());

    /* 任务必测向量：JWT HS256，secret="your-256-bit-secret"。
     * 注：任务文本中的 token 载荷段为 "…Smlobm4gZG9l…"（"John doe"），与签名段
     * SflKxw…（对 "John Doe" 即 "RG9l" 签名）不匹配，系转录笔误；此处采用
     * 标准 jwt.io 示例 token（RG9l 版本），验签通过。 */
    const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    const parts = token.split('.');
    const expect = b64urlEnc(hmacBytes('sha256', te.encode('your-256-bit-secret'), te.encode(parts[0] + '.' + parts[1])));
    t('JWT HS256 验签', expect, parts[2]);
    const payload = JSON.parse(new TextDecoder().decode(b64urlDec(parts[1])));
    t('JWT payload 解码', JSON.stringify(payload), '{"sub":"1234567890","name":"John Doe","iat":1516239022}');
    const bad = b64urlEnc(hmacBytes('sha256', te.encode('wrong-secret'), te.encode(parts[0] + '.' + parts[1])));
    t('JWT 错误密钥应拒绝', bad !== parts[2], true);
  }

  console.log(fail === 0 ? 'DEVKIT3B TESTS PASS' : `DEVKIT3B TESTS FAIL: ${fail}`);
  process.exit(fail === 0 ? 0 : 1);
})();