/* 开发者工具箱：IP 地址查询（公共 API 链） */
import { el, inp, row, btn, hint } from '../ui.js';

export default {
  id: 'iplookup',
  name: 'IP地址查询',
  setup(box) {
    const ipIn = inp({ placeholder: '留空查询本机公网 IP；或输入 IPv4/域名', class: 'mono grow' });
    const result = el('div', { class: 'dev-scroll' });
    const msg = el('div', { class: 'hint', text: '' });

    const ENDPOINTS = [
      { url: (ip) => `https://ipinfo.io/${ip ? ip + '/' : ''}json`, pick: (j) => ({ 'IP': j.ip, '城市': j.city, '地区': j.region, '国家': j.country, '组织/ISP': j.org, '坐标': j.loc, '时区': j.timezone }) },
      { url: (ip) => `https://ip-api.com/json/${ip || ''}?lang=zh-CN`, pick: (j) => ({ 'IP': j.query, '城市': j.city, '地区': j.regionName, '国家': j.country, '组织/ISP': j.isp, '坐标': j.lat + ',' + j.lon, '时区': j.timezone }) },
      { url: () => 'https://whois.pconline.com.cn/ipJson.jsp?json=true', pick: (j) => ({ 'IP': j.IP, '城市': j.city, '地区': j.pro, '国家': '中国', '组织/ISP': '', '坐标': '', '时区': '' }) },
    ];

    const render = (data, source) => {
      result.textContent = '';
      const tbl = el('table', { class: 'dev-table' });
      for (const [k, v] of Object.entries(data)) {
        if (v == null || v === '') continue;
        tbl.append(el('tr', {}, el('td', { class: 'hint', text: k }), el('td', { class: 'mono', text: String(v) })));
      }
      result.append(el('div', { class: 'hint', text: '数据来源：' + source }), tbl);
    };

    const lookup = async () => {
      msg.textContent = '查询中…'; msg.className = 'hint';
      const ip = ipIn.value.trim();
      for (const ep of ENDPOINTS) {
        try {
          const resp = await fetch(ep.url(ip), { headers: { Accept: 'application/json' } });
          if (!resp.ok) continue;
          const json = await resp.json();
          const data = ep.pick(json);
          if (data['IP']) { render(data, ep.url(ip)); msg.textContent = '✓ 查询成功'; msg.className = 'hint ok'; return; }
        } catch { /* 尝试下一个 */ }
      }
      msg.textContent = '⚠ 所有公共查询接口均失败（网络受限或接口变更）'; msg.className = 'hint err';
    };

    box.append(
      hint('IP 地址查询 · ipinfo.io → ip-api.com → pconline 依次尝试'),
      row(ipIn, btn('查询', true, lookup)),
      result,
      msg,
    );
  },
};