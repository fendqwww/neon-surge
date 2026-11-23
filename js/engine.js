// HAZARD 7007 — аудиодвижок: сирена → эмуляция рупора → лимитер → громкость.
// Микрофон (PTT) и RADIO идут через свои цепочки в общий выход.

export const TONE = { OFF: 0, WAIL: 1, YELP: 2, HILO: 3, PHASER: 4 };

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
    this.micStream = null;
    this.radioBuffer = null;
    this.radioSrc = null;
    this.onReport = null;
    this.state = { tone: 0, man: false, horn: false, ptt: false, radio: false };
    this.opts = { volume: 0.7, micDb: 18, horn: true };
  }

  // Можно звать сколько угодно раз (на любой жест) — контекст создаётся один.
  start() {
    if (!this.startPromise) this.startPromise = this._start().catch((e) => { this.startPromise = null; this.ctx = null; throw e; });
    else this.resume();
    return this.startPromise;
  }

  async _start() {
    setSession('playback');
    // Трюк для iPhone: тихий <audio> переводит вкладку в «медиа»-режим,
    // и звук идёт даже при включённом беззвучном переключателе.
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
    if (!ctx.audioWorklet) throw new Error('Браузер не поддерживает AudioWorklet');
    await ctx.audioWorklet.addModule(new URL('./siren-worklet.js', import.meta.url));

    const node = new AudioWorkletNode(ctx, 'hazard-siren', {
      numberOfInputs: 0, numberOfOutputs: 2, outputChannelCount: [1, 1],
    });
    this.node = node;
    node.port.onmessage = (e) => this.onReport && this.onReport(e.data);

    // ---------- мастер
    this.master = ctx.createGain();
    this.master.gain.value = 1;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4; limiter.knee.value = 2; limiter.ratio.value = 20;
    limiter.attack.value = 0.002; limiter.release.value = 0.12;
    this.volume = ctx.createGain();
    this.volume.gain.value = this.curve(this.opts.volume);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.6;
    this.master.connect(limiter).connect(this.volume).connect(this.analyser).connect(ctx.destination);

    // ---------- эмуляция рупорного динамика (общая для сирены и HORN)
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 330; hp.Q.value = 0.8;
    const hp2 = ctx.createBiquadFilter(); hp2.type = 'highpass'; hp2.frequency.value = 280; hp2.Q.value = 0.6;
    const body = ctx.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 1350; body.Q.value = 0.9; body.gain.value = 4;
    const bite = ctx.createBiquadFilter(); bite.type = 'peaking'; bite.frequency.value = 2900; bite.Q.value = 1.4; bite.gain.value = 3.5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6200; lp.Q.value = 0.7;
    const drive = ctx.createWaveShaper(); drive.curve = this.shaper(2.2); drive.oversample = '4x';
    const lp2 = ctx.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 9000; lp2.Q.value = 0.5;
    this.hornBus = ctx.createGain(); this.hornBus.gain.value = 1;
    this.cleanBus = ctx.createGain(); this.cleanBus.gain.value = 0;
    this.hornBus.connect(hp).connect(hp2).connect(body).connect(bite).connect(lp).connect(drive).connect(lp2).connect(this.master);
    this.cleanBus.connect(this.master);

    // сирена
    this.sirenGate = ctx.createGain(); this.sirenGate.gain.value = 1;
    const sirenLevel = ctx.createGain(); sirenLevel.gain.value = 0.8;
    node.connect(this.sirenGate, 0).connect(sirenLevel);
    this.sirenLevel = sirenLevel;
    sirenLevel.connect(this.hornBus);
    sirenLevel.connect(this.cleanBus);

    // HORN — форманты медного рупора поверх зуммера
    const hornIn = ctx.createGain(); hornIn.gain.value = 1;
    node.connect(hornIn, 1);
    const hornSum = ctx.createGain(); hornSum.gain.value = 1.6;
    for (const [f, q, g] of [[470, 5, 0.55], [930, 7, 1], [1260, 8, 0.9], [1640, 7, 0.6], [2350, 5, 0.3]]) {
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
      const gg = ctx.createGain(); gg.gain.value = g;
      hornIn.connect(bp).connect(gg).connect(hornSum);
    }
    const hornDirect = ctx.createGain(); hornDirect.gain.value = 0.12;
    hornIn.connect(hornDirect).connect(hornSum);
    hornSum.connect(this.hornBus);
    const hornClean = ctx.createGain(); hornClean.gain.value = 0.7;
    hornSum.connect(hornClean).connect(this.cleanBus);
    this.hornClean = hornClean;

    // RADIO
    this.radioGate = ctx.createGain(); this.radioGate.gain.value = 0;
    this.radioGate.connect(this.master);

    // служебные бипы панели
    this.beepBus = ctx.createGain(); this.beepBus.gain.value = 0.18;
    this.beepBus.connect(this.volume);

    this.ready = true;
    this.setTimbre(this.opts.horn);
    this.apply();
    if (this.onReady) this.onReady();
  }

  async resume() {
    if (!this.ctx) return;
    if (this.ctx.state !== 'running') { try { await this.ctx.resume(); } catch { /* ignore */ } }
    if (this.keepAlive && this.keepAlive.paused) this.keepAlive.play().catch(() => {});
  }

  curve(v) { return v <= 0 ? 0 : Math.pow(v, 1.6) * 1.15; }

  shaper(k) {
    const n = 2048, c = new Float32Array(n), norm = Math.tanh(k);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / norm; }
    return c;
  }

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

  setTimbre(horn) {
    this.opts.horn = horn;
    if (!this.ready) return;
    this.ramp(this.hornBus.gain, horn ? 1 : 0, 0.03);
    this.ramp(this.cleanBus.gain, horn ? 0 : 1, 0.03);
    this.node.port.postMessage({ square: horn });
  }

  set(patch) {
    Object.assign(this.state, patch);
    this.apply();
  }

  apply() {
    if (!this.ready) return;
    const s = this.state;
    this.node.port.postMessage({ tone: s.tone, man: s.man, horn: s.horn && !s.ptt });
    // PTT глушит сирену и радио, как в настоящем блоке
    this.ramp(this.sirenGate.gain, s.ptt ? 0 : 1, 0.015);
    this.ramp(this.radioGate.gain, s.radio && !s.ptt && !s.horn ? 1 : 0, 0.04);
    if (this.micGate) this.ramp(this.micGate.gain, s.ptt ? 1 : 0, 0.01);
    if (s.radio) this.ensureRadio(); else this.stopRadio();
  }

  reset() { if (this.ready) this.node.port.postMessage({ reset: true }); }

  beep(freq = 2000, dur = 0.06, when = 0) {
    if (!this.ready) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator(); o.type = 'square'; o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + 0.004);
    g.gain.setValueAtTime(1, t + dur - 0.01);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g).connect(this.beepBus);
    o.start(t); o.stop(t + dur + 0.02);
  }

  // механический щелчок галетного переключателя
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
    if (!this.ready) throw new Error('Сначала включи питание');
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
    if (!this.ctx) throw new Error('Сначала включи питание');
    const buf = await this.ctx.decodeAudioData(arrayBuffer.slice(0));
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
