/* NovaOS 开发者工具箱：3DES（EDE3）纯 JS 实现，构建于 lib/des.js
 * 24 位组密钥：K1,K2,K3（16 字节密钥视为 K1,K2,K1）；解密 = D_K1(E_K2(D_K3(C)) 的逆。
 * 与 node crypto 的 des-ede3 / des-ede3-cbc 交叉验证（tools/test_devkit3b.mjs）。
 */
import { desBlock } from './des.js';

/**
 * 3DES EDE 单块。keyBytes: 16 字节（视为 K1,K2,K1）或 24 字节（K1,K2,K3）。
 * 加密：E_K3(D_K2(E_K1(block)))；解密：D_K1(E_K2(D_K3(block)))。
 */
export function des3Block(keyBytes, blockBytes, decrypt = false) {
  if (keyBytes.length !== 16 && keyBytes.length !== 24) throw new Error('3DES 密钥须为 16 或 24 字节');
  const k1 = keyBytes.subarray(0, 8);
  const k2 = keyBytes.subarray(8, 16);
  const k3 = keyBytes.length === 24 ? keyBytes.subarray(16, 24) : k1;
  if (!decrypt) {
    let b = desBlock(k1, blockBytes, false);
    b = desBlock(k2, b, true);
    b = desBlock(k3, b, false);
    return b;
  }
  let b = desBlock(k3, blockBytes, true);
  b = desBlock(k2, b, false);
  b = desBlock(k1, b, true);
  return b;
}

export function des3Ecb(keyBytes, dataBytes, decrypt = false) {
  if (dataBytes.length % 8 !== 0) throw new Error('ECB 数据长度须为 8 的倍数');
  const out = new Uint8Array(dataBytes.length);
  for (let i = 0; i < dataBytes.length; i += 8) {
    out.set(des3Block(keyBytes, dataBytes.subarray(i, i + 8), decrypt), i);
  }
  return out;
}

export function des3Cbc(keyBytes, ivBytes, dataBytes, decrypt = false) {
  if (ivBytes.length !== 8) throw new Error('IV 须为 8 字节');
  if (dataBytes.length % 8 !== 0) throw new Error('CBC 数据长度须为 8 的倍数');
  const out = new Uint8Array(dataBytes.length);
  let prev = ivBytes;
  for (let i = 0; i < dataBytes.length; i += 8) {
    const blk = dataBytes.subarray(i, i + 8);
    if (!decrypt) {
      const xored = new Uint8Array(8);
      for (let j = 0; j < 8; j++) xored[j] = blk[j] ^ prev[j];
      const enc = des3Block(keyBytes, xored, false);
      out.set(enc, i);
      prev = enc;
    } else {
      const dec = des3Block(keyBytes, blk, true);
      for (let j = 0; j < 8; j++) out[i + j] = dec[j] ^ prev[j];
      prev = blk;
    }
  }
  return out;
}