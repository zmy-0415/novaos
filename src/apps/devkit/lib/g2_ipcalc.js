/* NovaOS 开发者工具箱：IPv4 网络计算纯算法 */

export function ipv4ToU32(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(s).trim());
  if (!m) throw new Error('非法 IPv4 地址：' + s);
  let n = 0;
  for (let i = 1; i <= 4; i++) {
    const part = Number(m[i]);
    if (part > 255) throw new Error('IPv4 段超出 0-255：' + m[i]);
    n = n * 256 + part;
  }
  return n >>> 0;
}

export function u32ToIpv4(n) {
  n = n >>> 0;
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

/** 点分掩码或前缀长度（0-32）→ u32 掩码 */
export function parseMask(s) {
  const t = String(s).trim();
  if (/^\d{1,2}$/.test(t)) {
    const p = Number(t);
    if (p > 32) throw new Error('前缀长度超出 0-32');
    return p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0;
  }
  return ipv4ToU32(t);
}

export function ipClass(ip) {
  const first = ipv4ToU32(ip) >>> 24;
  if (first < 128) return 'A';
  if (first < 192) return 'B';
  if (first < 224) return 'C';
  if (first < 240) return 'D（组播）';
  return 'E（保留）';
}

/**
 * calcIpv4('192.168.1.130/26') 或 calcIpv4('192.168.1.130', '255.255.255.192')
 * → { prefix, mask, network, broadcast, firstHost, lastHost, hosts, wildcard, ipBin, maskBin, class }
 */
export function calcIpv4(ipOrCidr, maskArg) {
  let ip, mask;
  if (maskArg != null && maskArg !== '') {
    ip = ipOrCidr; mask = parseMask(maskArg);
  } else {
    const parts = String(ipOrCidr).split('/');
    ip = parts[0];
    mask = parts.length > 1 ? parseMask(parts[1]) : 0xffffffff;
  }
  const ipN = ipv4ToU32(ip);
  const net = (ipN & mask) >>> 0;
  const wild = (~mask) >>> 0;
  const bcast = (net | wild) >>> 0;
  const hostBits = 32 - countBits(mask);
  /* 可用主机数：/32 → 1；/31 → 2（RFC 3021 点对点）；其余去掉网络位与广播位 */
  const hostCount = hostBits === 0 ? 1 : hostBits === 1 ? 2 : 2 ** hostBits - 2;
  const firstHost = hostCount <= 2 ? u32ToIpv4(net) : u32ToIpv4((net + 1) >>> 0);
  const lastHost = hostCount <= 2 ? u32ToIpv4(bcast) : u32ToIpv4((bcast - 1) >>> 0);
  return {
    prefix: countBits(mask),
    mask: u32ToIpv4(mask),
    network: u32ToIpv4(net),
    broadcast: u32ToIpv4(bcast),
    firstHost,
    lastHost,
    hosts: hostCount,
    wildcard: u32ToIpv4(wild),
    ipBin: toBin(ipN),
    maskBin: toBin(mask),
    class: ipClass(ip),
  };
}

function countBits(mask) {
  let c = 0;
  for (let i = 31; i >= 0; i--) if ((mask >>> i) & 1) c++;
  return c;
}

export function toBin(n) {
  let s = '';
  for (let i = 7; i >= 0; i--) s += ((n >>> (i * 4)) & 15).toString(2).padStart(4, '0') + (i ? ' ' : '');
  return s.trim();
}