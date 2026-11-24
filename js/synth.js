// HAZARD 7007 — звук пульта.
// Схема как у пульта-образца, который звучит правильно:
//  • тоны сирены — непрерывные, без петель и склеек (генерируются на лету, поэтому нигде нет «обрыва»);
//  • в каждый момент звучит один голос; смена голоса — перекрёстный переход 3 мс;
//  • приоритет: PTT → HORN → сирена; при смене режима все голоса начинают с начала;
//  • HORN — запись с видео 3 (с началом нажатия), MAN на PA — ровный тон блока с видео 1, «Волк» — видео 2.
// Один файл работает и в AudioWorklet, и в обычном окне (запасной вариант для старых iOS).
(function (root) {
  'use strict';

  // контуры тонов (как у образца; на видео блока — те же диапазоны)
  const TRI = {
    wail:   { lo: 1098, hi: 1799, period: 3.02 },   // WAIL: вверх-вниз за 3 с
    yelp:   { lo: 523,  hi: 1770, period: 0.334 },  // YELP: ~3 раза в секунду
    pulsar: { lo: 570,  hi: 1720, period: 0.0947 }, // PHASER: ~10.5 раза в секунду
  };
  const HILO = { a: 670, b: 1098, half: 0.415 };    // HI-LO: 670 / 1098 Гц
  // MAN на PA: прерывистый звук 4.5 → 12 раз в секунду, ускорение 5 /с², звук 80 % такта, края 1 мс
  const PA = { from: 4.5, to: 12, acc: 5, duty: 0.8, f0: 430, f1: 1150, rise: 0.35 };

  // голоса: 1 HI-LO, 2 YELP, 3 WAIL, 4 PHASER, 5 HORN, 6 PA
  const V = { OFF: 0, HILO: 1, YELP: 2, WAIL: 3, PULSAR: 4, HORN: 5, PA: 6 };
  const T = { OFF: 0, WAIL: 1, YELP: 2, HILO: 3, PHASER: 4 };
  const TONE_V = { 1: V.WAIL, 2: V.YELP, 3: V.HILO, 4: V.PULSAR };

  // тембр тона: обертоны как у образца (2-й −37 дБ, 3-й −20 дБ, 5-й −31 дБ)
  const TBL = 2048;
  const WAVE = (() => {
    const h = [1, 0.014, 0.094, 0, 0.028];
    const t = new Float32Array(TBL + 1); let peak = 0;
    for (let i = 0; i < TBL; i++) {
      const x = (i / TBL) * Math.PI * 2; let v = 0;
      for (let k = 0; k < h.length; k++) if (h[k]) v += h[k] * Math.sin(x * (k + 1));
      t[i] = v; peak = Math.max(peak, Math.abs(v));
    }
    for (let i = 0; i < TBL; i++) t[i] /= peak;
    t[TBL] = t[0];
    return t;
  })();
  const LEVEL = 0.975; // каждый голос — почти полная шкала, громкость задаёт ручка

  function read(pcm, pos) {
    const i = pos | 0, fr = pos - i;
    const a = pcm[i], b = i + 1 < pcm.length ? pcm[i + 1] : a;
    return a + (b - a) * fr;
  }

  class HazardSynth {
    constructor(sr) {
      this.sr = sr;
      this.s = { power: false, mode: 3, tone: 0, man: 'off', manHeld: false, horn: false, mute: false };
      this.rec = {};
      this.gain = new Float64Array(8);   // громкость каждого голоса (переход 3 мс)
      this.t = new Float64Array(8);      // время внутри контура каждого голоса
      this.ph = new Float64Array(8);     // фаза генератора каждого голоса
      this.hornPos = 0; this.paPos = 0; this.paT = 0; this.paGate = 0;
      this.wolf = null; this.wolfPos = -1; this.wolfGain = 1;
      this.gm = 1;
      this.lastMode = -1; this.lastPower = false; this.hornWas = false; this.paWas = false;
      this.fade = 1 / (0.003 * sr);
      this.edge = 1 / (0.001 * sr);
      this.f = 0; this.statN = 0; this.statPeak = 0; this.onStat = null;
    }

    message(m) {
      if (!m) return;
      if (m.type === 'state') Object.assign(this.s, m.s);
      else if (m.type === 'sample') {
        let peak = 0; for (let i = 0; i < m.pcm.length; i++) peak = Math.max(peak, Math.abs(m.pcm[i]));
        this.rec[m.name] = { pcm: m.pcm, ls: Math.round((m.loopStart || 0) * this.sr), hz: m.hz || 0, k: peak > 0 ? LEVEL / peak : 1 };
      } else if (m.type === 'wolfData') {
        let peak = 0; for (let i = 0; i < m.pcm.length; i++) peak = Math.max(peak, Math.abs(m.pcm[i]));
        this.wolf = m.pcm; this.wolfGain = peak > 0 ? LEVEL / peak : 1;
      } else if (m.type === 'wolf') { if (this.wolf) this.wolfPos = 0; }
      else if (m.type === 'wolfStop') this.wolfPos = -1;
      else if (m.type === 'reset') this.resetAll();
    }

    // фазы не сбрасываем (иначе щелчок у затухающего голоса); контур голоса начинается заново, когда он затих
    resetAll() { this.wolfPos = -1; }

    // какой голос звучит (как у образца)
    target() {
      const s = this.s;
      if (!s.power || s.mute) return V.OFF;
      if (s.horn) return V.HORN;
      if (s.tone) return TONE_V[s.tone];
      if (s.manHeld && s.man === 'manual') return V.WAIL;  // STANDBY / RADIO: пока держишь MAN — WAIL
      if (s.manHeld && s.man === 'pa') return V.PA;        // PA: пока держишь MAN — прерывистый тон
      return V.OFF;
    }

    // частота тона в момент t
    freq(v, t) {
      if (v === V.HILO) return (t % (2 * HILO.half)) < HILO.half ? HILO.a : HILO.b;
      const p = v === V.WAIL ? TRI.wail : v === V.YELP ? TRI.yelp : TRI.pulsar;
      const u = (t % p.period) / p.period;
      return p.lo + (p.hi - p.lo) * (u < 0.5 ? u * 2 : 2 - u * 2);
    }

    render(out) {
      const n = out.length, sr = this.sr, dt = 1 / sr, s = this.s;
      // смена режима или питания — все голоса с начала (как у образца)
      if (s.mode !== this.lastMode || s.power !== this.lastPower) { if (!s.power) this.resetAll(); this.lastMode = s.mode; this.lastPower = s.power; }
      const tgt = this.target();
      if (s.horn && !this.hornWas) this.hornPos = 0;   // каждое нажатие HORN — с начала записи
      this.hornWas = !!s.horn;
      const paOn = tgt === V.PA;
      if (paOn && !this.paWas) this.paT = 0;
      this.paWas = paOn;
      const R = this.rec, horn = R.horn, tone = R.tone;
      const ramp = (PA.to - PA.from) / PA.acc;
      let peak = 0;

      for (let i = 0; i < n; i++) {
        let y = 0;
        for (let v = 1; v <= 6; v++) {
          const g = this.gain[v], want = v === tgt ? 1 : 0;
          if (g !== want) this.gain[v] = want > g ? Math.min(1, g + this.fade) : Math.max(0, g - this.fade);
          if (this.gain[v] <= 0) { this.t[v] = 0; continue; }
          let x = 0;
          if (v <= 4) {
            const f = this.freq(v, this.t[v]);
            this.t[v] += dt;
            this.ph[v] += f * dt; this.ph[v] -= Math.floor(this.ph[v]);
            const p = this.ph[v] * TBL, j = p | 0, fr = p - j;
            x = (WAVE[j] + (WAVE[j + 1] - WAVE[j]) * fr) * LEVEL;
            if (v === tgt) this.f = f;
          } else if (v === V.HORN) {
            if (horn) {
              x = read(horn.pcm, this.hornPos) * horn.k;
              this.hornPos += 1; if (this.hornPos >= horn.pcm.length) this.hornPos = horn.ls + (this.hornPos - horn.pcm.length);
            }
          } else {
            // PA: разгон тона и такт «вау-вау»
            this.paT += dt;
            const u = Math.min(1, this.paT / PA.rise);
            const f = PA.f0 + (PA.f1 - PA.f0) * (1 - (1 - u) * (1 - u));
            const r = Math.min(this.paT, ramp);
            const cyc = PA.from * r + 0.5 * PA.acc * r * r + PA.to * Math.max(0, this.paT - ramp);
            const gt = cyc - Math.floor(cyc) < PA.duty ? 1 : 0;
            this.paGate += Math.max(-this.edge, Math.min(this.edge, gt - this.paGate));
            if (tone) {
              x = read(tone.pcm, this.paPos) * tone.k;
              this.paPos += f / tone.hz; while (this.paPos >= tone.pcm.length) this.paPos -= tone.pcm.length;
            } else {
              this.ph[6] += f * dt; this.ph[6] -= Math.floor(this.ph[6]);
              x = Math.sin(this.ph[6] * 2 * Math.PI) * LEVEL;
            }
            x *= this.paGate;
            this.f = f;
          }
          y += x * this.gain[v];
        }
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

      this.statPeak = Math.max(this.statPeak, peak);
      this.statN += n;
      if (this.statN >= sr / 25 && this.onStat) {
        const sounding = tgt !== V.OFF && tgt !== V.HORN;
        this.onStat({ type: 'stat', f: sounding ? Math.round(this.f) : 0, horn: tgt === V.HORN, wolf: this.wolfPos >= 0, lvl: this.statPeak, rec: true });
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
