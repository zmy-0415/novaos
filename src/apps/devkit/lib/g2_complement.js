/* NovaOS 开发者工具箱：原码/反码/补码纯算法 */

/**
 * complements(int, bits)  bits ∈ {8,16,32,64}
 * → { value, bits, negative,
 *     orig: {bin, hex}, inverse: {bin, hex}, twos: {bin, hex} }
 * 原码/反码：符号位（1 负）+ 数值位；正数三者相同（除符号位 0）。
 * 补码 hex 为位宽内无符号解释。
 */
export function complements(int, bits) {
  const b = Number(bits);
  if (![8, 16, 32, 64].includes(b)) throw new Error('位宽须为 8/16/32/64');
  const n = Number(int);
  if (!Number.isInteger(n)) throw new Error('须为整数');
  const max = 2n ** (BigInt(b) - 1n) - 1n;
  const min = -(2n ** (BigInt(b) - 1n));
  const bn = BigInt(n);
  if (bn > max || bn < min) throw new Error(`超出 ${b} 位有符号范围`);

  const neg = bn < 0n;
  const mag = (neg ? -bn : bn);
  const magBin = mag.toString(2).padStart(b - 1, '0');
  /* 原码/反码无法表示最小负值 -2^(b-1)（数值位溢出）；补码可以 */
  const origInverseRepresentable = magBin.length <= b - 1;

  let origBin = null, invBin = null;
  if (origInverseRepresentable) {
    const signBit = neg ? '1' : '0';
    origBin = signBit + magBin;
    /* 反码：负数数值位取反 */
    const invMag = neg ? [...magBin].map(c => (c === '0' ? '1' : '0')).join('') : magBin;
    invBin = signBit + invMag;
  }
  /* 补码：正数同原码；负数 = 模 2^b */
  const twosBigInt = neg ? ((1n << BigInt(b)) + bn) : bn;
  const twosBin = twosBigInt.toString(2).padStart(b, '0').slice(-b);

  const hexOf = (binStr) => {
    const v = BigInt('0b' + binStr);
    return '0x' + v.toString(16).toUpperCase().padStart(Math.ceil(b / 4), '0');
  };
  return {
    value: n,
    bits: b,
    negative: neg,
    orig: origBin ? { bin: origBin, hex: hexOf(origBin) } : null,
    inverse: invBin ? { bin: invBin, hex: hexOf(invBin) } : null,
    twos: { bin: twosBin, hex: hexOf(twosBin) },
  };
}