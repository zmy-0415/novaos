/* NovaOS 开发者工具箱：IPv6 纯算法（BigInt） */

/** '2001:db8::1' → '2001:0db8:0000:0000:0000:0000:0000:0001'；非法抛错 */
export function expand6(addr) {
  let s = String(addr).trim();
  /* 去掉 %zone */
  const zi = s.indexOf('%');
  if (zi >= 0) s = s.slice(0, zi);
  /* IPv4 结尾内嵌形式 */
  const dotIdx = s.lastIndexOf('.');
  if (dotIdx >= 0) {
    const v4re = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
    const m = v4re.exec(s);
    if (!m) throw new Error('非法 IPv6（内嵌 IPv4 无效）：' + addr);
    for (let i = 1; i <= 4; i++) if (Number(m[i]) > 255) throw new Error('内嵌 IPv4 段超出 0-255');
    const hex1 = (Number(m[1]) * 256 + Number(m[2])).toString(16).padStart(4, '0');
    const hex2 = (Number(m[3]) * 256 + Number(m[4])).toString(16).padStart(4, '0');
    s = s.slice(0, m.index) + hex1 + ':' + hex2;
  }
  if (s.split('::').length > 2) throw new Error('非法 IPv6（多个 ::）：' + addr);
  let head = [], tail = [];
  if (s.includes('::')) {
    const [l, r] = s.split('::');
    head = l ? l.split(':') : [];
    tail = r ? r.split(':') : [];
  } else {
    head = s.split(':');
  }
  const groups = head.concat(tail);
  if (groups.some(g => !/^[0-9a-fA-F]{1,4}$/.test(g))) throw new Error('非法 IPv6 组：' + addr);
  const missing = 8 - groups.length;
  if (missing < 0 || (s.includes('::') ? missing < 1 : missing !== 0)) throw new Error('非法 IPv6（组数错误）：' + addr);
  const full = head.concat(Array(missing).fill('0'), tail);
  return full.map(g => g.toLowerCase().padStart(4, '0')).join(':');
}

/** 完整形式 → 最短压缩形式（RFC 5952：最长零段优先，靠左） */
export function compress6(addr) {
  const full = expand6(addr).split(':');
  let bestStart = -1, bestLen = 0, curStart = -1, curLen = 0;
  for (let i = 0; i < 8; i++) {
    if (full[i] === '0000') {
      if (curStart < 0) curStart = i;
      curLen++;
      if (curLen > bestLen) { bestLen = curLen; bestStart = curStart; }
    } else { curStart = -1; curLen = 0; }
  }
  if (bestLen < 2) return full.map(g => g.replace(/^0+(?=.)/, '')).join(':');
  const head = full.slice(0, bestStart).map(g => g.replace(/^0+(?=.)/, ''));
  const tail = full.slice(bestStart + bestLen).map(g => g.replace(/^0+(?=.)/, ''));
  return head.join(':') + '::' + tail.join(':');
}

/**
 * prefixInfo('2001:db8::', 32)
 * → { network: '2001:db8::'（压缩）, hostBits: 96, hostCountHex: '1' + '0'×24, hostCountDec }
 */
export function prefixInfo(addr, prefixLen) {
  const p = Number(prefixLen);
  if (!Number.isInteger(p) || p < 0 || p > 128) throw new Error('前缀长度须为 0-128 整数');
  const groups = expand6(addr).split(':').map(g => parseInt(g, 16));
  /* 网络地址：前缀保留，其余置 0 */
  const net = groups.slice();
  let bitsLeft = p;
  for (let i = 0; i < 8; i++) {
    if (bitsLeft >= 16) { bitsLeft -= 16; }
    else if (bitsLeft > 0) { net[i] &= (0xffff << (16 - bitsLeft)) & 0xffff; bitsLeft = 0; }
    else net[i] = 0;
  }
  const network = compress6(net.map(g => g.toString(16).padStart(4, '0')).join(':'));
  const hostBits = 128 - p;
  const hostCount = 1n << BigInt(hostBits);
  return {
    network,
    hostBits,
    hostCountHex: hostCount.toString(16),
    hostCountDec: hostCount.toString(),
  };
}