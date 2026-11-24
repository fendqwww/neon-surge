// HAZARD 7007 — аудиодвижок на живых записях блока.
// Все тоны — петли, вырезанные из видео с настоящим Hazard 7007 (папка sounds/).
// HI-LO и ручной вой (MAN) играются из записанного тона блока с изменением скорости.

export const TONE = { OFF: 0, WAIL: 1, YELP: 2, HILO: 3, PHASER: 4 };

export const VARIANTS = {
  yelp: [{ id: 'yelp', name: 'YELP 1' }, { id: 'yelp2', name: 'YELP 2' }],
  man: [{ id: 'tone', name: 'Ручная сирена' }, { id: 'wolf', name: 'Волк' }],
  horn: [{ id: 'horn3', name: 'HORN 1' }, { id: 'horn', name: 'HORN 2' }, { id: 'horn2', name: 'HORN 3' }],
};

// Звуки: «чистые» (sounds/) — контур частоты снят с записей блока, собраны заново без шума и эха;
// «запись» (sounds/rec/) — сами куски видео как есть. «Волк» — всегда запись.
const FILES = ['wail', 'yelp', 'yelp2', 'pulsar', 'horn', 'horn2', 'horn3', 'tone', 'hilo'];
const LEVELS = { clean: 0.68, rec: 0.34 }; // целевой RMS: чистые идут почти в полную шкалу

