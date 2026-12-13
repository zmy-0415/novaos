/* 条形码编码纯函数：EAN-13 / EAN-8 / Code39 / ITF(交插25) / Code128-B
 * 编码表为 ISO/IEC 公开标准数据（与 jsbarcode 等实现交叉验证）。
 * 返回 modules 字符串：'1'=深色模块，'0'=浅色模块，每字符 1 模块宽。
 */

/* ---------- EAN（GS1） ---------- */
const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011',
  '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_G = ['0100111', '0110011', '0011011', '0100001', '0011101',
  '0111001', '0000101', '0010001', '0001001', '0010111'];
const EAN_R = ['1110010', '1100110', '1101100', '1000010', '1011100',
  '1001110', '1010000', '1000100', '1001000', '1110100'];
/* EAN-13 前 6 位（含校验位共 13 位）的 L/G 奇偶模式 */
const EAN13_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG',
  'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

function eanCheckDigit(digits12) {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = digits12.charCodeAt(i) - 48;
    sum += d * (i % 2 === 0 ? 1 : 3);
  }
  return (10 - (sum % 10)) % 10;
}

/** EAN-13：输入 12 位（自动补校验位）或 13 位（校验最后一位） */
export function ean13(data) {
  let d = String(data == null ? '' : data).replace(/\s+/g, '');
  if (!/^\d{12,13}$/.test(d)) throw new Error('EAN-13 须为 12 或 13 位数字');
  if (d.length === 13) {
    const expect = eanCheckDigit(d.slice(0, 12));
    if (expect !== d.charCodeAt(12) - 48) throw new Error('EAN-13 校验位错误（应为 ' + expect + '）');
  } else {
    d += String(eanCheckDigit(d));
  }
  const parity = EAN13_PARITY[d.charCodeAt(0) - 48];
  let modules = '101';
  for (let i = 0; i < 6; i++) {
    const digit = d.charCodeAt(i + 1) - 48;
    modules += parity[i] === 'L' ? EAN_L[digit] : EAN_G[digit];
  }
  modules += '01010';
  for (let i = 0; i < 6; i++) {
    modules += EAN_R[d.charCodeAt(i + 7) - 48];
  }
  modules += '101';
  return { modules, text: d };
}

/** EAN-8：输入 7 位（自动补校验位）或 8 位 */
export function ean8(data) {
  let d = String(data == null ? '' : data).replace(/\s+/g, '');
  if (!/^\d{7,8}$/.test(d)) throw new Error('EAN-8 须为 7 或 8 位数字');
  if (d.length === 8) {
    /* EAN-8 校验位算法：前 7 位赋权 3,1,3,1,3,1,3 */
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += (d.charCodeAt(i) - 48) * (i % 2 === 0 ? 3 : 1);
    const check = (10 - (sum % 10)) % 10;
    if (check !== d.charCodeAt(7) - 48) throw new Error('EAN-8 校验位错误（应为 ' + check + '）');
  } else {
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += (d.charCodeAt(i) - 48) * (i % 2 === 0 ? 3 : 1);
    d += String((10 - (sum % 10)) % 10);
  }
  let modules = '101';
  for (let i = 0; i < 4; i++) modules += EAN_L[d.charCodeAt(i) - 48];
  modules += '01010';
  for (let i = 0; i < 4; i++) modules += EAN_R[d.charCodeAt(i + 4) - 48];
  modules += '101';
  return { modules, text: d };
}

/* ---------- Code 39 ---------- */
const C39_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*';
const C39_ENC = [
  20957, 29783, 23639, 30485, 20951, 29813, 23669, 20855, 29789, 23645,
  29975, 23831, 30533, 22295, 30149, 24005, 21623, 29981, 23837, 22301,
  30023, 23879, 30545, 22343, 30161, 24017, 21959, 30065, 23921, 22385,
  29015, 18263, 29141, 17879, 29045, 18293, 17783, 29021, 18269, 17477,
  17489, 17681, 20753, 35770,
];

