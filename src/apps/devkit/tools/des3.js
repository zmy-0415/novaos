/* 开发者工具箱：Triple DES - 加密/解密 */
import { buildBlockCipherTool } from './blockcipherui.js';
import { des3Ecb, des3Cbc } from '../lib/des3.js';

export default {
  id: 'des3',
  name: 'Triple DES',
  setup(box) {
    buildBlockCipherTool(box, {
      name: '3DES',
      cipher: {
        keyBytes: [16, 24],
        ecb: (k, d, dec) => des3Ecb(k, d, dec),
        cbc: (k, iv, d, dec) => des3Cbc(k, iv, d, dec),
      },
      keyPlaceholder: '3DES 密钥（16 字节 K1K2 或 24 字节 K1K2K3 = 32/48 hex 字符）',
      defaultKey: '133457799BBCDFF1' + '0000000000000000' + '133457799BBCDFF1',
    });
  },
};