import ai from './ai.js';
/* NovaOS 应用：音乐 —— WebAudio 芯片音源 + 本地音频 + 频谱可视化 */
import { sound } from '../../system/sdk/audio.js';
import { el } from '../../system/sdk/dom.js';
import { fmtDuration } from '../../system/sdk/env.js';
import { vfs } from '../../system/sdk/fs.js';
import { icon } from '../../system/sdk/icons.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';







useStyle(import.meta.url);

/* 内置芯片音乐：MIDI 音符编号，0 = 休止，十六分音符步进 */
const TRACKS = [
  {
    name: 'Nova 主题曲', bpm: 132, wave: 'square', gain: .15,
    notes: [69, 0, 72, 0, 76, 0, 72, 0, 69, 0, 72, 76, 81, 0, 76, 72, 67, 0, 71, 0, 74, 0, 71, 0, 67, 71, 74, 79, 74, 71, 67, 0],
    bass: [45, 0, 0, 0, 52, 0, 0, 0, 45, 0, 0, 0, 52, 0, 0, 0, 43, 0, 0, 0, 50, 0, 0, 0, 43, 0, 0, 0, 50, 0, 0, 0],
  },
  {
    name: '像素探险', bpm: 150, wave: 'square', gain: .13,
    notes: [64, 64, 0, 64, 0, 60, 64, 0, 67, 0, 0, 0, 55, 0, 0, 0, 62, 62, 0, 62, 0, 59, 62, 0, 65, 0, 0, 0, 58, 0, 0, 0],
    bass: [40, 0, 40, 0, 40, 0, 40, 0, 43, 0, 43, 0, 43, 0, 43, 0, 38, 0, 38, 0, 38, 0, 38, 0, 41, 0, 41, 0, 41, 0, 41, 0],
  },
  {
    name: '深夜轨道', bpm: 96, wave: 'triangle', gain: .2,
    notes: [57, 0, 60, 64, 0, 64, 60, 0, 55, 0, 59, 62, 0, 62, 59, 0, 53, 0, 57, 60, 0, 60, 57, 0, 52, 0, 55, 59, 0, 59, 55, 0],
    bass: [33, 0, 0, 0, 33, 0, 0, 0, 31, 0, 0, 0, 31, 0, 0, 0, 29, 0, 0, 0, 29, 0, 0, 0, 28, 0, 0, 0, 28, 0, 0, 0],
  },
];

