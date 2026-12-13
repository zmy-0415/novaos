/* 开发者工具箱：ASCII —— 0-127 交互表格 + 字符↔码点互查 */
import { el, inp, btn, head, hint, copy, outTA, row } from '../ui.js';

const CTRL_NAMES = [
  'NUL 空字符', 'SOH 标题开始', 'STX 正文开始', 'ETX 正文结束', 'EOT 传输结束', 'ENQ 请求',
  'ACK 确认', 'BEL 响铃', 'BS 退格', 'HT 水平制表', 'LF 换行', 'VT 垂直制表', 'FF 换页',
  'CR 回车', 'SO 移出', 'SI 移入', 'DLE 数据链 Escape', 'DC1 设备控制1', 'DC2 设备控制2',
  'DC3 设备控制3', 'DC4 设备控制4', 'NAK 否认', 'SYN 同步空闲', 'ETB 传输成组结束',
  'CAN 取消', 'EM 结束媒体', 'SUB 替换', 'ESC 扩展', 'FS 文件分隔符', 'GS 组分隔符',
  'RS 记录分隔符', 'US 单元分隔符',
];

function charLabel(code) {
  if (code === 127) return 'DEL';
  if (code < 32) return 'C' + code;
  return String.fromCharCode(code);
}

export default {
  id: 'ascii',
  name: 'ASCII',
  setup(box) {
    box.append(head('ASCII 表', '0-127 字符表；按字符或码点搜索高亮；点击查看详情'));

    const err = hint('', 'err');
    const guard = (fn) => () => {
      try { err.textContent = ''; fn(); }
      catch (e) { err.textContent = String((e && e.message) || e); err.className = 'hint err'; }
    };

    /* 查询区 */
    const queryInp = inp({ placeholder: '输入字符或码点（0-127），如 A 或 65 或 0x41' });
    const detail = outTA('字符详情');
    detail.readOnly = true;
    box.append(row(
      queryInp,
      btn('查询', true, guard(() => showDetail(queryInp.value))),
      btn('复制', false, guard(() => copy(detail.value))),
    ));
    box.append(detail);

    /* 搜索高亮区 */
    const searchInp = inp({ placeholder: '搜索高亮：字符 / 十进制码 / 0x十六进制' });
    box.append(searchInp);

    /* 128 格表格 */
    const cells = [];
    const grid = el('div', {
      style: {
        display: 'grid', gridTemplateColumns: 'repeat(16, 1fr)', gap: '2px',
        overflow: 'auto', flex: '1', minHeight: '80px', alignContent: 'start',
      },
    });
    for (let code = 0; code < 128; code++) {
      const printable = code >= 32 && code !== 127;
      const cell = el('div', {
        title: code + ' ' + charLabel(code),
        text: printable ? String.fromCharCode(code) : charLabel(code),
        style: {
          border: '1px solid var(--stroke-strong)', borderRadius: '4px',
          padding: '2px 0', textAlign: 'center', cursor: 'pointer',
          fontSize: '11px', fontFamily: 'Consolas, monospace',
          background: printable ? 'var(--bg-code)' : 'var(--bg-card-hover)',
          color: printable ? 'inherit' : 'var(--text-3)',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        },
        onclick: () => showDetail(String(code)),
      });
      cells.push({ el: cell, code: code });
      grid.append(cell);
    }
    const scroll = el('div', { class: 'dev-scroll' }, grid);
    box.append(scroll, err);

    function parseQuery(q) {
      const s = String(q == null ? '' : q).trim();
      if (!s) return null;
      let code = NaN;
      if (/^0[xX][0-9a-fA-F]+$/.test(s)) code = parseInt(s.slice(2), 16);
      else if (/^\d+$/.test(s)) code = parseInt(s, 10);
      else if (s.length === 1) code = s.charCodeAt(0);
      if (!isFinite(code) || code < 0 || code > 127) return null;
      return code;
    }

    function showDetail(q) {
      const code = parseQuery(q);
      if (code == null) {
        detail.value = '';
        if (String(q == null ? '' : q).trim()) throw new Error('无法识别的查询（需 0-127 的字符或码点）：' + q);
        return;
      }
      const ch = String.fromCharCode(code);
      const lines = [];
      lines.push('字符    ：' + (code >= 32 && code !== 127 ? ch : '（控制字符）'));
      lines.push('十进制  ：' + code);
      lines.push('十六进制：0x' + code.toString(16).toUpperCase().padStart(2, '0'));
      lines.push('八进制  ：0' + code.toString(8));
      lines.push('二进制  ：' + code.toString(2).padStart(7, '0') + 'b');
      if (code < 32 || code === 127) {
        lines.push('名称    ：' + (code === 127 ? 'DEL 删除' : CTRL_NAMES[code]));
        lines.push('类型    ：控制字符（不可打印）');
      } else {
        lines.push('类型    ：可打印字符');
      }
      detail.value = lines.join('\n');
    }

    function applySearch() {
      const q = String(searchInp.value || '').trim().toLowerCase();
      for (const c of cells) {
        let hit = false;
        if (q) {
          const ch = String.fromCharCode(c.code).toLowerCase();
          hit = ch === q || String(c.code) === q || ('0x' + c.code.toString(16)) === q;
        }
        c.el.style.background = hit ? 'rgba(255,209,102,.45)' : (c.code >= 32 && c.code !== 127 ? 'var(--bg-code)' : 'var(--bg-card-hover)');
      }
    }
    searchInp.addEventListener('input', guard(applySearch));

    return undefined;
  },
};