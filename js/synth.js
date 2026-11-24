// HAZARD 7007 — звук пульта. Звучат записи с видео настоящего блока (sounds/*.wav).
// Логика — как у блока на видео:
//  • выбрал режим ручкой — тишина;
//  • нажал MAN — пошёл тон режима (держится сам); ещё нажатие — другой тон; ещё — тишина (это решает app.js, сюда приходит tone);
//  • держишь MAN — разгон и трель (видео 4), отпустил — спад;
//  • HORN — поверх всего, каждое нажатие с начала записи; PTT глушит всё.
// Один файл работает и в AudioWorklet, и в обычном окне (запасной вариант для старых iOS).
(function (root) {
  'use strict';

  const T = { OFF: 0, WAIL: 1, YELP: 2, HILO: 3, PHASER: 4 };
  // голоса
  const V = { OFF: 0, WAIL: 1, YELP: 2, PHASER: 3, HILO: 4, HORN: 5, SPIN: 6, FALL: 7, DECAY: 8 };
  // спад до тишины (как мотор на видео): τ ≈ 0.8 с, ниже ~280 Гц глохнет
  const DECAY = { tau: 0.8, cut: 280, fallEnd: 870 };
  const TONE_V = { 1: V.WAIL, 2: V.YELP, 3: V.HILO, 4: V.PHASER };
  const NAME = { 1: 'wail', 2: 'yelp', 3: 'phaser', 5: 'horn', 6: 'spin', 7: 'fall' };
  const HILO = { a: 1100, b: 670, half: 0.5 };       // HI-LO из ровного тона блока
  const LEVEL = 0.975;

  function read(pcm, pos) {
    const i = pos | 0, fr = pos - i;
    const a = pcm[i], b = i + 1 < pcm.length ? pcm[i + 1] : a;
    return a + (b - a) * fr;
  }

  class HazardSynth {
    constructor(sr) {
      this.sr = sr;
      this.s = { power: false, mode: 3, tone: 0, hold: false, horn: false, mute: false };
      this.rec = {};
      this.gain = new Float64Array(9);
      this.pos = new Float64Array(9);
      this.decaying = false; this.decayF = 0; this.toneWas = 0;
      this.hiloT = 0;
      this.holdWas = false; this.hornWas = false; this.falling = false;
      this.wolf = null; this.wolfPos = -1; this.wolfGain = 1;
      this.gm = 0;
      this.fade = 1 / (0.010 * sr);   // переход между голосами — 10 мс
      this.f = 0; this.statN = 0; this.statPeak = 0; this.onStat = null;
    }

    message(m) {
      if (!m) return;
      if (m.type === 'state') Object.assign(this.s, m.s);
      else if (m.type === 'sample') {
        let peak = 0; for (let i = 0; i < m.pcm.length; i++) peak = Math.max(peak, Math.abs(m.pcm[i]));
        this.rec[m.name] = { pcm: m.pcm, ls: Math.round((m.loopStart || 0) * this.sr), hz: m.hz || 0, k: peak > 0 ? LEVEL / peak : 1, track: m.track, step: (m.step || 0.02) * this.sr };
      } else if (m.type === 'wolfData') {
        let peak = 0; for (let i = 0; i < m.pcm.length; i++) peak = Math.max(peak, Math.abs(m.pcm[i]));
        this.wolf = m.pcm; this.wolfGain = peak > 0 ? LEVEL / peak : 1;
      } else if (m.type === 'wolf') { if (this.wolf) this.wolfPos = 0; }
      else if (m.type === 'wolfStop') this.wolfPos = -1;
      else if (m.type === 'reset') { this.falling = false; this.wolfPos = -1; }
    }

    target() {
      const s = this.s, R = this.rec;
      if (!s.power || s.mute) return V.OFF;
      if (s.hold) {
        const sp = R.spin;
        if (sp && this.pos[V.SPIN] < sp.pcm.length - 0.012 * this.sr) return V.SPIN;
        return V.PHASER;
      }
      if (s.tone) return TONE_V[s.tone];
      if (this.falling) return V.FALL;
      if (this.decaying) return V.DECAY;
      return V.OFF;
    }

    render(out) {
      const n = out.length, sr = this.sr, s = this.s, R = this.rec;
      if (s.hold && !this.holdWas) { this.pos[V.SPIN] = 0; this.falling = false; this.decaying = false; }
      // выключили тон (кнопкой или сменой режима) — плавный спад с той высоты, где был
      if (this.toneWas && !s.tone && !s.hold && s.power && this.f > DECAY.cut) { this.decayF = this.f; this.decaying = true; this.falling = false; }
      if (s.tone) this.decaying = false;
      this.toneWas = s.tone;
      if (!s.hold && this.holdWas && !s.tone) { this.pos[V.FALL] = 0; this.falling = true; }
      this.holdWas = !!s.hold;
      if (s.horn && !this.hornWas) this.pos[V.HORN] = 0;
      this.hornWas = !!s.horn;
      if (!s.power) { this.falling = false; this.decaying = false; }
      const dk = Math.exp(-1 / (DECAY.tau * sr));
      const tone = R.tone;
      let peak = 0;

      for (let i = 0; i < n; i++) {
        const tgt = this.target();
        let y = 0, hornY = 0;
        for (let v = 1; v <= 8; v++) {
          // HORN — отдельный слой поверх: сирена под ним идёт дальше (видео 3 и 4)
          const g = this.gain[v], want = v === V.HORN ? (s.horn && s.power && !s.mute ? 1 : 0) : v === tgt ? 1 : 0;
          if (g !== want) this.gain[v] = want > g ? Math.min(1, g + this.fade) : Math.max(0, g - this.fade);
          if (this.gain[v] <= 0) {
            // затихший голос в следующий раз начнётся с начала записи
            if (v !== V.SPIN && v !== V.FALL && v !== V.HORN) this.pos[v] = 0;
            continue;
          }
          let x = 0;
          if (v === V.DECAY) {
            if (tone) {
              const amp = Math.max(0, Math.min(1, (this.decayF - DECAY.cut) / 150));
              x = read(tone.pcm, this.pos[v]) * tone.k * amp;
              this.pos[v] += this.decayF / tone.hz; while (this.pos[v] >= tone.pcm.length) this.pos[v] -= tone.pcm.length;
            }
            this.decayF *= dk;
            if (this.decayF < DECAY.cut) this.decaying = false;
          } else if (v === V.HILO) {
            if (tone) {
              this.hiloT += 1 / sr;
              const f = (this.hiloT % (2 * HILO.half)) < HILO.half ? HILO.a : HILO.b;
              x = read(tone.pcm, this.pos[v]) * tone.k;
              this.pos[v] += f / tone.hz; while (this.pos[v] >= tone.pcm.length) this.pos[v] -= tone.pcm.length;
              if (v === tgt) this.f = f;
            }
          } else {
            const r = R[NAME[v]];
            if (r) {
              const p = this.pos[v];
              if (p < r.pcm.length) x = read(r.pcm, p) * r.k;
              this.pos[v] = p + 1;
              if (v !== V.SPIN && v !== V.FALL && this.pos[v] >= r.pcm.length) this.pos[v] = r.ls + (this.pos[v] - r.pcm.length);
              // запись спада кончилась (~800 Гц) — дальше скатываемся до тишины тем же тоном блока
              if (v === V.FALL && this.falling && this.pos[v] >= r.pcm.length - 0.012 * sr) { this.falling = false; this.decaying = true; this.decayF = DECAY.fallEnd; }
              if (v === tgt && r.track) { const k = Math.min(r.track.length - 1, (p / r.step) | 0); this.f = r.track[k]; }
            }
          }
          if (v === V.HORN) hornY = x * this.gain[v]; else y += x * this.gain[v];
        }
        // вместе: кряк чуть громче, тон под ним слышно (как на видео), без перегруза
        const hg = this.gain[V.HORN];
        y = tgt !== V.OFF ? y * (1 - 0.35 * hg) + hornY * 0.8 : hornY;
        if (this.wolfPos >= 0) {
          y += this.wolf[this.wolfPos] * this.wolfGain;
          if (++this.wolfPos >= this.wolf.length) this.wolfPos = -1;
        }
        const mt = s.power && !s.mute ? 1 : 0;
        this.gm += Math.max(-this.fade, Math.min(this.fade, mt - this.gm));
        y *= this.gm;
        if (y > 0.98) y = 0.98; else if (y < -0.98) y = -0.98;
        out[i] = y;
        const a = y < 0 ? -y : y; if (a > peak) peak = a;
      }
      if (!s.tone || TONE_V[s.tone] !== V.HILO) this.hiloT = 0;

      this.statPeak = Math.max(this.statPeak, peak);
      this.statN += n;
      if (this.statN >= sr / 25 && this.onStat) {
        const tgt = this.target();
        const sounding = tgt !== V.OFF && tgt !== V.SPIN && tgt !== V.FALL && tgt !== V.DECAY;
        this.onStat({ type: 'stat', f: sounding ? Math.round(this.f) : 0, horn: !!s.horn, wolf: this.wolfPos >= 0, lvl: this.statPeak, rec: true });
        this.statN = 0; this.statPeak = 0;
      }
    }
  }

  HazardSynth.TONE = T;
  root.HazardSynth = HazardSynth;

  if (typeof registerProcessor === 'function' && typeof AudioWorkletProcessor !== 'undefined') {
    class HazardProcessor extends AudioWorkletProcessor {
      constructor() {
        super();
        this.syn = new HazardSynth(sampleRate);
        this.syn.onStat = (m) => this.port.postMessage(m);
        this.port.onmessage = (e) => this.syn.message(e.data);
      }
      process(inputs, outputs) {
        const out = outputs[0];
        if (out && out[0]) {
          this.syn.render(out[0]);
          for (let c = 1; c < out.length; c++) out[c].set(out[0]);
        }
        return true;
      }
    }
    registerProcessor('hazard-synth', HazardProcessor);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
