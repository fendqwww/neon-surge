// HAZARD 7007 — звук пульта. Звучат записи с видео настоящего блока (sounds/*.wav).
//  • HI-LO / YELP / WAIL / PHASER — тон режима (включает app.js по кнопке MAN), поверх может идти HORN;
//  • MAN — ручная сирена, как на видео «Hazard 070»: нажал — тон прыгает вверх, держишь — разгон до ~1500 Гц
//    и трель (20 раз в секунду, запись с видео), отпустил — длинный спад (τ ≈ 1 с) до ~400 Гц и тишина;
//    короткие нажатия подряд — «ву-ву-ву» лесенкой;
//  • выключили тон — тоже плавный спад с той высоты, где он был;
//  • HORN — слой поверх: сирена под ним идёт дальше; PTT глушит всё.
// Один файл работает и в AudioWorklet, и в обычном окне (запасной вариант для старых iOS).
(function (root) {
  'use strict';

  const T = { OFF: 0, WAIL: 1, YELP: 2, HILO: 3, PHASER: 4 };
  const V = { OFF: 0, WAIL: 1, YELP: 2, PHASER: 3, HILO: 4, HORN: 5, MAN: 6, TRILL: 7 };
  const TONE_V = { 1: V.WAIL, 2: V.YELP, 3: V.HILO, 4: V.PHASER };
  const NAME = { 1: 'wail', 2: 'yelp', 3: 'phaser', 5: 'horn', 7: 'trill' };
  const HILO = { a: 1100, b: 670, half: 0.5 };
  // ручная сирена (замеры с видео): разгон ~6000 Гц/с, потолок 1500 Гц → трель; спад τ = 1.0 с, внизу ещё гудит ~400 Гц и глохнет к ~330
  const MAN = { start: 450, rise: 5200, top: 1500, tau: 1.0, cut: 330, fromTrill: 1300 };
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
      this.gain = new Float64Array(8);
      this.pos = new Float64Array(8);
      this.hiloT = 0;
      this.mf = 0;           // высота ручной сирены (0 — молчит)
      this.trill = false;
      this.toneWas = 0; this.hornWas = false;
      this.wolf = null; this.wolfPos = -1; this.wolfGain = 1;
      this.gm = 0;
      this.fade = 1 / (0.010 * sr);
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
      else if (m.type === 'reset') { this.mf = 0; this.trill = false; this.wolfPos = -1; }
    }

    target() {
      const s = this.s;
      if (!s.power || s.mute) return V.OFF;
      if (s.hold && this.trill) return V.TRILL;
      if (s.hold || (!s.tone && this.mf > 0)) return V.MAN;
      if (s.tone) return TONE_V[s.tone];
      return V.OFF;
    }

    render(out) {
      const n = out.length, sr = this.sr, dt = 1 / sr, s = this.s, R = this.rec;
      // выключили тон — спад с той высоты, где он был
      if (this.toneWas && !s.tone && !s.hold && s.power && this.f > MAN.cut) { this.mf = this.f; this.trill = false; }
      if (s.tone && !s.hold) this.mf = 0;
      this.toneWas = s.tone;
      if (s.horn && !this.hornWas) this.pos[V.HORN] = 0;
      this.hornWas = !!s.horn;
      if (!s.power) { this.mf = 0; this.trill = false; }
      const dk = Math.exp(-dt / MAN.tau);
      const tone = R.tone;
      let peak = 0;

      for (let i = 0; i < n; i++) {
        // ручная сирена
        if (s.hold && s.power) {
          if (!this.trill) {
            if (this.mf < MAN.start) this.mf = MAN.start;
            this.mf += MAN.rise * dt;
            if (this.mf >= MAN.top) { this.mf = MAN.top; if (R.trill) { this.trill = true; this.pos[V.TRILL] = 0; } }
          }
        } else {
          if (this.trill) { this.trill = false; this.mf = MAN.fromTrill; }
          if (this.mf > 0) { this.mf *= dk; if (this.mf < MAN.cut * 0.95) this.mf = 0; }
        }

        const tgt = this.target();
        let y = 0, hornY = 0;
        for (let v = 1; v <= 7; v++) {
          const g = this.gain[v];
          const want = v === V.HORN ? (s.horn && s.power && !s.mute ? 1 : 0) : v === tgt ? 1 : 0;
          if (g !== want) this.gain[v] = want > g ? Math.min(1, g + this.fade) : Math.max(0, g - this.fade);
          if (this.gain[v] <= 0) { if (v !== V.HORN && v !== V.MAN) this.pos[v] = 0; continue; }
          let x = 0;
          if (v === V.MAN || v === V.HILO) {
            if (tone) {
              let f, amp = 1;
              if (v === V.MAN) { f = Math.max(this.mf, MAN.cut); amp = Math.max(0, Math.min(1, (this.mf - MAN.cut) / 90)); }
              else { this.hiloT += dt; f = (this.hiloT % (2 * HILO.half)) < HILO.half ? HILO.a : HILO.b; }
              x = read(tone.pcm, this.pos[v]) * tone.k * amp;
              this.pos[v] += f / tone.hz; while (this.pos[v] >= tone.pcm.length) this.pos[v] -= tone.pcm.length;
              if (v === tgt) this.f = f;
            }
          } else {
            const r = R[NAME[v]];
            if (r) {
              const p = this.pos[v];
              x = read(r.pcm, Math.min(p, r.pcm.length - 1)) * r.k;
              this.pos[v] = p + 1;
              if (this.pos[v] >= r.pcm.length) this.pos[v] = r.ls + (this.pos[v] - r.pcm.length);
              if (v === tgt && r.track) { const k = Math.min(r.track.length - 1, (p / r.step) | 0); this.f = r.track[k]; }
            }
          }
          if (v === V.HORN) hornY = x * this.gain[v]; else y += x * this.gain[v];
        }
        // HORN поверх: тон под ним слышно (как на видео), без перегруза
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
        this.onStat({ type: 'stat', f: tgt !== V.OFF && tgt !== V.TRILL ? Math.round(this.f) : 0, horn: !!s.horn, wolf: this.wolfPos >= 0, lvl: this.statPeak, rec: true });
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