/** Code39：字符集 0-9 A-Z - . 空格 $ / + %；mod43 选项追加校验字符 */
export function code39(data, opts = {}) {
  let d = String(data == null ? '' : data).toUpperCase();
  if (!d) throw new Error('Code39 输入为空');
  for (const ch of d) {
    if (C39_CHARS.indexOf(ch) === -1 || ch === '*') throw new Error('Code39 不支持字符: ' + ch);
  }
  if (opts.mod43) {
    let sum = 0;
    for (const ch of d) sum += C39_CHARS.indexOf(ch);
    d += C39_CHARS[sum % 43];
  }
  let modules = C39_ENC[C39_CHARS.indexOf('*')].toString(2);
  for (const ch of d) {
    modules += C39_ENC[C39_CHARS.indexOf(ch)].toString(2) + '0';
  }
  modules += C39_ENC[C39_CHARS.indexOf('*')].toString(2);
  return { modules, text: d };
}

/* ---------- ITF（交插 2 of 5） ---------- */
const ITF_START = '1010';
const ITF_END = '11101';
const ITF_DIGITS = ['00110', '10001', '01001', '11000', '00101',
  '10100', '01100', '00011', '10010', '01010'];

/** ITF：偶数位数字（不足前补 0） */
export function itf(data) {
  let d = String(data == null ? '' : data).replace(/\s+/g, '');
  if (!/^\d*$/.test(d)) throw new Error('ITF 仅支持数字');
  if (!d) throw new Error('ITF 输入为空');
  if (d.length % 2) d = '0' + d;
  let modules = ITF_START;
  for (let i = 0; i < d.length; i += 2) {
    const first = ITF_DIGITS[d.charCodeAt(i) - 48];
    const second = ITF_DIGITS[d.charCodeAt(i + 1) - 48];
    for (let j = 0; j < 5; j++) {
      modules += (first[j] === '1' ? '111' : '1') + (second[j] === '1' ? '000' : '0');
    }
  }
  modules += ITF_END;
  return { modules, text: d };
}

/* ---------- Code 128（B 字符集） ---------- */
const C128_BARS = [
  11011001100, 11001101100, 11001100110, 10010011000, 10010001100,
  10001001100, 10011001000, 10011000100, 10001100100, 11001001000,
  11001000100, 11000100100, 10110011100, 10011011100, 10011001110,
  10111001100, 10011101100, 10011100110, 11001110010, 11001011100,
  11001001110, 11011100100, 11001110100, 11101101110, 11101001100,
  11100101100, 11100100110, 11101100100, 11100110100, 11100110010,
  11011011000, 11011000110, 11000110110, 10100011000, 10001011000,
  10001000110, 10110001000, 10001101000, 10001100010, 11010001000,
  11000101000, 11000100010, 10110111000, 10110001110, 10001101110,
  10111011000, 10111000110, 10001110110, 11101110110, 11010001110,
  11000101110, 11011101000, 11011100010, 11011101110, 11101011000,
  11101000110, 11100010110, 11101101000, 11101100010, 11100011010,
  11101111010, 11001000010, 11110001010, 10100110000, 10100001100,
  10010110000, 10010000110, 10000101100, 10000100110, 10110010000,
  10110000100, 10011010000, 10011000010, 10000110100, 10000110010,
  11000010010, 11001010000, 11110111010, 11000010100, 10001111010,
  10100111100, 10010111100, 10010011110, 10111100100, 10011110100,
  10011110010, 11110100100, 11110010100, 11110010010, 11011011110,
  11011110110, 11110110110, 10101111000, 10100011110, 10001011110,
  10111101000, 10111100010, 11110101000, 11110100010, 10111011110,
  10111101110, 11101011110, 11110101110, 11010000100, 11010010000,
  11010011100, 1100011101011,
];
const C128_START_B = 104;
const C128_STOP = 106;

/** Code128 B 字符集：ASCII 32–126 可见字符（不含控制符/中文）
 * 注意：BARS 表值是“十进制数字书写”的 0/1 模式（如 11010010000），取 String() 即模式串。 */
export function code128b(data) {
  const d = String(data == null ? '' : data);
  if (!d) throw new Error('Code128 输入为空');
  const values = [];
  for (const ch of d) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code > 126) throw new Error('Code128-B 不支持字符: ' + JSON.stringify(ch) + '（仅 ASCII 32-126）');
    values.push(code - 32);
  }
  let checksum = C128_START_B;
  values.forEach((v, i) => { checksum += (i + 1) * v; });
  checksum %= 103;
  let modules = String(C128_BARS[C128_START_B]);
  for (const v of values) modules += String(C128_BARS[v]);
  modules += String(C128_BARS[checksum]);
  modules += String(C128_BARS[C128_STOP]);
  return { modules, text: d };
}

export const BARCODE_TYPES = ['ean13', 'ean8', 'code39', 'itf', 'code128b'];