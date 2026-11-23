// HAZARD 7007 — аудиодвижок на живых записях блока.
// Все тоны — петли, вырезанные из видео с настоящим Hazard 7007 (папка sounds/).
// HI-LO и ручной вой (MAN) играются из записанного тона блока с изменением скорости.

export const TONE = { OFF: 0, WAIL: 1, YELP: 2, HILO: 3, PHASER: 4 };

export const VARIANTS = {
  yelp: [{ id: 'yelp', name: 'YELP 1' }, { id: 'yelp2', name: 'YELP 2' }],
  pulsar: [{ id: 'pulsar', name: 'PULSAR 1' }, { id: 'pulsar2', name: 'PULSAR 2' }],
  horn: [{ id: 'horn', name: 'HORN 1' }, { id: 'horn2', name: 'HORN 2' }],
  man: [{ id: 'tone', name: 'Тон блока' }, { id: 'howl', name: 'Вой' }],
};

const FILES = ['wail', 'yelp', 'yelp2', 'pulsar', 'pulsar2', 'horn', 'horn2', 'howl', 'tone'];
const LEVEL = 0.3; // целевой RMS, чтобы все записи звучали ровно

// параметры ручного воя по записям: разгон и выбег
const MAN_PROFILE = {
  tone: { max: 1750, up: 4.2, down: 0.95, floor: 60 },
  howl: { max: 620, up: 5.5, down: 0.9, floor: 40 },
};

function silentWavUrl() {
  const rate = 8000, n = rate / 2, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

function setSession(type) {
  try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* нет API */ }
}

