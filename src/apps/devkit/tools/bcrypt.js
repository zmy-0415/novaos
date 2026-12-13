/* 开发者工具箱：Bcrypt 哈希（vendored bcryptjs 3.x） */
import { el, inp, ta, row, mainRow, btn, hint, copy } from '../ui.js';
import bcrypt from '../lib/bcryptjs.js';

export default {
  id: 'bcrypt',
  name: 'Bcrypt',
  setup(box) {
    const pwdIn = inp({ placeholder: '明文密码…', class: 'mono grow' });
    const roundsIn = inp({ type: 'number', min: '4', max: '31', value: '10', class: 'mono', style: { width: '90px' } });
    const hashIn = inp({ placeholder: '待校验的 bcrypt 哈希（$2a$/$2b$/$2y$…）', class: 'mono grow' });
    const outTA = ta('结果', 'grow out');
    const msg = el('div', { class: 'hint', text: 'bcrypt 自带盐；同一明文每次哈希不同，校验用 compare' });

    box.append(
      hint('Bcrypt 密码哈希 · vendored bcryptjs（ISC 类许可，见 lib/bcryptjs.LICENSE）· 浏览器用 WebCrypto 随机源'),
      row(el('span', { class: 'hint', text: '明文' }), pwdIn, el('span', { class: 'hint', text: 'cost' }), roundsIn),
      row(hashIn),
      mainRow(el('div', { class: 'hint', text: '（输出）' }), outTA),
      row(
        btn('生成哈希', true, () => {
          try {
            const cost = Math.min(31, Math.max(4, Number(roundsIn.value) || 10));
            const hash = bcrypt.hashSync(pwdIn.value, cost);
            outTA.value = hash + '\n\n（salt 段: ' + bcrypt.getSalt(hash) + '，cost: ' + bcrypt.getRounds(hash) + '）';
            hashIn.value = hash;
            msg.textContent = '✓ 哈希已生成并填入校验框'; msg.className = 'hint ok';
          } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
        }),
        btn('校验', false, () => {
          try {
            const ok = bcrypt.compareSync(pwdIn.value, hashIn.value.trim());
            msg.textContent = ok ? '✓ 校验通过：明文与哈希匹配' : '✗ 校验失败：不匹配';
            msg.className = ok ? 'hint ok' : 'hint err';
          } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
        }),
        btn('复制哈希', false, () => copy(outTA.value.split('\n')[0])),
      ),
      msg,
    );
  },
};