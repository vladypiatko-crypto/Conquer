// Chiptune sound effects synthesized on the fly with WebAudio. No files needed.
let ctx = null;
let master = null;
let enabled = localStorage.getItem('conquer.sound') !== 'off';
let lastPlay = {};

function ac() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.35;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function unlockAudio() { ac(); }
export function soundEnabled() { return enabled; }
export function setSound(on) {
  enabled = on;
  localStorage.setItem('conquer.sound', on ? 'on' : 'off');
}

function throttle(name, ms) {
  const now = performance.now();
  if (lastPlay[name] && now - lastPlay[name] < ms) return true;
  lastPlay[name] = now;
  return false;
}

function tone({ type = 'square', freq = 440, to = null, dur = 0.1, vol = 0.3, delay = 0 }) {
  const a = ac();
  if (!a || !enabled) return;
  const t = a.currentTime + delay;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g);
  g.connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise({ dur = 0.3, vol = 0.4, cutoff = 1200, delay = 0 }) {
  const a = ac();
  if (!a || !enabled) return;
  const t = a.currentTime + delay;
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  // Crunchy sample-and-hold noise sounds more "8-bit" than white noise.
  let v = 0;
  for (let i = 0; i < len; i++) {
    if (i % 6 === 0) v = Math.random() * 2 - 1;
    d[i] = v * (1 - i / len);
  }
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(cutoff, t);
  f.frequency.exponentialRampToValueAtTime(80, t + dur);
  const g = a.createGain();
  g.gain.value = vol;
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t);
}

export const sfx = {
  tap() { if (!throttle('tap', 40)) tone({ freq: 880, to: 1320, dur: 0.05, vol: 0.12 }); },
  select() { if (!throttle('sel', 60)) { tone({ freq: 520, dur: 0.05, vol: 0.12 }); tone({ freq: 780, dur: 0.06, vol: 0.12, delay: 0.05 }); } },
  error() { tone({ type: 'sawtooth', freq: 160, to: 110, dur: 0.18, vol: 0.18 }); },
  build() { [523, 659, 784].forEach((f, i) => tone({ freq: f, dur: 0.08, vol: 0.14, delay: i * 0.06 })); },
  done() { [784, 988, 1175, 1568].forEach((f, i) => tone({ type: 'triangle', freq: f, dur: 0.12, vol: 0.2, delay: i * 0.07 })); },
  launch() { tone({ type: 'sawtooth', freq: 120, to: 600, dur: 0.35, vol: 0.12 }); noise({ dur: 0.35, vol: 0.12, cutoff: 3000 }); },
  laser(side) {
    if (throttle('laser', 45)) return;
    tone({ type: 'square', freq: side === 'a' ? 1400 : 1100, to: side === 'a' ? 300 : 220, dur: 0.09, vol: 0.06 });
  },
  explosion(big = 4) {
    if (throttle('boom', 50)) return;
    noise({ dur: 0.18 + big * 0.04, vol: 0.12 + big * 0.02, cutoff: 900 + big * 120 });
  },
  conquer() {
    noise({ dur: 0.8, vol: 0.35, cutoff: 2500 });
    const notes = [392, 523, 659, 784, 1047];
    notes.forEach((f, i) => tone({ freq: f, dur: 0.14, vol: 0.2, delay: 0.1 + i * 0.08 }));
    tone({ type: 'triangle', freq: 1047, dur: 0.6, vol: 0.25, delay: 0.55 });
    tone({ type: 'square', freq: 1319, dur: 0.6, vol: 0.12, delay: 0.55 });
  },
  lost() {
    noise({ dur: 0.7, vol: 0.3, cutoff: 1200 });
    [523, 440, 349, 262].forEach((f, i) => tone({ type: 'sawtooth', freq: f, dur: 0.2, vol: 0.14, delay: 0.1 + i * 0.14 }));
  },
  alarm() { if (!throttle('alarm', 1500)) [0, 0.2].forEach((d) => tone({ type: 'square', freq: 880, to: 440, dur: 0.16, vol: 0.12, delay: d })); },
  victory() {
    const seq = [523, 523, 523, 659, 784, 659, 784, 1047];
    seq.forEach((f, i) => tone({ freq: f, dur: 0.16, vol: 0.2, delay: i * 0.13 }));
    tone({ type: 'triangle', freq: 523, dur: 1.1, vol: 0.2, delay: seq.length * 0.13 });
  },
};

export function vibrate(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch { /* not supported */ }
}