export class Engine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.buf = {};
    this.meta = {};
    this.micStream = null;
    this.radioBuffer = null;
    this.radioSrc = null;
    this.siren = null;   // текущая петля сирены
    this.hornV = null;
    this.manV = null;
    this.manF = 0;
    this.state = { tone: 0, man: false, horn: false, ptt: false, radio: false };
    this.opts = { volume: 0.7, micDb: 18, variant: { yelp: 'yelp', pulsar: 'pulsar', horn: 'horn', man: 'tone' } };
  }

  // Можно звать на любой жест — контекст создаётся один раз.
  start() {
    if (!this.startPromise) this.startPromise = this._start().catch((e) => { this.startPromise = null; this.ctx = null; throw e; });
    else this.resume();
    return this.startPromise;
  }

  async _start() {
    setSession('playback');
    try {
      this.keepAlive = new Audio(silentWavUrl());
      this.keepAlive.loop = true;
      this.keepAlive.setAttribute('playsinline', '');
      this.keepAlive.play().catch(() => {});
    } catch { /* ignore */ }

    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    ctx.resume().catch(() => {});

    this.master = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3; limiter.knee.value = 1; limiter.ratio.value = 20;
    limiter.attack.value = 0.002; limiter.release.value = 0.1;
    this.volume = ctx.createGain();
    this.volume.gain.value = this.curve(this.opts.volume);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.analyser.smoothingTimeConstant = 0.3;
    this.master.connect(limiter).connect(this.volume).connect(this.analyser).connect(ctx.destination);

    this.sirenGate = ctx.createGain();
    this.sirenGate.connect(this.master);
    this.radioGate = ctx.createGain(); this.radioGate.gain.value = 0;
    this.radioGate.connect(this.master);

    // загрузка записей
    const base = new URL('../sounds/', import.meta.url);
    this.meta = await (await fetch(new URL('meta.json', base))).json();
    await Promise.all(FILES.map(async (n) => {
      const ab = await (await fetch(new URL(n + '.wav', base))).arrayBuffer();
      this.buf[n] = await new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej));
    }));

    this.ready = true;
    this.apply();
    this.manTimer = setInterval(() => this.manTick(), 20);
    if (this.onReady) this.onReady();
  }

  async resume() {
    if (!this.ctx) return;
    if (this.ctx.state !== 'running') { try { await this.ctx.resume(); } catch { /* ignore */ } }
    if (this.keepAlive && this.keepAlive.paused) this.keepAlive.play().catch(() => {});
  }

  curve(v) { return v <= 0 ? 0 : Math.pow(v, 1.6) * 1.2; }

  ramp(param, value, time = 0.012) {
    const t = this.ctx.currentTime;
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
    param.linearRampToValueAtTime(value, t + time);
  }

  setVolume(v) {
    this.opts.volume = v;
    if (this.ready) this.ramp(this.volume.gain, this.curve(v), 0.05);
  }

  setVariant(kind, id) {
    this.opts.variant[kind] = id;
    if (!this.ready) return;
    // перезапускаем звучащий тон, чтобы вариант применился сразу
    if (this.siren) { const t = this.siren.tone; this.stopSiren(); this.startSiren(t); }
    if (kind === 'man' && this.manV) { this.stopVoice(this.manV, 0.05); this.manV = null; this.manF = 0; }
  }

  // ---------- воспроизведение петель
  voice(name, { offset = 0, rate = 1, gain = 1, fade = 0.02, dest } = {}) {
    const ctx = this.ctx, m = this.meta[name], b = this.buf[name];
    const s = ctx.createBufferSource();
    s.buffer = b; s.loop = true;
    s.loopStart = m.loopStart; s.loopEnd = Math.min(m.loopEnd, b.duration);
    s.playbackRate.value = rate;
    const g = ctx.createGain();
    const lvl = Math.min(3, LEVEL / m.rms) * gain;
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(lvl, t + fade);
    s.connect(g).connect(dest || this.sirenGate);
    s.start(t, offset);
    return { src: s, gain: g, lvl: Math.min(3, LEVEL / m.rms), name };
  }

  stopVoice(v, fade = 0.03) {
    if (!v) return;
    const t = this.ctx.currentTime;
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(v.gain.gain.value, t);
    v.gain.gain.linearRampToValueAtTime(0, t + fade);
    try { v.src.stop(t + fade + 0.02); } catch { /* ignore */ }
    if (v.timer) clearInterval(v.timer);
  }

  sampleFor(tone) {
    switch (tone) {
      case TONE.WAIL: return 'wail';
      case TONE.YELP: return this.opts.variant.yelp;
      case TONE.PHASER: return this.opts.variant.pulsar;
      case TONE.HILO: return 'tone';
      default: return null;
    }
  }

  startSiren(tone) {
    const name = this.sampleFor(tone);
    if (!name) return;
    const v = this.voice(name, { fade: 0.025 });
    v.tone = tone;
    if (tone === TONE.HILO) {
      // HI-LO по паспорту: 1100 / 670 Гц, 55 циклов в минуту — из записанного тона блока
      const hz = this.meta.tone.hz, half = 60 / 55 / 2;
      const hi = 1100 / hz, lo = 670 / hz;
      let next = this.ctx.currentTime, high = true;
      const sched = () => {
        const horizon = this.ctx.currentTime + 3;
        while (next < horizon) {
          v.src.playbackRate.setValueAtTime(high ? hi : lo, next);
          next += half; high = !high;
        }
      };
      sched();
      v.timer = setInterval(sched, 1000);
    }
    this.siren = v;
  }

  stopSiren() { if (this.siren) { this.stopVoice(this.siren, 0.03); this.siren = null; } }

  // ручной вой: разгон, пока держишь, и выбег после отпускания
  manTick() {
    if (!this.ready) return;
    const id = this.opts.variant.man, p = MAN_PROFILE[id], dt = 0.02;
    const held = this.state.man && !this.state.horn;
    if (held) this.manF += ((p.max - this.manF) * p.up + p.floor) * dt;
    else this.manF -= (this.manF * p.down + p.floor * 0.6) * dt;
    this.manF = Math.max(0, Math.min(p.max, this.manF));
    if (this.manF <= 1 && !held) {
      if (this.manV) { this.stopVoice(this.manV, 0.05); this.manV = null; }
      return;
    }
    if (!this.manV) this.manV = this.voice(id, { rate: 0.2, gain: 0, fade: 0.01 });
    const hz = this.meta[id].hz;
    const rate = Math.max(0.05, this.manF / hz);
    const lvlK = Math.min(1, this.manF / (p.max * 0.35));
    const t = this.ctx.currentTime;
    this.manV.src.playbackRate.setTargetAtTime(rate, t, 0.015);
    this.manV.gain.gain.setTargetAtTime(this.manV.lvl * lvlK * lvlK * (this.state.horn ? 0 : 1), t, 0.02);
  }

  set(patch) {
    Object.assign(this.state, patch);
    this.apply();
  }

  apply() {
    if (!this.ready) return;
    const s = this.state;
    if (!this.siren || this.siren.tone !== s.tone) {
      this.stopSiren();
      if (s.tone) this.startSiren(s.tone);
    }
    // HORN перекрывает сирену, PTT глушит всё
    const hornOn = s.horn && !s.ptt;
    if (hornOn && !this.hornV) this.hornV = this.voice(this.opts.variant.horn, { fade: 0.004, dest: this.master });
    if (!hornOn && this.hornV) { this.stopVoice(this.hornV, 0.03); this.hornV = null; }
    this.ramp(this.sirenGate.gain, s.ptt || hornOn ? 0 : 1, 0.012);
    this.ramp(this.radioGate.gain, s.radio && !s.ptt && !hornOn ? 1 : 0, 0.04);
    if (this.micGate) this.ramp(this.micGate.gain, s.ptt ? 1 : 0, 0.01);
    if (s.radio) this.ensureRadio(); else this.stopRadio();
  }

  reset() {
    if (!this.ready) return;
    this.manF = 0;
    if (this.manV) { this.stopVoice(this.manV, 0.03); this.manV = null; }
  }

  // текущая основная частота (для индикатора)
  peakHz() {
    if (!this.ready) return 0;
    const an = this.analyser, n = an.frequencyBinCount;
    if (!this.fbuf || this.fbuf.length !== n) this.fbuf = new Float32Array(n);
    an.getFloatFrequencyData(this.fbuf);
    const hzPerBin = this.ctx.sampleRate / an.fftSize;
    let best = -Infinity, bi = 0;
    for (let i = Math.floor(350 / hzPerBin); i < 2400 / hzPerBin; i++) if (this.fbuf[i] > best) { best = this.fbuf[i]; bi = i; }
    return best > -70 ? bi * hzPerBin : 0;
  }

  // механический щелчок переключателя
  click(strength = 1) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (!this.clickBuf) {
      const n = Math.round(ctx.sampleRate * 0.025);
      this.clickBuf = ctx.createBuffer(1, n, ctx.sampleRate);
      const d = this.clickBuf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.0025));
    }
    const s = ctx.createBufferSource(); s.buffer = this.clickBuf;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 1.2;
    const g = ctx.createGain(); g.gain.value = 1.6 * strength;
    s.connect(bp).connect(g).connect(ctx.destination);
    s.start(t);
  }

  // ---------- микрофон / PA
  get micOn() { return !!this.micStream; }

  async enableMic() {
    if (this.micStream) return true;
    if (!this.ready) throw new Error('Сначала включи пульт');
    setSession('play-and-record');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: { ideal: 1 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      video: false,
    });
    this.micStream = stream;
    const ctx = this.ctx;
    const src = ctx.createMediaStreamSource(stream);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 320; hp.Q.value = 0.9;
    const hp2 = ctx.createBiquadFilter(); hp2.type = 'highpass'; hp2.frequency.value = 260; hp2.Q.value = 0.7;
    const pres = ctx.createBiquadFilter(); pres.type = 'peaking'; pres.frequency.value = 2200; pres.Q.value = 0.9; pres.gain.value = 6;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4200; lp.Q.value = 0.8;
    this.micGain = ctx.createGain(); this.micGain.gain.value = Math.pow(10, this.opts.micDb / 20);
    const sat = ctx.createWaveShaper(); sat.curve = this.shaper(1.6); sat.oversample = '2x';
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = 0.003; comp.release.value = 0.15;
    this.micGate = ctx.createGain(); this.micGate.gain.value = this.state.ptt ? 1 : 0;
    const out = ctx.createGain(); out.gain.value = 1.4;
    src.connect(hp).connect(hp2).connect(pres).connect(lp).connect(this.micGain).connect(sat).connect(comp).connect(this.micGate).connect(out).connect(this.master);
    this.micNodes = [src, out];
    this.micAnalyser = ctx.createAnalyser(); this.micAnalyser.fftSize = 512;
    src.connect(this.micAnalyser);
    return true;
  }

  shaper(k) {
    const n = 2048, c = new Float32Array(n), norm = Math.tanh(k);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / norm; }
    return c;
  }

  disableMic() {
    if (!this.micStream) return;
    this.micStream.getTracks().forEach((t) => t.stop());
    this.micNodes?.forEach((n) => { try { n.disconnect(); } catch { /* ignore */ } });
    this.micStream = null; this.micGate = null; this.micGain = null; this.micAnalyser = null;
    setSession('playback');
  }

  setMicDb(db) {
    this.opts.micDb = db;
    if (this.micGain) this.ramp(this.micGain.gain, Math.pow(10, db / 20), 0.05);
  }

  // ---------- RADIO
  async loadRadio(arrayBuffer) {
    if (!this.ctx) throw new Error('Сначала включи пульт');
    const buf = await new Promise((res, rej) => this.ctx.decodeAudioData(arrayBuffer.slice(0), res, rej));
    this.stopRadio();
    this.radioBuffer = buf;
    if (this.state.radio) this.ensureRadio();
    return buf.duration;
  }

  clearRadio() { this.stopRadio(); this.radioBuffer = null; }

  ensureRadio() {
    if (this.radioSrc || !this.radioBuffer) return;
    const s = this.ctx.createBufferSource();
    s.buffer = this.radioBuffer; s.loop = true;
    s.connect(this.radioGate);
    s.start();
    this.radioSrc = s;
  }

  stopRadio() {
    if (!this.radioSrc) return;
    const s = this.radioSrc; this.radioSrc = null;
    try { s.stop(this.ctx.currentTime + 0.06); } catch { /* ignore */ }
  }
}
