/* 校验和算法：CRC-8(0x07) / CRC-16-CCITT-FALSE / CRC-32(IEEE 反射) / LRC / BCC
 * 输入 string（UTF-8 字节）或 hex 字符串（hex=true 时）；node 可测，无 DOM。
 */

function toBytes(input, hex) {
  if (hex) {
    const s = String(input == null ? '' : input).replace(/[\s,]/g, '');
    if (!/^(?:[0-9a-fA-F]{2})*$/.test(s)) throw new Error('非法十六进制输入（需偶数个 0-9a-f）');
    const out = [];
    for (let i = 0; i < s.length; i += 2) out.push(parseInt(s.slice(i, i + 2), 16));
    return out;
  }
  return Array.from(new TextEncoder().encode(String(input == null ? '' : input)));
}

function pack(value, hexDigits) {
  const v = value >>> 0;
  return {
    hex: v.toString(16).toUpperCase().padStart(hexDigits, '0'),
    dec: v,
    bin: v.toString(2).padStart(hexDigits * 4, '0'),
  };
}

/* CRC-8：poly 0x07，init 0，MSB 在前，无反射，无最终异或 */
export function crc8(input, hex = false) {
  let c = 0;
  for (const b of toBytes(input, hex)) {
    c ^= b & 0xFF;
    for (let i = 0; i < 8; i++) c = (c & 0x80) ? (((c << 1) ^ 0x07) & 0xFF) : ((c << 1) & 0xFF);
  }
  return pack(c, 2);
}

/* CRC-16-CCITT-FALSE：poly 0x1021，init 0xFFFF，MSB 在前，无反射，无最终异或 */
export function crc16CcittFalse(input, hex = false) {
  let c = 0xFFFF;
  for (const b of toBytes(input, hex)) {
    c ^= (b & 0xFF) << 8;
    for (let i = 0; i < 8; i++) c = (c & 0x8000) ? (((c << 1) ^ 0x1021) & 0xFFFF) : ((c << 1) & 0xFFFF);
  }
  return pack(c, 4);
}

/* CRC-32（IEEE）：poly 0xEDB88320（反射），init/xorout 0xFFFFFFFF，LSB 在前 */
export function crc32(input, hex = false) {
  let c = 0xFFFFFFFF;
  for (const b of toBytes(input, hex)) {
    c ^= b & 0xFF;
    for (let i = 0; i < 8; i++) c = (c & 1) ? ((c >>> 1) ^ 0xEDB88320) : (c >>> 1);
  }
  return pack((c ^ 0xFFFFFFFF) >>> 0, 8);
}

/* LRC：字节和 mod 256 后取补（(0x100 - sum) & 0xFF） */
export function lrc(input, hex = false) {
  let s = 0;
  for (const b of toBytes(input, hex)) s = (s + b) & 0xFF;
  return pack((0x100 - s) & 0xFF, 2);
}

/* BCC：字节异或和 */
export function bcc(input, hex = false) {
  let x = 0;
  for (const b of toBytes(input, hex)) x ^= b & 0xFF;
  return pack(x, 2);
}