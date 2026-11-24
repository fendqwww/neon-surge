// HAZARD 7007 — звуковой движок.
// Звучат записи настоящего Hazard 7007 с видео (sounds/*.wav); synth.js в отдельном звуковом потоке
// (AudioWorklet) решает, что и с какой высоты играть, и плавно переходит между записями.

export const TONE = { OFF: 0, WAIL: 1, YELP: 2, HILO: 3, PHASER: 4 };

function silentWavUrl() {
  const rate = 44100, n = rate * 3, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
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
    this.node = null;
    this.state = { power: false, tone: 0, man: 'off', manHeld: false, horn: false, mute: false, radio: false };
    this.opts = { volume: 0.5, micDb: 18, source: 'rec' };
    this.hz = 0;          // текущая частота тона (для дисплея)
    this.horning = false;
    this.wolfing = false;
    this.micStream = null;
    this.radioBuffer = null;
    this.radioSrc = null;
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
      if (this.mediaEl && this.mediaEl.paused && this.useMedia !== false) this.mediaEl.play().catch(() => {});
    } catch { /* ignore */ }
    return this.running;
  }

  get running() { return !!this.ctx && this.ctx.state === 'running'; }

  start() {
    this.unlock();
    if (!this.startPromise) this.startPromise = this._start().catch((e) => { this.startPromise = null; throw e; });
    return this.startPromise;
  }

  buildGraph() {
    const ctx = this.ctx;
    // тоны идут чисто, почти на полную шкалу; громкость ручки — до лимитера,
    // лимитер только страхует микрофон и RADIO у самого потолка
    this.master = ctx.createGain();
    this.post = this.master; // сюда же идёт микрофон
    this.volume = ctx.createGain();
    this.volume.gain.value = this.curve(this.opts.volume);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.3;
    // без лимитера (как у образца): голоса не выше 0.975, громкость — линейная ручка
    this.master.connect(this.volume).connect(this.analyser);
    // Вывод. На iPhone звук из веб-аудио идёт «системным» путём — тонко, как пищалка.
    // Видео (TikTok и любой плеер) iOS играет как медиа, с обработкой динамика: плотно и громко.
    // Поэтому пускаем звук пульта через медиаплеер страницы (<audio> с потоком), как видео.
    // Пока плеер не заиграл — звук идёт напрямую, чтобы не было тишины.
    this.out = ctx.createGain();
    this.analyser.connect(this.out);
    this.direct = ctx.createGain();
    this.out.connect(this.direct).connect(ctx.destination);
    try {
      if (ctx.createMediaStreamDestination && 'srcObject' in HTMLMediaElement.prototype) {
        this.streamDest = ctx.createMediaStreamDestination();
        this.out.connect(this.streamDest);
        const el = document.createElement('audio');
        el.setAttribute('playsinline', ''); el.autoplay = false;
        el.srcObject = this.streamDest.stream;
        el.addEventListener('playing', () => { this.mediaOut = true; this.ramp(this.direct.gain, 0, 0.03); });
        el.addEventListener('pause', () => { this.mediaOut = false; this.ramp(this.direct.gain, 1, 0.03); });
        el.style.display = 'none';
        (document.body || document.documentElement).appendChild(el);
        this.mediaEl = el;
      }
    } catch { this.mediaEl = null; }
    this.radioGate = ctx.createGain(); this.radioGate.gain.value = 0;
    this.radioGate.connect(this.master);
    // тон сирены: телефонный динамик сильнее всего «орёт» около 2 кГц — там, где вой упирается в верх.
    // На видео верх тоже на 4–8 дБ тише середины (рупор и микрофон). Мягко убираем крик и добавляем «тела».
    const bq = (type, f, q, g) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = g; return b; };
    // записи идут как есть, без эквалайзера
    this.toneIn = ctx.createGain();
    this.toneIn.connect(this.master);
  }

  async _start() {
    const ctx = this.ctx;
    // HZ_SYNTH_URL — для сборки одним файлом (tools/single.py)
    const url = window.HZ_SYNTH_URL || new URL('synth.js?v=26', import.meta.url);
    let node = null;
    if (ctx.audioWorklet && window.AudioWorkletNode) {
      try {
        await ctx.audioWorklet.addModule(url);
        node = new AudioWorkletNode(ctx, 'hazard-synth', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
        node.port.onmessage = (e) => this.onSynth(e.data);
        this.send = (m, tr) => node.port.postMessage(m, tr || []);
      } catch { node = null; }
    }
    if (!node) {
      // старый Safari без AudioWorklet: тот же генератор в основном потоке
      if (!window.HazardSynth) await new Promise((res, rej) => {
        const s = document.createElement('script'); s.src = url; s.onload = res; s.onerror = () => rej(new Error('нет файла звука'));
        document.head.appendChild(s);
      });
      const syn = new window.HazardSynth(ctx.sampleRate);
      syn.onStat = (m) => this.onSynth(m);
      node = ctx.createScriptProcessor(1024, 1, 1);
      const blk = new Float32Array(128);
      node.onaudioprocess = (e) => {
        const out = e.outputBuffer.getChannelData(0);
        for (let i = 0; i < out.length; i += 128) { syn.render(blk); out.set(blk, i); }
      };
      this.send = (m) => syn.message(m);
    }
    node.connect(this.toneIn);
    this.node = node;
    // пульт включается только когда записи блока уже загружены — иначе первые секунды
    // звучал бы запасной синтез (писк), а потом звук «перескакивал» на записи
    let ok = false;
    try {
      ok = await Promise.race([this.loadSounds(), new Promise((res) => setTimeout(() => res(false), 15000))]);
    } catch { ok = false; }
    this.recFailed = !ok;
    // записи не загрузились совсем — тогда, и только тогда, синтез по тем же замерам
    this.send({ type: 'source', id: ok ? this.opts.source : 'synth' });
    this.ready = true;
    this.push();
    if (this.onReady) this.onReady();
  }

  // адрес файла: обычный сайт — рядом с js/, сборка одним файлом — из window.HZ_FILES
  fileUrl(path) {
    return (window.HZ_FILES && window.HZ_FILES[path]) || new URL('../' + path + '?v=26', import.meta.url);
  }

  async fetchOk(path) {
    let last;
    for (let i = 0; i < 3; i++) {
      try {
        const r = await fetch(this.fileUrl(path), { cache: i ? 'reload' : 'default' });
        if (r.ok) return r;
        last = new Error('HTTP ' + r.status);
      } catch (e) { last = e; }
    }
    throw last;
  }

  async decode(path) {
    const ab = await (await this.fetchOk(path)).arrayBuffer();
    const buf = await new Promise((res, rej) => this.ctx.decodeAudioData(ab, res, rej));
    return new Float32Array(buf.getChannelData(0));
  }

  // записи блока: WAIL, YELP, HORN, ровный тон (из него PHASER, HI-LO и MAN) и «Волк»
  async loadSounds() {
    const meta = await (await this.fetchOk('sounds/meta.json')).json();
    const names = ['wail', 'yelp', 'phaser', 'horn', 'trill', 'tone']; // всё — записи с видео блока
    let ok = 0;
    await Promise.all(names.map(async (name) => {
      try {
        const pcm = await this.decode('sounds/' + name + '.wav');
        const m = meta[name] || {};
        this.send({ type: 'sample', name, pcm, loopStart: m.loopStart || 0, track: m.track, step: m.trackStep, hz: m.hz }, [pcm.buffer]);
        ok++;
      } catch { /* без этой записи — синтез */ }
    }));
    // «Волк» нужен не сразу — догружается в фоне
    this.decode('sounds/wolf.wav').then((pcm) => {
      this.send({ type: 'wolfData', pcm }, [pcm.buffer]);
      this.wolfReady = true;
    }).catch(() => { /* без «Волка» */ });
    this.recReady = ok === names.length;
    return this.recReady;
  }

  onSynth(m) {
    if (m.type !== 'stat') return;
    this.hz = m.f;
    this.horning = m.horn;
    this.wolfing = m.wolf;
    this.playingRec = m.rec;
  }

  resume() { if (this.ctx) this.unlock(); }

  curve(v) { return v <= 0 ? 0 : v; }

  ramp(param, value, time = 0.012) {
    const t = this.ctx.currentTime;
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
    param.linearRampToValueAtTime(value, t + time);
  }

  setVolume(v) {
    this.opts.volume = v;
    if (this.ctx) this.ramp(this.volume.gain, this.curve(v), 0.05);
  }

  // вывод: 'media' — через медиаплеер, как видео (плотнее); 'direct' — напрямую (меньше задержка)
  setOutput(id) {
    this.useMedia = id !== 'direct';
    if (!this.mediaEl) return;
    if (this.useMedia) this.mediaEl.play().catch(() => {});
    else this.mediaEl.pause();
  }

  // 'rec' — записи блока, 'synth' — генерация по замерам
  setSource(id) {
    this.opts.source = id;
    if (this.ready) this.send({ type: 'source', id: this.recFailed ? 'synth' : id });
  }

  // patch: power, tone (TONE), man ('off' | 'manual' | 'pa' | 'wolf'), manHeld, horn, mute (PTT), radio
  set(patch) {
    const was = { ...this.state };
    Object.assign(this.state, patch);
    const s = this.state;
    if (!this.ready) return;
    if (s.man === 'wolf' && s.manHeld && !was.manHeld && s.power && !s.mute) this.send({ type: 'wolf' });
    if ((was.man === 'wolf' && s.man !== 'wolf') || !s.power) this.send({ type: 'wolfStop' });
    this.push();
  }

  push() {
    if (!this.ready) return;
    const s = this.state;
    this.send({
      type: 'state',
      s: {
        power: s.power, mode: s.mode, tone: s.tone, horn: s.horn, mute: s.mute, hold: !!s.hold,
      },
    });
    const manSounds = !!s.hold;
    this.ramp(this.radioGate.gain, s.power && s.radio && !s.mute && !s.horn && !manSounds ? 1 : 0, 0.06);
    if (this.micGate) this.ramp(this.micGate.gain, s.mute ? 1 : 0, 0.01);
    if (s.radio && s.power) this.ensureRadio(); else this.stopRadio();
  }

  reset() {
    if (!this.ready) return;
    this.send({ type: 'reset' });
    this.push();
  }

  peakHz() { return this.ready && this.state.power ? this.hz : 0; }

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
    const g = ctx.createGain(); g.gain.value = 1.2 * strength;
    s.connect(bp).connect(g).connect(this.out);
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
    this.micGate = ctx.createGain(); this.micGate.gain.value = this.state.mute ? 1 : 0;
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
    if (this.state.radio && this.state.power) this.ensureRadio();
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
    try { s.stop(this.ctx.currentTime + 0.08); } catch { /* ignore */ }
  }
}
