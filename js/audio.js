// Процедурный звук: эффекты и синтвейв-музыка на WebAudio, без единого файла
const A = { ctx: null, master: null, sfxG: null, musG: null, noiseBuf: null, last: {}, voices: 0 };
let vol = { music: 0.55, sfx: 0.75 };

export function setVolumes(music, sfx) {
  vol.music = music; vol.sfx = sfx;
  if (!A.ctx) return;
  const t = A.ctx.currentTime;
  A.musG.gain.setTargetAtTime(music * 0.55, t, 0.05);
  A.sfxG.gain.setTargetAtTime(sfx * 0.9, t, 0.05);
}

export function initAudio() {
  if (A.ctx) {
    if (A.ctx.state === 'suspended') A.ctx.resume().catch(() => {});
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  // на iOS 17+ звук играет даже при беззвучном режиме
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* ignore */ }
  try {
    const c = A.ctx = new AC();
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 5;
    comp.attack.value = 0.003; comp.release.value = 0.15;
    A.master = c.createGain(); A.master.gain.value = 0.9;
    A.master.connect(comp); comp.connect(c.destination);
    A.sfxG = c.createGain(); A.sfxG.connect(A.master);
    A.musG = c.createGain(); A.musG.connect(A.master);
    setVolumes(vol.music, vol.sfx);
    const len = c.sampleRate;
    A.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = A.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // разблокировка тишиной (старые iOS)
    const b = c.createBuffer(1, 1, 22050), s = c.createBufferSource();
    s.buffer = b; s.connect(c.destination); s.start(0);
    // музыкальная цепочка с эхом
    M.delay = c.createDelay(1);
    M.delay.delayTime.value = 0.375;
    M.fb = c.createGain(); M.fb.gain.value = 0.32;
    M.delayWet = c.createGain(); M.delayWet.gain.value = 0.35;
    M.delay.connect(M.fb); M.fb.connect(M.delay);
    M.delay.connect(M.delayWet); M.delayWet.connect(A.musG);
    if (c.state === 'suspended') c.resume().catch(() => {});
  } catch (e) { A.ctx = null; }
}

export function suspendAudio(on) {
  if (!A.ctx) return;
  if (on) A.ctx.suspend().catch(() => {});
  else A.ctx.resume().catch(() => {});
}

function ok(name, gap) {
  if (!A.ctx || A.ctx.state !== 'running' || vol.sfx <= 0) return false;
  const now = A.ctx.currentTime;
  if (now - (A.last[name] || 0) < gap) return false;
  if (A.voices > 28) return false;
  A.last[name] = now;
  return true;
}

function tone(f, d, type, v, f2, t0 = 0, dest) {
  const c = A.ctx, t = c.currentTime + t0;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g); g.connect(dest || A.sfxG);
  o.start(t); o.stop(t + d + 0.03);
  A.voices++;
  o.onended = () => { A.voices--; };
}

function noise(d, v, ftype, f, f2, t0 = 0, q = 1, dest) {
  const c = A.ctx, t = c.currentTime + t0;
  const s = c.createBufferSource(); s.buffer = A.noiseBuf;
  s.playbackRate.value = 0.8 + Math.random() * 0.4;
  const fl = c.createBiquadFilter(); fl.type = ftype; fl.Q.value = q;
  fl.frequency.setValueAtTime(f, t);
  if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + d);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  s.connect(fl); fl.connect(g); g.connect(dest || A.sfxG);
  s.start(t, Math.random() * 0.5); s.stop(t + d + 0.03);
  A.voices++;
  s.onended = () => { A.voices--; };
}

let gemCombo = 0, gemT = 0;

