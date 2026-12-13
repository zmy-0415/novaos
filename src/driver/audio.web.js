/* NovaOS HAL：WebAudio 系统音效 + 简易合成器 */

let audioCtx = null;
function ctx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

let volume = 0.7;
export function setVolume(v) { volume = Math.max(0, Math.min(1, v)); }

function tone({ freq = 440, dur = 0.15, type = 'sine', gain = 0.12, when = 0, slide = 0 }) {
  const ac = ctx();
  const t0 = ac.currentTime + when;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  gain = Math.max(0.0001, gain * volume);
  osc.connect(g);
  g.connect(ac.destination);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

const jingle = (notes, gap = 0.12, opts = {}) =>
  notes.forEach(([f, t, extra]) => tone({ freq: f, when: (t ?? 0) * gap, ...opts, ...extra }));

export const sound = {
  ctx,
  tone,
  startup() { jingle([[392, 0], [523, 1], [659, 2], [784, 3]], 0.09, { type: 'triangle', gain: 0.12, dur: 0.5 }); },
  unlock() { jingle([[523, 0], [784, 1]], 0.1, { type: 'triangle', gain: 0.1 }); },
  lock() { jingle([[784, 0], [523, 1]], 0.12, { type: 'triangle', gain: 0.1 }); },
  notify() { jingle([[880, 0], [1174, 1]], 0.1, { type: 'sine', gain: 0.14, dur: 0.22 }); },
  error() { tone({ freq: 220, dur: 0.25, type: 'square', gain: 0.06 }); tone({ freq: 180, when: 0.12, dur: 0.25, type: 'square', gain: 0.06 }); },
  click() { tone({ freq: 1200, dur: 0.04, type: 'sine', gain: 0.03 }); },
  trash() { tone({ freq: 500, dur: 0.12, type: 'triangle', gain: 0.08, slide: -120 }); },
  bsod() { tone({ freq: 130, dur: 0.8, type: 'sawtooth', gain: 0.1 }); },
};