export default {
  ai,
  id: 'music',
  title: '音乐',
  width: 780, height: 520,

  setup(ctx) {
    const { win, ipc } = ctx;
    const ac = sound.ctx();
    let mode = null;            // 'chip' | 'file'
    let trackIdx = -1;          // 当前芯片曲目
    let fileIdx = -1;           // 当前本地曲目
    let step = 0, timer = null, playing = false;
    const local = [];

    const master = ac.createGain();
    master.gain.value = 0.9;
    const analyser = ac.createAnalyser();
    analyser.fftSize = 128;
    master.connect(analyser);
    analyser.connect(ac.destination);

    const audio = new Audio();
    let mediaHooked = false;
    function hookAudio() {
      if (mediaHooked) return;
      try { ac.createMediaElementSource(audio).connect(master); mediaHooked = true; } catch { /* 忽略 */ }
    }

    /* ---------- UI ---------- */
    const listEl = el('div', { class: 'mu-list' });
    const chipEl = el('div', { class: 'mu-chip' });
    const cv = el('canvas', { class: 'mu-vis', width: 620, height: 110 });
    const g2 = cv.getContext('2d');
    const btnPlay = el('button', { class: 'btn primary mu-play', html: icon('play', 16) });
    const btnPrev = el('button', { class: 'btn', html: icon('chev-l', 14), title: '上一首' });
    const btnNext = el('button', { class: 'btn', html: icon('chev-r', 14), title: '下一首' });
    const btnStop = el('button', { class: 'btn', html: icon('x', 13), title: '停止' });
    const nowTitle = el('div', { class: 'mu-now-title', text: '未在播放' });
    const nowSub = el('div', { class: 'hint', text: '从左侧选择曲目' });
    const seek = el('input', { type: 'range', min: 0, max: 1000, value: 0, class: 'mu-seek' });
    const timeLabel = el('span', { class: 'hint mono', text: '0:00 / 0:00' });
    const volInput = el('input', { type: 'range', min: 0, max: 100, value: 70, class: 'mu-vol', title: '音量' });
    const btnScan = el('button', { class: 'btn', text: '扫描「音乐」目录', onclick: scan });

    TRACKS.forEach((t, i) => {
      chipEl.append(el('button', { class: 'mu-item', 'data-i': i, onclick: () => playChip(i) },
        el('span', { class: 'mu-item-ic', html: icon('image', 13) }), t.name));
    });

    win.body.classList.add('app-music');
    win.body.append(el('div', { class: 'mu-main' },
      el('div', { class: 'mu-side' },
        el('div', { class: 'mu-side-title', text: '内置芯片音乐' }), chipEl,
        el('div', { class: 'mu-side-title', text: '我的音乐' }), listEl,
        el('div', { class: 'mu-scan' }, btnScan),
      ),
      el('div', { class: 'mu-panel' },
        el('div', { class: 'mu-now' }, nowTitle, nowSub),
        cv,
        el('div', { class: 'mu-ctrl row' }, btnPrev, btnPlay, btnNext, btnStop),
        el('div', { class: 'mu-seekrow row' }, seek, timeLabel),
        el('div', { class: 'mu-volrow row' }, el('span', { class: 'hint', text: '音量' }), volInput),
      ),
    ));

    /* ---------- 播放 ---------- */
    const freqOf = (m) => 440 * Math.pow(2, (m - 69) / 12);
    function beep(midi, dur, wave, gain) {
      if (!midi) return;
      const t = ac.currentTime;
      const osc = ac.createOscillator();
      const env = ac.createGain();
      osc.type = wave;
      osc.frequency.value = freqOf(midi);
      env.gain.setValueAtTime(gain, t);
      env.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(env); env.connect(master);
      osc.start(t); osc.stop(t + dur + 0.02);
    }

    function playChip(i) {
      stopAll();
      mode = 'chip';
      trackIdx = i;
      playing = true;
      const t = TRACKS[i];
      step = 0;
      startChipTimer(t);
      updateNow(t.name, '芯片音源 · WebAudio 实时合成');
      setPlayIcon(true);
      highlight();
    }

    function startChipTimer(t) {
      const track = t || TRACKS[trackIdx];
      if (!track) return;
      if (timer) clearInterval(timer);
      const stepMs = 60000 / track.bpm / 4;
      timer = setInterval(() => {
        if (!playing) return;
        const k = step % track.notes.length;
        beep(track.notes[k], stepMs / 1000 * 1.8, track.wave, track.gain);
        beep(track.bass[k], stepMs / 1000 * 2.4, 'triangle', track.gain * .8);
        if (step % 4 === 0) beep(60, .05, 'square', .04);
        step++;
      }, stepMs);
    }

    function playFile(i) {
      const node = local[i];
      if (!node) return;
      stopAll();
      mode = 'file';
      fileIdx = i;
      hookAudio();
      /* 大文件正文在 OPFS（node.content 为空引用），一律经 vfs.read 按路径取内容 */
      vfs.read(`${users.homeOf()}/音乐/${node.name}`)
        .then(src => { audio.src = src; audio.play().catch(() => { }); })
        .catch(() => { });
      playing = true;
      updateNow(node.name, '本地音频');
      setPlayIcon(true);
      highlight();
    }

    function stopAll() {
      playing = false;
      if (timer) { clearInterval(timer); timer = null; }
      audio.pause();
      setPlayIcon(false);
    }
    function setPlayIcon(p) { btnPlay.innerHTML = icon(p ? 'pause' : 'play', 16); }
    function toggle() {
      if (playing) { playing = false; if (mode === 'file') audio.pause(); if (timer) { clearInterval(timer); timer = null; } setPlayIcon(false); return; }
      if (mode === 'file') { audio.play().catch(() => {}); playing = true; setPlayIcon(true); return; }
      if (mode === 'chip' && trackIdx >= 0) { playing = true; startChipTimer(); setPlayIcon(true); return; }
      if (local.length) playFile(0); else playChip(0);
    }
    function step2(d) {
      if (mode === 'file' && local.length) playFile((fileIdx + d + local.length) % local.length);
      else if (TRACKS.length) playChip((Math.max(trackIdx, 0) + d + TRACKS.length) % TRACKS.length);
    }

    btnPlay.addEventListener('click', toggle);
    btnStop.addEventListener('click', stopAll);
    btnNext.addEventListener('click', () => step2(1));
    btnPrev.addEventListener('click', () => step2(-1));
    volInput.addEventListener('input', () => { master.gain.value = volInput.value / 100; });
    seek.addEventListener('input', () => {
      if (mode === 'file' && audio.duration) audio.currentTime = seek.value / 1000 * audio.duration;
    });
    const seekTimer = setInterval(() => {
      if (mode === 'file' && audio.duration) {
        seek.value = Math.round(audio.currentTime / audio.duration * 1000);
        timeLabel.textContent = `${fmtDuration(audio.currentTime * 1000)} / ${fmtDuration(audio.duration * 1000)}`;
      }
    }, 500);

    /* ---------- 可视化 ---------- */
    let visRaf = 0;
    let visAlive = true;
    let visT = 0;
    function visLoop() {
      if (!visAlive) return;
      visRaf = requestAnimationFrame(visLoop);
      const w = cv.width, h = cv.height;
      g2.clearRect(0, 0, w, h);
      const bars = 48, bw = w / bars;
      if (!playing) {
        /* 待机：一条缓缓流动的波纹，避免死黑块 */
        visT += 0.03;
        g2.strokeStyle = 'rgba(120, 160, 210, .35)';
        g2.lineWidth = 2;
        g2.beginPath();
        for (let x = 0; x <= w; x += 4) {
          const y = h / 2 + Math.sin(x / 46 + visT) * (5 + 3 * Math.sin(visT * 0.7));
          x === 0 ? g2.moveTo(x, y) : g2.lineTo(x, y);
        }
        g2.stroke();
        return;
      }
      const data = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(data);
      for (let i = 0; i < bars; i++) {
        const v = (data[i * 2] || 0) / 255;
        const bh = Math.max(3, v * (h - 8));
        g2.fillStyle = `hsl(${200 + v * 60}, 85%, ${42 + v * 25}%)`;
        g2.beginPath();
        if (g2.roundRect) g2.roundRect(i * bw + 1.5, h - bh, bw - 3, bh, 2.5);
        else g2.rect(i * bw + 1.5, h - bh, bw - 3, bh);
        g2.fill();
      }
    }

    function updateNow(t, sub) { nowTitle.textContent = t; nowSub.textContent = sub; }
    function highlight() {
      chipEl.querySelectorAll('.mu-item').forEach(x => x.classList.remove('on'));
      listEl.querySelectorAll('.mu-item').forEach(x => x.classList.remove('on'));
      if (mode === 'chip' && trackIdx >= 0) chipEl.children[trackIdx]?.classList.add('on');
      if (mode === 'file' && fileIdx >= 0) listEl.children[fileIdx]?.classList.add('on');
    }

    /* ---------- 本地列表 ---------- */
    async function scan() {
      const dir = `${users.homeOf()}/音乐`;
      let nodes = [];
      try { nodes = await vfs.list(dir); } catch { /* 目录不存在 */ }
      local.length = 0;
      for (const n of nodes) {
        if (n.type === 'file' && (n.mime?.startsWith('audio/') || /\.(mp3|wav|ogg|webm|m4a)$/i.test(n.name))) local.push(n);
      }
      renderList();
      if (fileIdx >= local.length) fileIdx = -1;
      highlight();
    }
    function renderList() {
      listEl.innerHTML = '';
      if (!local.length) {
        listEl.append(el('div', { class: 'hint mu-empty', text: '「音乐」目录暂无音频文件' }));
        return;
      }
      local.forEach((n, i) => {
        listEl.append(el('button', { class: 'mu-item', 'data-i': i, onclick: () => playFile(i) },
          el('span', { class: 'mu-item-ic', html: icon('image', 13) }), n.name));
      });
    }

    win.body.addEventListener('keydown', e => {
      if (e.key === ' ') { e.preventDefault(); toggle(); }
    });

    scan();
    visLoop();

    return {
      destroy() {
        visAlive = false;
        cancelAnimationFrame(visRaf);
        if (timer) clearInterval(timer);
        clearInterval(seekTimer);
        audio.pause();
        try { master.disconnect(); analyser.disconnect(); } catch { /* 忽略 */ }
      },
    };
  },
};