export const sfx = {
  shoot() { if (ok('shoot', 0.07)) tone(880 + Math.random() * 120, 0.07, 'square', 0.035, 420); },
  laser() { if (ok('laser', 0.15)) { tone(1400, 0.35, 'sawtooth', 0.04, 300); noise(0.25, 0.05, 'highpass', 3000); } },
  hit() { if (ok('hit', 0.035)) noise(0.05, 0.09, 'bandpass', 2400, 900, 0, 2); },
  kill() { if (ok('kill', 0.03)) tone(320 + Math.random() * 120, 0.09, 'triangle', 0.12, 70); },
  gem() {
    if (!A.ctx) return;
    const now = A.ctx.currentTime;
    if (now - gemT > 0.6) gemCombo = 0;
    gemT = now;
    if (!ok('gem', 0.035)) return;
    gemCombo = Math.min(gemCombo + 1, 24);
    const f = 660 * Math.pow(2, (gemCombo % 25) / 24);
    tone(f, 0.08, 'sine', 0.09, f * 1.5);
  },
  level() {
    if (!ok('level', 0.2)) return;
    [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.22, 'triangle', 0.13, null, i * 0.06));
    tone(2093, 0.4, 'sine', 0.05, null, 0.3);
  },
  hurt() { if (ok('hurt', 0.12)) { tone(180, 0.25, 'sawtooth', 0.16, 60); noise(0.2, 0.15, 'lowpass', 1600, 200); } },
  dash() { if (ok('dash', 0.1)) noise(0.22, 0.14, 'bandpass', 600, 3400, 0, 1.5); },
  boom(big) {
    if (!ok(big ? 'boomB' : 'boom', big ? 0.05 : 0.06)) return;
    noise(big ? 0.7 : 0.35, big ? 0.32 : 0.16, 'lowpass', big ? 2200 : 1600, 90);
    tone(big ? 110 : 140, big ? 0.5 : 0.25, 'sine', big ? 0.3 : 0.16, 35);
  },
  zap() { if (ok('zap', 0.09)) { noise(0.12, 0.1, 'highpass', 5000, 1500, 0, 1); tone(1800, 0.08, 'square', 0.03, 600); } },
  nova() { if (ok('nova', 0.2)) { tone(220, 0.4, 'sine', 0.16, 880); noise(0.3, 0.06, 'bandpass', 800, 3000, 0, 2); } },
  missile() { if (ok('missile', 0.1)) noise(0.18, 0.06, 'bandpass', 1200, 400, 0, 3); },
  enemyShot() { if (ok('eshot', 0.08)) tone(520, 0.1, 'square', 0.025, 260); },
  surge() {
    if (!ok('surge', 0.5)) return;
    tone(110, 1.2, 'sawtooth', 0.14, 440);
    tone(165, 1.2, 'sawtooth', 0.1, 660);
    noise(1.0, 0.14, 'bandpass', 300, 6000, 0, 1);
    [880, 1109, 1319].forEach((f, i) => tone(f, 0.6, 'triangle', 0.08, null, 0.5 + i * 0.07));
  },
  boss() {
    if (!ok('boss', 1)) return;
    for (let i = 0; i < 3; i++) { tone(98, 0.5, 'sawtooth', 0.14, 92, i * 0.6); tone(147, 0.5, 'square', 0.05, 140, i * 0.6); }
  },
  warn() { if (ok('warn', 0.5)) { tone(880, 0.18, 'square', 0.06, null, 0); tone(660, 0.18, 'square', 0.06, null, 0.2); } },
  chest() {
    if (!ok('chest', 0.3)) return;
    [784, 988, 1175, 1568, 1976, 2349].forEach((f, i) => tone(f, 0.3, 'sine', 0.1, null, i * 0.07));
  },
  pickup() { if (ok('pickup', 0.1)) { tone(600, 0.15, 'sine', 0.14, 1200); tone(900, 0.2, 'triangle', 0.08, 1800, 0.06); } },
  click() { if (ok('click', 0.04)) tone(1200, 0.04, 'square', 0.04, 900); },
  select() { if (ok('select', 0.1)) { tone(660, 0.1, 'triangle', 0.1, 990); tone(990, 0.16, 'triangle', 0.08, 1320, 0.05); } },
  buy() { if (ok('buy', 0.1)) [1047, 1319, 1568].forEach((f, i) => tone(f, 0.14, 'triangle', 0.1, null, i * 0.05)); },
  deny() { if (ok('deny', 0.15)) tone(180, 0.18, 'square', 0.06, 120); },
  win() {
    if (!ok('win', 1)) return;
    [523, 659, 784, 1047, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, 0.35, 'triangle', 0.12, null, i * 0.12));
  },
  lose() {
    if (!ok('lose', 1)) return;
    [392, 330, 262, 196].forEach((f, i) => tone(f, 0.5, 'sawtooth', 0.07, f * 0.97, i * 0.22));
    noise(1.2, 0.2, 'lowpass', 1200, 60);
  },
};

// ---------------- Музыка ----------------
const M = { mode: 'off', timer: null, nextT: 0, step: 0, bpm: 120, delay: null, fb: null, delayWet: null };
const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);
// прогрессии (MIDI корни + аккорды)
const PROG = {
  calm: [[57, [57, 60, 64]], [53, [53, 57, 60]], [48, [48, 52, 55]], [55, [55, 59, 62]]],
  game: [[57, [57, 60, 64]], [53, [53, 57, 60]], [48, [48, 52, 55]], [55, [55, 59, 62]]],
  boss: [[57, [57, 60, 64]], [57, [57, 60, 64]], [53, [53, 57, 60]], [52, [52, 56, 59]]],
};
const ARP = [0, 1, 2, 3, 2, 1, 0, 2, 1, 2, 3, 4, 3, 2, 1, 2];

