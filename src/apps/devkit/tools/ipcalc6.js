/* 开发者工具箱：IP 网络计算器 - IPv6 */
import { el, inp, row, btn, hint, copy } from '../ui.js';
import { expand6, compress6, prefixInfo } from '../lib/g2_ipcalc6.js';

export default {
  id: 'ipcalc6',
  name: 'IP网络计算器 - IPv6',
  setup(box) {
    const addrIn = inp({ placeholder: '2001:db8::1', value: '2001:db8::1', class: 'mono grow' });
    const prefixIn = inp({ type: 'number', min: '0', max: '128', value: '32', class: 'mono', style: { width: '90px' } });
    const table = el('div', { class: 'dev-scroll' });
    const msg = el('div', { class: 'hint', text: '' });

    const render = () => {
      table.textContent = '';
      try {
        const addr = addrIn.value.trim();
        const expanded = expand6(addr);
        const compressed = compress6(addr);
        const info = prefixInfo(addr, Number(prefixIn.value));
        msg.textContent = ''; msg.className = 'hint';
        const rows = [
          ['完整形式', expanded],
          ['压缩形式', compressed],
          ['前缀长度', '/' + (128 - info.hostBits)],
          ['网络地址', info.network],
          ['主机位', String(info.hostBits) + ' bit'],
          ['地址数量 (hex)', '2^' + info.hostBits + ' = 0x' + info.hostCountHex],
          ['地址数量 (十进制近似)', info.hostCountDec.length > 40 ? info.hostCountDec.slice(0, 37) + '…' : info.hostCountDec],
        ];
        const tbl = el('table', { class: 'dev-table' });
        for (const [k, v] of rows) {
          tbl.append(el('tr', {},
            el('td', { class: 'hint', text: k }),
            el('td', { class: 'mono', text: v }),
            el('td', {}, btn('复制', false, () => copy(v))),
          ));
        }
        table.append(tbl);
      } catch (e) {
        msg.textContent = '⚠ ' + e.message; msg.className = 'hint err';
      }
    };

    box.append(
      hint('IPv6 网络计算 · 展开/压缩 + 前缀网络信息（支持内嵌 IPv4 与 %zone）'),
      row(addrIn, el('span', { class: 'hint', text: '前缀' }), prefixIn, btn('计算', true, render)),
      table,
      msg,
    );
    render();
  },
};