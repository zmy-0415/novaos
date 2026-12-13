/* 终端彩蛋与系统信息面板：只依赖传入的 print/printText，不碰应用闭包状态 */
import { escapeHtml } from '../../../system/sdk/dom.js';
import { env, fmtBytes, fmtDuration } from '../../../system/sdk/env.js';
import { vfs } from '../../../system/sdk/fs.js';
import { settings } from '../../../system/sdk/settings.js';
import { users } from '../../../system/sdk/users.js';

/* ---------------- neofetch ---------------- */
export async function neofetch(print) {
  const logo = [
    '  ██╗   ██╗ ',
    '  ████╗  ██║ ',
    '  ██╔██╗ ██║ ',
    '  ██║╚██╗██║ ',
    '  ██║ ╚████║ ',
    '  ╚═╝  ╚═══╝ ',
  ];
  const usage = vfs.usageStats('/');
  const st = await env.storage();
  const lastBoot = settings.get('bootPerf', null);
  const info = [
    ['用户', users.currentUser()?.name || '-'],
    ['系统', 'NovaOS 1.0.0 x86_64 (browser)'],
    ['Shell', 'nova-sh 1.0'],
    ['分辨率', `${env.screen().w}x${env.screen().h} @${env.screen().dpr}x`],
    ['CPU', `${env.cores} 逻辑核心`],
    ['内存', navigator.deviceMemory ? `约 ${navigator.deviceMemory} GB` : '浏览器托管'],
    ['磁盘', `${fmtBytes(usage.bytes)} · ${usage.files} 文件 / ${usage.dirs} 目录`],
    ['配额', st.quota ? `${fmtBytes(st.usage || 0)} / ${fmtBytes(st.quota)}` : '未知'],
    ['上次开机', lastBoot ? `${lastBoot.interactive} ms（模块 ${lastBoot.modules} / 桌面 ${lastBoot.shell} ms）` : '首次启动'],
    ['浏览器', env.browser],
    ['运行时长', fmtDuration(env.uptimeMs())],
  ];
  const rows = Math.max(logo.length, info.length);
  const lines = [];
  for (let i = 0; i < rows; i++) {
    const l = `<span class="t-accent">${(logo[i] || ' '.repeat(13)).padEnd(14)}</span>`;
    const r = info[i] ? `<span class="t-cyan">${escapeHtml(info[i][0])}</span>: ${escapeHtml(String(info[i][1]))}` : '';
    lines.push(l + r);
  }
  print(lines.join('<br>'));
}

/* ---------------- matrix 彩蛋 ---------------- */
/** 启动字符雨；onEnd 让应用层清掉它记录的定时器句柄 */
export function startMatrix(print, printText, onEnd) {
  const glyphs = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉ01<>[]{}/\\|=+*';
  let n = 0;
  printText('');
  const t = setInterval(() => {
    let s = '';
    for (let i = 0; i < 66; i++) s += Math.random() < .1 ? '1' : Math.random() < .5 ? '0' : ' ';
    print(`<span class="t-green">${s}</span>`);
    if (++n > 26) {
      clearInterval(t);
      onEnd?.();
      print('<span class="t-green">Wake up, Neo... Welcome to the real world.</span>');
    }
  }, 55);
  return t;
}
