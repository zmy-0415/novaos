/* 开发者工具箱：IP 网络计算器 - IPv4 */
import { el, inp, row, btn, hint, copy } from '../ui.js';
import { calcIpv4 } from '../lib/g2_ipcalc.js';

export default {
  id: 'ipcalc',
  name: 'IP网络计算器 - IPv4',
  setup(box) {
    const cidrIn = inp({ placeholder: '192.168.1.130/26 或 192.168.1.130', value: '192.168.1.130/26', class: 'mono grow' });
    const table = el('div', { class: 'dev-scroll' });
    const msg = el('div', { class: 'hint', text: '' });

    const render = () => {
      table.textContent = '';
      try {
        const r = calcIpv4(cidrIn.value);
        msg.textContent = ''; msg.className = 'hint';
        const rows = [
          ['IP 类别', r.class],
          ['CIDR 前缀', '/' + r.prefix],
          ['子网掩码', r.mask],
          ['网络地址', r.network],
          ['广播地址', r.broadcast],
          ['可用主机范围', `${r.firstHost} ~ ${r.lastHost}`],
          ['主机总数', String(r.hosts)],
          ['反掩码 wildcard', r.wildcard],
          ['IP 二进制', r.ipBin],
          ['掩码二进制', r.maskBin],
        ];
        const tbl = el('table', { class: 'dev-table' });
        for (const [k, v] of rows) {
          tbl.append(el('tr', {},
            el('td', { class: 'hint', text: k }),
            el('td', { class: 'mono', text: v }),
            el('td', {}, btn('复制', false, () => copy(v), )),
          ));
        }
        table.append(tbl);
      } catch (e) {
        msg.textContent = '⚠ ' + e.message; msg.className = 'hint err';
      }
    };

    box.append(
      hint('IPv4 网络计算 · 输入 IP/CIDR（如 192.168.1.130/26）或裸 IP（默认 /32）'),
      row(cidrIn, btn('计算', true, render)),
      table,
      msg,
    );
    render();
  },
};