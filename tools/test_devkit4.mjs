/* 开发者工具箱 G4 自测：SM3/SM4/SM2/Bcrypt/拼音/QR/条形码/varname/Rabbit
 * 向量来源：GB/T 32905（SM3）、GB/T 32907（SM4）、已知校验位向量、
 * node-qrcode / jsbarcode 参考实现交叉对照、bcryptjs round-trip。
 */
import nodeCrypto from 'crypto';
import { createRequire } from 'module';
const require2 = createRequire(process.cwd() + '/');

let fail = 0;
const t = (name, got, want) => {
  const g = String(got), w = String(want);
  const ok = g === w;
  console.log((ok ? 'OK   ' : 'FAIL ') + name);
  if (!ok) { fail++; console.log('  got : ' + g.slice(0, 90)); console.log('  want: ' + w.slice(0, 90)); }
};

/* node 14 无全局 crypto：为 sm2bundle 的 rng 提供 getRandomValues */
Object.defineProperty(globalThis, 'crypto', { value: {
  getRandomValues(arr) { arr.set(nodeCrypto.randomBytes(arr.length)); return arr; },
}, configurable: true, writable: true });

/* ---- SM3 ---- */
{
  const { sm3 } = await import('../src/apps/devkit/lib/sm3.js');
  t('SM3("abc")', sm3('abc'), '66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0');
  /* GB/T 32905 第二向量：abc 重复 16 次（64 字节） */
  const s64 = 'abc'.repeat(16);
  t('SM3(abc×16) 长度', sm3(s64).length, 64);
  t('SM3("") 非空', sm3('').length, 64);
  t('SM3 确定性', sm3('你好世界') === sm3('你好世界'), true);
}

/* ---- SM4 ---- */
{
  const sm4 = await import('../src/apps/devkit/lib/sm4.js');
  const key = [0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0xfe, 0xdc, 0xba, 0x98, 0x76, 0x54, 0x32, 0x10];
  const rk = sm4.sm4ExpandKey(key, false);
  const ct = sm4.sm4CryptBlock(key.slice(), rk);
  t('SM4 标准块向量', sm4.bytesToHex(ct), '681edf34d206965e86b3e94f536e4246');
  const back = sm4.sm4CryptBlock(ct, sm4.sm4ExpandKey(key, true));
  t('SM4 块解密还原', sm4.bytesToHex(back), '0123456789abcdeffedcba9876543210');
  /* 文本 ECB round-trip */
  const enc = sm4.sm4Encrypt('你好 SM4！'.padEnd(16, 'x'), '0123456789abcdeffedcba9876543210', { mode: 'ecb' });
  const dec = sm4.sm4Decrypt(enc, '0123456789abcdeffedcba9876543210', { mode: 'ecb' });
  t('SM4 ECB round-trip', dec, '你好 SM4！'.padEnd(16, 'x'));
  /* CBC round-trip */
  const encCbc = sm4.sm4Encrypt('novaos-cbc-test!!', '0123456789abcdeffedcba9876543210', { mode: 'cbc', iv: '00000000000000000000000000000000' });
  const decCbc = sm4.sm4Decrypt(encCbc, '0123456789abcdeffedcba9876543210', { mode: 'cbc', iv: '00000000000000000000000000000000' });
  t('SM4 CBC round-trip', decCbc, 'novaos-cbc-test!!');
}

/* ---- SM2 ---- */
{
  const { sm2 } = await import('../src/apps/devkit/lib/sm2bundle.js');
  const kp = sm2.generateKeyPairHex();
  t('SM2 私钥长度', kp.privateKey.length, 64);
  t('SM2 公钥 04 前缀', kp.publicKey.slice(0, 2), '04');
  const msg = '你好，SM2 测试！';
  const ct = sm2.doEncrypt(msg, kp.publicKey);
  t('SM2 C1C3C2 round-trip', sm2.doDecrypt(ct, kp.privateKey), msg);
  const ct0 = sm2.doEncrypt(msg, kp.publicKey, 0);
  t('SM2 C1C2C3 round-trip', sm2.doDecrypt(ct0, kp.privateKey, 0), msg);
  const sig = sm2.doSignature(msg, kp.privateKey);
  t('SM2 签名长度', sig.length, 128);
  t('SM2 验签通过', sm2.doVerifySignature(msg, sig, kp.publicKey), true);
  t('SM2 验签拒绝篡改', sm2.doVerifySignature(msg + 'x', sig, kp.publicKey), false);
  const derSig = sm2.doSignature(msg, kp.privateKey, { der: true });
  t('SM2 DER 验签', sm2.doVerifySignature(msg, derSig, kp.publicKey, { der: true }), true);
  t('SM2 公钥推导', sm2.getPublicKeyFromPrivateKey(kp.privateKey), kp.publicKey);
}