function mTone(f, t, d, type, v, cutoff, dest) {
  const c = A.ctx;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  let node = o;
  if (cutoff) {
    const fl = c.createBiquadFilter(); fl.type = 'lowpass';
    fl.frequency.setValueAtTime(cutoff, t);
    fl.frequency.exponentialRampToValueAtTime(Math.max(80, cutoff * 0.25), t + d);
    o.connect(fl); node = fl;
  }
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  node.connect(g); g.connect(dest || A.musG);
  o.start(t); o.stop(t + d + 0.05);
  return g;
}
function mNoise(t, d, v, ftype, f) {
  const c = A.ctx;
  const s = c.createBufferSource(); s.buffer = A.noiseBuf;
  const fl = c.createBiquadFilter(); fl.type = ftype; fl.frequency.value = f;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  s.connect(fl); fl.connect(g); g.connect(A.musG);
  s.start(t, Math.random() * 0.5); s.stop(t + d + 0.02);
}
function kick(t, v = 0.5) {
  const c = A.ctx, o = c.createOscillator(), g = c.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(155, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.16);
  g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  o.connect(g); g.connect(A.musG); o.start(t); o.stop(t + 0.25);
}

function playStep(s, t) {
  const mode = M.mode;
  const progName = mode === 'boss' ? 'boss' : mode === 'menu' ? 'calm' : 'game';
  const prog = PROG[progName];
  const bar = Math.floor(s / 16) % 4, st = s % 16;
  const [root, chord] = prog[bar];
  const sixteenth = 60 / M.bpm / 4;

  if (mode === 'menu') {
    if (st === 0) {
      for (const n of chord) {
        mTone(NOTE(n), t, sixteenth * 15, 'sawtooth', 0.025, 900);
        mTone(NOTE(n) * 1.004, t, sixteenth * 15, 'sawtooth', 0.02, 800);
      }
      mTone(NOTE(root - 12), t, sixteenth * 14, 'triangle', 0.09);
    }
    if (st % 2 === 0) {
      const tones = [chord[0] + 12, chord[1] + 12, chord[2] + 12, chord[0] + 24, chord[1] + 24];
      const n = tones[ARP[st] % tones.length];
      mTone(NOTE(n), t, sixteenth * 1.8, 'triangle', 0.035, 0, M.delay);
      mTone(NOTE(n), t, sixteenth * 1.8, 'triangle', 0.035);
    }
    return;
  }

  const boss = mode === 'boss';
  // барабаны
  if (st % 4 === 0) kick(t, boss ? 0.55 : 0.48);
  if (boss && st === 14) kick(t, 0.35);
  if (st === 4 || st === 12) { mNoise(t, 0.16, 0.16, 'bandpass', 1900); mTone(190, t, 0.08, 'triangle', 0.08); }
  if (boss ? true : st % 2 === 1) mNoise(t, 0.035, boss ? 0.05 : 0.06, 'highpass', 8000);
  // бас
  const bassPat = [0, 0, 12, 0, 0, 12, 0, 7];
  if (st % 2 === 0) {
    const n = root - 24 + bassPat[(st / 2) % 8];
    mTone(NOTE(n), t, sixteenth * 1.7, 'sawtooth', boss ? 0.14 : 0.12, boss ? 1400 : 900);
  }
  // арпеджио
  const tones = [chord[0] + 12, chord[1] + 12, chord[2] + 12, chord[0] + 24, chord[1] + 24];
  const n = tones[ARP[st] % tones.length];
  mTone(NOTE(n), t, sixteenth * 0.9, 'square', boss ? 0.03 : 0.024, 2600, M.delay);
  mTone(NOTE(n), t, sixteenth * 0.9, 'square', boss ? 0.03 : 0.024, 2600);
  // пэд на первой доле
  if (st === 0) {
    for (const k of chord) mTone(NOTE(k), t, sixteenth * 15, 'sawtooth', 0.012, 1200);
  }
  // лид в бою с боссом
  if (boss && (st === 0 || st === 6 || st === 10)) {
    mTone(NOTE(chord[2] + 24), t, sixteenth * 3, 'sawtooth', 0.025, 3000, M.delay);
  }
}

function scheduler() {
  if (!A.ctx || A.ctx.state !== 'running') return;
  const c = A.ctx;
  if (M.nextT < c.currentTime - 0.2) M.nextT = c.currentTime + 0.05;
  while (M.nextT < c.currentTime + 0.14) {
    playStep(M.step, M.nextT);
    M.nextT += 60 / M.bpm / 4;
    M.step = (M.step + 1) % 64;
  }
}

export const music = {
  setMode(mode) {
    if (!A.ctx) { M.mode = mode; return; }
    if (mode === M.mode && M.timer) return;
    const prev = M.mode;
    M.mode = mode;
    M.bpm = mode === 'boss' ? 132 : mode === 'menu' ? 92 : 118;
    if (mode === 'off') { if (M.timer) { clearInterval(M.timer); M.timer = null; } return; }
    if (!M.timer) {
      M.nextT = A.ctx.currentTime + 0.08;
      M.step = 0;
      M.timer = setInterval(scheduler, 25);
    } else if (prev !== mode) {
      // переход с начала такта
      M.step = 0;
    }
  },
  ensure() { if (A.ctx && M.mode !== 'off' && !M.timer) { const m = M.mode; M.mode = ''; music.setMode(m); } },
};
