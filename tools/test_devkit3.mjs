/* 开发者工具箱 G3a 自测：MD5 / SHA / HMAC / RC4
 * 策略：MD5/SHA/HMAC 以 node 内置 crypto 为 oracle 交叉验证（多组输入含中文/长串）；
 * 另附 RFC 标准向量；RC4 用经典向量。
 */
import nodeCrypto from 'crypto';
import { md5, hex } from '../src/apps/devkit/lib/md5.js';
import { sha1, sha256, sha384, sha512 } from '../src/apps/devkit/lib/sha.js';
import { hmac } from '../src/apps/devkit/lib/hmac.js';
import { rc4Bytes } from '../src/apps/devkit/lib/rc4.js';

let fail = 0;
const t = (name, got, want) => {
  const ok = String(got).toLowerCase() === String(want).toLowerCase();
  console.log((ok ? 'OK   ' : 'FAIL ') + name);
  if (!ok) { fail++; console.log('  got : ' + got); console.log('  want: ' + want); }
};

const SAMPLES = ['', 'abc', 'a', 'The quick brown fox jumps over the lazy dog', '你好，NovaOS 🎉', 'x'.repeat(1000)];

/* oracle 交叉验证 */
for (const s of SAMPLES) {
  const label = s.length > 12 ? s.slice(0, 12) + '…' : JSON.stringify(s);
  t(`MD5 oracle ${label}`, md5(s), nodeCrypto.createHash('md5').update(s, 'utf8').digest('hex'));
  t(`SHA-1 oracle ${label}`, sha1(s), nodeCrypto.createHash('sha1').update(s, 'utf8').digest('hex'));
  t(`SHA-256 oracle ${label}`, sha256(s), nodeCrypto.createHash('sha256').update(s, 'utf8').digest('hex'));
  t(`SHA-384 oracle ${label}`, sha384(s), nodeCrypto.createHash('sha384').update(s, 'utf8').digest('hex'));
  t(`SHA-512 oracle ${label}`, sha512(s), nodeCrypto.createHash('sha512').update(s, 'utf8').digest('hex'));
  t(`HMAC-SHA256 oracle ${label}`, hmac('sha256', 'k' + s, s), nodeCrypto.createHmac('sha256', 'k' + s).update(s, 'utf8').digest('hex'));
  t(`HMAC-MD5 oracle ${label}`, hmac('md5', 'k' + s, s), nodeCrypto.createHmac('md5', 'k' + s).update(s, 'utf8').digest('hex'));
  t(`HMAC-SHA512 oracle ${label}`, hmac('sha512', 'k' + s, s), nodeCrypto.createHmac('sha512', 'k' + s).update(s, 'utf8').digest('hex'));
}

/* RFC 标准向量 */
t('MD5("") RFC', md5(''), 'd41d8cd98f00b204e9800998ecf8427e');
t('SHA-1("abc") RFC', sha1('abc'), 'a9993e364706816aba3e25717850c26c9cd0d89d');
t('SHA-256("abc") RFC', sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
const k0b = String.fromCharCode(0x0b).repeat(20);
t('HMAC-SHA256 RFC4231#1', hmac('sha256', k0b, 'Hi There'), 'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7');

/* RC4 经典向量 */
const enc = new TextEncoder();
const rc4h = (k, p) => hex(rc4Bytes(enc.encode(k), enc.encode(p)));
t('RC4 Key/Plaintext', rc4h('Key', 'Plaintext'), 'bbf316e8d940af0ad3');
t('RC4 Wiki/pedia', rc4h('Wiki', 'pedia'), '1021bf0420');
t('RC4 Secret/Attack at dawn', rc4h('Secret', 'Attack at dawn'), '45a01f645fc35b383552544b9bf5');

console.log(fail === 0 ? 'DEVKIT3 TESTS PASS' : `DEVKIT3 TESTS FAIL: ${fail}`);
process.exit(fail === 0 ? 0 : 1);