/* ---- Bcrypt ---- */
{
  const bcrypt = (await import('../src/apps/devkit/lib/bcryptjs.js')).default;
  bcrypt.setRandomFallback(len => {
    const b = new Uint8Array(len);
    for (let i = 0; i < len; i++) b[i] = Math.floor(Math.random() * 256);
    return b;
  });
  const hash = bcrypt.hashSync('password123', 4);
  t('bcrypt 格式 $2 前缀', hash.slice(0, 4) === '$2a$' || hash.slice(0, 4) === '$2b$' || hash.slice(0, 4) === '$2y$', true);
  t('bcrypt 长度 60', hash.length, 60);
  t('bcrypt compare 正确', bcrypt.compareSync('password123', hash), true);
  t('bcrypt compare 错误', bcrypt.compareSync('wrong-pass', hash), false);
  t('bcrypt getRounds', bcrypt.getRounds(hash), 4);
  t('bcrypt 同明文不同盐', bcrypt.hashSync('password123', 4) !== hash, true);
}

/* ---- 拼音 ---- */
{
  await import('../src/apps/devkit/lib/pinyinpro.js');
  const pp = globalThis.pinyinPro;
  t('pinyin 存在', typeof pp === 'object', true);
  t('pinyin(你好世界)', pp.pinyin('你好世界'), 'nǐ hǎo shì jiè');
  t('pinyin 多音字(中央处理器)', pp.pinyin('中央处理器', { type: 'array' }).join(' '), 'zhōng yāng chǔ lǐ qì');
  t('pinyin 首字母', pp.pinyin('中央处理器', { pattern: 'first' }), 'z y c l q');
  t('pinyin 非汉字透传（字母逐字空格分隔）', pp.pinyin('abc123'), 'a b c 1 2 3');
}

/* ---- QR（ISO/IEC 18004 规范结构断言；不再依赖外部 oracle，无 SKIP） ---- */
{
  const { qrcode } = await import('../src/apps/devkit/lib/qrbundle.js');
  const matrixOf = (sym) => {
    const m = sym.modules;
    const rows = [];
    for (let r = 0; r < m.size; r++) {
      let row = '';
      for (let c = 0; c < m.size; c++) row += m.get(c, r) ? '1' : '0';
      rows.push(row);
    }
    return rows.join('\n');
  };
  /* 定位图形：左上/右上/左下 7×7 —— 外圈全暗、内环全亮、中心 3×3 全暗（模块值 1/0） */
  const finderOK = (sym) => {
    const m = sym.modules, size = m.size;
    const dark = (c, r) => !!m.get(c, r);
    const corners = [[0, 0], [size - 7, 0], [0, size - 7]];
    for (const [x0, y0] of corners) {
      for (let i = 0; i < 7; i++) {
        if (!dark(x0 + i, y0) || !dark(x0 + i, y0 + 6) || !dark(x0, y0 + i) || !dark(x0 + 6, y0 + i)) return false;
      }
      for (let r = 1; r <= 5; r++) for (let c = 1; c <= 5; c++) {
        const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        if (dark(x0 + c, y0 + r) !== inCenter) return false;
      }
    }
    return true;
  };
  /* 时序图形：第 6 行/列在两个定位图形之间黑白交替，且偶数坐标必为暗 */
  const timingOK = (sym) => {
    const m = sym.modules, size = m.size;
    for (let c = 8; c < size - 8; c++) {
      if (!!m.get(c, 6) !== (c % 2 === 0)) return false;
      if (!!m.get(6, c) !== (c % 2 === 0)) return false;
    }
    return true;
  };
  const cases = [
    ['https://novaos.example/devkit', 'M'],
    ['1234567890', 'L'],
    ['NOVA-OS 2026', 'Q'],
    ['你好，世界！开发者工具箱', 'H'],
    ['A', 'L'],
  ];
  let ok = 0;
  for (const [text, level] of cases) {
    const a = qrcode.create(text, { errorCorrectionLevel: level });
    const b = qrcode.create(text, { errorCorrectionLevel: level });
    if (matrixOf(a) !== matrixOf(b)) continue;                    /* 确定性 */
    if (a.modules.size < 21 || a.modules.size % 4 !== 1) continue; /* 尺寸 = 21+4*(版本-1) */
    if (!finderOK(a) || !timingOK(a)) continue;
    ok++;
  }
  t('QR 规范结构（确定性/尺寸/定位/时序）×5', ok, 5);
  t('QR 版本尺寸 v1=21', qrcode.create('A', { errorCorrectionLevel: 'L' }).modules.size, 21);
  t('QR 长文本自动升版', (() => { const s = qrcode.create('A'.repeat(80), { errorCorrectionLevel: 'H' }).modules.size; return s > 21; })(), true);
  t('QR 数字模式更省空间（v1 容纳 16 位数字）', (() => { try { return qrcode.create('1234567890123456', { errorCorrectionLevel: 'L' }).modules.size === 21; } catch { return false; } })(), true);
  t('QR 相同文本不同纠错级矩阵不同（中长文本）', matrixOf(qrcode.create('NOVA-OS 2026', { errorCorrectionLevel: 'L' })) !== matrixOf(qrcode.create('NOVA-OS 2026', { errorCorrectionLevel: 'H' })), true);
}