// Ручная сирена (MAN), снято с записи блока:
// держишь — разгон ~370 → 1430 Гц за 0.27 с (≈3900 Гц/с), потолок ~1500 Гц;
// отпустил — спад по экспоненте (1216 → 484 Гц за 0.72 с, k ≈ 1.27/с), ниже ~300 Гц глохнет.
const MAN = { start: 370, max: 1450, rise: 2600, fall: 0.9, cut: 300, spinTo: 1150 };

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
    this.state = { tone: 0, auto: false, man: false, horn: false, ptt: false, radio: false };
    this.opts = { volume: 0.7, micDb: 18, set: 'clean', variant: { yelp: 'yelp', horn: 'horn3', man: 'tone' } };
    this.wolfV = null;
  }

  // Вызывать СИНХРОННО внутри жеста (touchend / click / keydown) — иначе iPhone не даст звук.
  unlock() {
    try {
      if (!this.ctx) {
        setSession('playback');
        const AC = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AC({ latencyHint: 'interactive' });
        this.buildGraph();
        this.ctx.onstatechange = () => { if (this.onState) this.onState(this.ctx.state); };
      }
      const ctx = this.ctx;
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      // короткий тихий буфер прямо в жесте — «будит» вывод на iOS
      const b = ctx.createBuffer(1, 1, ctx.sampleRate);
      const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0);
      // тихий медиа-трек: звук идёт и при бесшумном режиме
      if (!this.keepAlive) {
        this.keepAlive = new Audio(silentWavUrl());
        this.keepAlive.loop = true;
        this.keepAlive.setAttribute('playsinline', '');
        this.keepAlive.volume = 0.01;
      }
      if (this.keepAlive.paused) this.keepAlive.play().catch(() => {});
    } catch { /* ignore */ }
    return this.running;
  }

  get running() { return !!this.ctx && this.ctx.state === 'running'; }

  // Можно звать на любой жест — записи грузятся один раз.
  start() {
    this.unlock();
    if (!this.startPromise) this.startPromise = this._start().catch((e) => { this.startPromise = null; throw e; });
    return this.startPromise;
  }

  buildGraph() {
    const ctx = this.ctx;
    // «Рупор»: лёгкий перегруз как у усилителя (чуть гармоник — звук плотнее),
    // подъём середины, срез писка сверху. Источники уже чистые и почти в полную шкалу,
    // поэтому без «каши»: компрессор только придерживает пики.
    this.master = ctx.createGain();
    this.drive = ctx.createGain(); this.drive.gain.value = 1.15;
    const sat = ctx.createWaveShaper(); sat.curve = this.shaper(1.4); sat.oversample = '4x';
    const body = ctx.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 700; body.Q.value = 0.9; body.gain.value = 3;
    const lowCut = ctx.createBiquadFilter(); lowCut.type = 'highpass'; lowCut.frequency.value = 260; lowCut.Q.value = 0.7;
    const air = ctx.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = 4500; air.gain.value = -6;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -8; comp.knee.value = 4; comp.ratio.value = 4;
    comp.attack.value = 0.003; comp.release.value = 0.15;
    const makeup = ctx.createGain(); makeup.gain.value = 1.25;
    this.post = ctx.createGain(); // сюда же идёт микрофон (у него своя обработка)
    this.master.connect(this.drive).connect(sat).connect(lowCut).connect(body).connect(air).connect(comp).connect(makeup).connect(this.post);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2; limiter.knee.value = 0; limiter.ratio.value = 20;
    limiter.attack.value = 0.001; limiter.release.value = 0.08;
    this.volume = ctx.createGain();
    this.volume.gain.value = this.curve(this.opts.volume);
    const clip = ctx.createWaveShaper(); clip.curve = this.shaper(1.2); clip.oversample = '2x';
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.analyser.smoothingTimeConstant = 0.3;
    this.post.connect(limiter).connect(this.volume).connect(clip).connect(this.analyser).connect(ctx.destination);

    this.sirenGate = ctx.createGain();
    this.sirenGate.connect(this.master);
    this.radioGate = ctx.createGain(); this.radioGate.gain.value = 0;
    this.radioGate.connect(this.master);
  }

  async fetchOk(u) {
    let last;
    for (let i = 0; i < 3; i++) {
      try { const r = await fetch(u, { cache: i ? 'reload' : 'default' }); if (r.ok) return r; last = new Error('HTTP ' + r.status); }
      catch (e) { last = e; }
    }
    throw last;
  }

  async loadSet(set) {
    const ctx = this.ctx;
    const root = new URL('../sounds/', import.meta.url);
    const base = set === 'rec' ? new URL('rec/', root) : root;
    const meta = await (await this.fetchOk(new URL('meta.json', base))).json();
    const buf = {}, bad = [];
    const files = FILES.filter((n) => meta[n]).map((n) => [n, base]);
    if (!this.buf.wolf) files.push(['wolf', root]);
    await Promise.all(files.map(async ([n, b]) => {
      try {
        const ab = await (await this.fetchOk(new URL(n + '.wav', b))).arrayBuffer();
        buf[n] = await new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej));
      } catch { bad.push(n); }
    }));
    if (bad.length === files.length) throw new Error('записи не скачались — проверь интернет');
    if (!meta.wolf) meta.wolf = this.meta.wolf;
    if (this.buf.wolf) buf.wolf = this.buf.wolf;
    this.meta = meta; this.buf = buf; this.loadedSet = set;
  }

  // переключить «чистый звук» / «запись с видео» на лету
  async setSoundSet(set) {
    this.opts.set = set;
    if (!this.ready || this.loadedSet === set) return;
    await this.loadSet(set);
    this.stopSiren(0.02);
    if (this.hornV) { this.stopVoice(this.hornV, 0.02); this.hornV = null; }
    if (this.manV) { this.stopVoice(this.manV, 0.02); this.manV = null; }
    this.apply(); this.manTick();
  }

  async _start() {
    await this.loadSet(this.opts.set);
    this.ready = true;
    this.apply();
    this.manTimer = setInterval(() => this.manTick(), 20);
    if (this.onReady) this.onReady();
  }

  resume() { if (this.ctx) this.unlock(); }

  get level() { return LEVELS[this.loadedSet] || LEVELS.clean; }

  curve(v) { return v <= 0 ? 0 : Math.pow(v, 1.25) * 1.3; }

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
    if (kind === 'man') this.reset();
  }

  // ---------- воспроизведение петель
  voice(name, { offset = 0, rate = 1, gain = 1, fade = 0.02, dest } = {}) {
    const ctx = this.ctx;
    const m = this.meta[name] || { loopStart: 0, loopEnd: 0.1, rms: 1 };
    const b = this.buf[name] || ctx.createBuffer(1, 4410, ctx.sampleRate); // нет файла — тишина вместо падения
    const s = ctx.createBufferSource();
    s.buffer = b; s.loop = true;
    s.loopStart = m.loopStart; s.loopEnd = Math.min(m.loopEnd, b.duration);
    s.playbackRate.value = rate;
    const g = ctx.createGain();
    const lvl = Math.min(3, this.level / m.rms) * gain;
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(lvl, t + fade);
    s.connect(g).connect(dest || this.sirenGate);
    s.start(t, offset);
    return { src: s, gain: g, lvl: Math.min(3, this.level / m.rms), name };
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
      case TONE.PHASER: return 'pulsar';
      case TONE.HILO: return this.buf.hilo ? 'hilo' : 'tone';
      default: return null;
    }
  }

  startSiren(tone, fade = 0.025) {
    const name = this.sampleFor(tone);
    if (!name) return;
    const v = this.voice(name, { fade });
    v.tone = tone;
    if (tone === TONE.HILO && name === 'tone') {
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

  stopSiren(fade = 0.03) { if (this.siren) { this.stopVoice(this.siren, fade); this.siren = null; } }

  // Главная логика кнопки MAN (как на видео с блоком):
  //  • PA: держишь — разгон и трель (видео 4); отпустил — спад от текущей высоты;
  //  • STANDBY / RADIO: ручная сирена — держишь, разгон; отпустил — спад;
  //  • частые нажатия продолжают с текущей высоты — «спадающий ритм».
  manTick() {
    if (!this.ready) return;
    const st = this.state, dt = 0.02;
    const pressed = st.man && !st.ptt; // MAN и HORN можно держать вместе — «кряк» поверх тона
    const tone = st.tone;

    // HILO / YELP / WAIL (и тон, на который их переключила MAN) воют сами
    if (tone && st.auto) {
      if (!this.siren || this.siren.tone !== tone) {
        if (this.siren) this.stopSiren(0.03);
        this.startSiren(tone, 0.03);
      }
      if (this.manV) { this.stopVoice(this.manV, 0.08); this.manV = null; this.manF = 0; }
      return;
    }

    if (this.siren) {
      if (!pressed) {
        const f = this.peakHz() || 1200;
        this.stopSiren(0.04);
        this.manF = Math.max(450, Math.min(MAN.max, f));
        this.ensureMan(0.04);
      } else if (this.siren.tone !== tone) {
        this.stopSiren(0.03);
        if (tone) this.startSiren(tone); else this.ensureMan(0.03);
        return;
      } else return;
    }

    const manual = pressed && (tone || this.opts.variant.man === 'tone');
    if (manual) {
      if (this.manF < MAN.start) this.manF = MAN.start;
      const room = Math.max(0, 1 - this.manF / MAN.max);
      this.manF = Math.min(MAN.max, this.manF + MAN.rise * Math.sqrt(room) * dt);
      // HILO / YELP / WAIL включаются сразу, как на видео; PA — после разгона (видео 4)
      // на PA нажатие во время спада сразу даёт всплеск трели (видео 4, 13–14.6 с)
      if (tone && (this.manF >= MAN.spinTo || (this.manV && this.manF > 650))) {
        this.startSiren(tone, tone === TONE.PHASER ? 0.05 : 0.008);
        if (this.manV) { this.stopVoice(this.manV, 0.04); this.manV = null; }
        return;
      }
    } else {
      this.manF *= Math.exp(-MAN.fall * dt);
    }
    if (!manual && this.manF <= MAN.cut) {
      this.manF = 0;
      if (this.manV) { this.stopVoice(this.manV, 0.06); this.manV = null; }
      return;
    }
    this.ensureMan(0.012);
    const t = this.ctx.currentTime;
    const lvl = this.manV.lvl * Math.min(1, (this.manF - MAN.cut) / 120 + (manual ? 1 : 0));
    this.manV.src.playbackRate.setTargetAtTime(this.manF / this.meta.tone.hz, t, 0.012);
    this.manV.gain.gain.setTargetAtTime(Math.min(this.manV.lvl, lvl), t, 0.02);
  }

  ensureMan(fade) {
    if (!this.manV && this.manF > 0) {
      this.manV = this.voice('tone', { rate: this.manF / this.meta.tone.hz, fade, dest: this.master });
    }
  }

  // «Волк»: записанный вой целиком, каждое нажатие запускает его заново
  wolf() {
    const ctx = this.ctx, b = this.buf.wolf;
    if (this.wolfV) this.stopVoice(this.wolfV, 0.03);
    const s = ctx.createBufferSource(); s.buffer = b;
    const g = ctx.createGain(); const lvl = Math.min(3, LEVELS.rec / this.meta.wolf.rms);
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lvl, t + 0.004);
    s.connect(g).connect(this.master);
    s.start(t);
    const v = { src: s, gain: g, lvl };
    s.onended = () => { if (this.wolfV === v) { this.wolfV = null; this.apply(); } };
    this.wolfV = v;
  }

  set(patch) {
    const wasMan = this.state.man;
    Object.assign(this.state, patch);
    if (this.ready && this.state.man && !wasMan && !this.state.tone && this.opts.variant.man === 'wolf' && !this.state.ptt) this.wolf();
    this.apply();
    this.manTick();
  }

  apply() {
    if (!this.ready) return;
    const s = this.state;
    // HORN ложится поверх тона (как на видео 3, 8–10 с), тон под ним приглушается; PTT глушит всё
    const hornOn = s.horn && !s.ptt;
    if (hornOn && !this.hornV) this.hornV = this.voice(this.opts.variant.horn, { fade: 0.004, dest: this.master });
    if (!hornOn && this.hornV) { this.stopVoice(this.hornV, 0.03); this.hornV = null; }
    this.ramp(this.sirenGate.gain, s.ptt ? 0 : hornOn ? 0.4 : 1, 0.012);
    this.ramp(this.radioGate.gain, s.radio && !s.ptt && !hornOn ? 1 : 0, 0.04);
    if (this.micGate) this.ramp(this.micGate.gain, s.ptt ? 1 : 0, 0.01);
    if (s.radio) this.ensureRadio(); else this.stopRadio();
  }

  reset() {
    if (!this.ready) return;
    this.manF = 0;
    if (this.manV) { this.stopVoice(this.manV, 0.03); this.manV = null; }
    if (this.wolfV) { this.stopVoice(this.wolfV, 0.03); this.wolfV = null; }
    this.apply();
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
    src.connect(hp).connect(hp2).connect(pres).connect(lp).connect(this.micGain).connect(sat).connect(comp).connect(this.micGate).connect(out).connect(this.post);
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
