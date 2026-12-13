/* 开发者工具箱：DES - 加密/解密 */
import { buildBlockCipherTool } from './blockcipherui.js';
import { desEcb, desCbc } from '../lib/des.js';

export default {
  id: 'des',
  name: 'DES',
  setup(box) {
    buildBlockCipherTool(box, {
      name: 'DES',
      cipher: {
        keyBytes: [8],
        ecb: (k, d, dec) => desEcb(k, d, dec),
        cbc: (k, iv, d, dec) => desCbc(k, iv, d, dec),
      },
      keyPlaceholder: 'DES 密钥（8 字节 = 16 hex 字符），如 133457799BBCDFF1',
      defaultKey: '133457799BBCDFF1',
    });
  },
};