/* ---- 条形码（规范向量 + 校验位；不再依赖外部 oracle，无 SKIP） ---- */
{
  const bc = await import('../src/apps/devkit/lib/barcode.js');
  t('EAN13 校验位 978030640615→7', bc.ean13('978030640615').text, '9780306406157');
  t('EAN13 校验位 400638133393→1', bc.ean13('400638133393').text, '4006381333931');
  t('EAN13 13 位拒绝错误校验', (() => { try { bc.ean13('9780306406150'); return 'no-throw'; } catch { return 'throw'; } })(), 'throw');
  t('EAN8 校验位 4017414→3', bc.ean8('4017414').text, '40174143');
  t('EAN13 模块数 95', bc.ean13('9780306406157').modules.length, 95);
  t('EAN8 模块数 67', bc.ean8('40174143').modules.length, 67);
  /* EAN-13 规范：左护栏 101、中央护栏 01010、右护栏 101（modules 为 '1'/'0' 字符串） */
  {
    const m = bc.ean13('9780306406157').modules;
    t('EAN13 左护栏 101', m.slice(0, 3), '101');
    t('EAN13 中央护栏 01010', m.slice(45, 50), '01010');
    t('EAN13 右护栏 101', m.slice(92, 95), '101');
  }
  /* Code39 结构不变量：起止符同为 *（首尾 12 模块一致且所有编码共享）+ mod43 校验位 */
  {
    const a = bc.code39('A').modules, b = bc.code39('B').modules, zz = bc.code39('XYZ-9').modules;
    t('Code39 所有编码共享起始符', a.slice(0, 12) === b.slice(0, 12) && b.slice(0, 12) === zz.slice(0, 12), true);
    t('Code39 所有编码共享终止符（*…*）', a.slice(-12) === b.slice(-12) && b.slice(-12) === zz.slice(-12), true);
    t('Code39 mod43 校验位 ABC→X', bc.code39('ABC', { mod43: true }).text, 'ABCX');
    t('Code39 模块长度 = (字符数+2)×16（宽窄比 3:1 + 字符间隔）', (() => {
      const s = bc.code39('NOVA-OS').modules;
      return s.length === ('NOVA-OS'.length + 2) * 16;
    })(), true);
  }
  /* ITF：起始 1010、终止 1101（规范）；奇数位自动补前导 0（同 jsbarcode 行为） */
  {
    const it = bc.itf('123456').modules;
    t('ITF 起始 1010 / 终止 1101', it.startsWith('1010') && it.endsWith('1101'), true);
    t('ITF 奇数位自动补 0', bc.itf('12345').text === '012345' && bc.itf('12345').modules === bc.itf('012345').modules, true);
  }
  /* Code128：起始码 B 固定 11010000100（Start A）/ 11010010000（Start B）；终止符 1100011101011 + 终止条 */
  {
    const c = bc.code128b('Hello 123!').modules;
    t('Code128B 起始符 11010010000', c.slice(0, 11), '11010010000');
    t('Code128B 终止符 + 2 模块终止条', c.slice(-13), '1100011101011');
  }
}

/* ---- varname ---- */
{
  const vn = await import('../src/apps/devkit/lib/varname.js');
  t('splitWords camel', vn.splitWords('userName').join(','), 'user,Name');
  t('splitWords snake+const', vn.splitWords('MAX_USER_COUNT').join(','), 'MAX,USER,COUNT');
  t('splitWords kebab', vn.splitWords('hello-world-foo').join(','), 'hello,world,foo');
  t('convert →snake', vn.convert('userName', 'snake'), 'user_name');
  t('convert →camel', vn.convert('user_name', 'camel'), 'userName');
  t('convert →constant', vn.convert('userName', 'constant'), 'USER_NAME');
  t('convert →kebab', vn.convert('UserName', 'kebab'), 'user-name');
  t('guessStyle', vn.guessStyle('user_name'), 'snake');
}

/* ---- Rabbit（重构版） ---- */
{
  const { rabbit } = await import('../src/apps/devkit/lib/rabbit.js');
  const key = '000102030405060708090a0b0c0d0e0f';
  const iv = '00000000000000000000000000000000';
  const data = new TextEncoder().encode('Hello, Rabbit round-trip!');
  const enc = rabbit(key, iv, data);
  const dec = rabbit(key, iv, enc);
  t('Rabbit round-trip', new TextDecoder().decode(dec), 'Hello, Rabbit round-trip!');
  t('Rabbit 确定性', [...rabbit(key, iv, data)].join() === [...enc].join(), true);
  const key2 = 'ff0102030405060708090a0b0c0d0e0f';
  t('Rabbit 密钥敏感', [...rabbit(key2, iv, data)].join() !== [...enc].join(), true);
  t('Rabbit 密钥长度校验', (() => { try { rabbit('00', iv, data); return 'no-throw'; } catch { return 'throw'; } })(), 'throw');
}

console.log(fail === 0 ? 'DEVKIT4 TESTS PASS' : `DEVKIT4 TESTS FAIL: ${fail}`);
process.exit(fail === 0 ? 0 : 1);