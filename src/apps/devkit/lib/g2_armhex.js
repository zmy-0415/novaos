/* NovaOS 开发者工具箱：ARM 机器码字 ↔ 字节序列（端序）纯算法 */

function parseHex(s) {
  const clean = String(s || '').replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0) throw new Error('hex 长度须为偶数');
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.substr(i * 2, 2), 16);
  return bytes;
}

/** 'E59F0000' + 'le'|'be' → 字节数组（le: 低字节在前） */
export function wordToBytes(hexWord, endian) {
  const bytes = parseHex(hexWord);
  if (bytes.length !== 4) throw new Error('ARM 字须为 4 字节（8 个 hex 字符），收到 ' + bytes.length);
  return endian === 'be' ? Array.from(bytes) : Array.from(bytes).reverse();
}

/** 字节数组 + 端序 → 32 位字 hex（大写，无 0x） */
export function bytesToWord(bytes, endian) {
  const arr = Array.from(bytes);
  if (arr.length !== 4) throw new Error('须为 4 字节');
  const b = endian === 'be' ? arr : arr.slice().reverse();
  return b.map(x => (x & 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** 'E59F0000' → '11100101 10011111 00000000 00000000'（按字节分组的 32bit 二进制） */
export function wordToBin(hexWord) {
  const bytes = parseHex(hexWord);
  return Array.from(bytes).map(b => b.toString(2).padStart(8, '0')).join(' ');
}

/** 32 位字 hex → 字段拆解（Rn/Rm 等 ARM 数据处理指令的通用字段，仅按位展示） */
export function wordFields(hexWord) {
  const bytes = parseHex(hexWord);
  const word = (bytes[0] << 24 | bytes[1] << 16 | bytes[2] << 8 | bytes[3]) >>> 0;
  return {
    word: '0x' + word.toString(16).toUpperCase().padStart(8, '0'),
    bin: word.toString(2).padStart(32, '0').replace(/(.{4})(?=.)/g, '$1 '),
    bits31_25: ((word >>> 25) & 0x7f).toString(2).padStart(7, '0'),
    bits24_20: ((word >>> 20) & 0x1f).toString(2).padStart(5, '0'),
    bits19_15: ((word >>> 15) & 0x1f).toString(2).padStart(5, '0'),
    bits11_10: ((word >>> 10) & 0x3).toString(2).padStart(2, '0'),
    bits9_4: ((word >>> 4) & 0x3f).toString(2).padStart(6, '0'),
    bits3_0: (word & 0xf).toString(2).padStart(4, '0'),
  };
}