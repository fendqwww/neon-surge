// HAZARD 7007 — генератор тонов блока.
// Один файл работает и в AudioWorklet (звуковой поток), и в обычном окне (запасной вариант).
// Все частоты и скорости сняты с четырёх видео настоящего Hazard 7007 (см. README → «Звуки»).
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- параметры с видео
  // треугольный «вой»: lo ↔ hi (что слышно), up / down — время подъёма и спада (с), smooth — скругление углов (с).
  // a / b — внутренние границы треугольника: после скругления крайние частоты ровно lo / hi.
  const PAT = {
    wail:   { lo: 1120, hi: 1770, up: 2.40,  down: 2.20,  smooth: 0.07,   a: 1097.5, b: 1791.9 }, // видео 3: 1118 → 1767 → 1126 Гц
    yelp:   { lo: 520,  hi: 1775, up: 0.160, down: 0.170, smooth: 0.004,  a: 486.7,  b: 1808.9 }, // видео 4: 520 ↔ 1775 Гц, ~3 в секунду
    phaser: { lo: 720,  hi: 1745, up: 0.022, down: 0.028, smooth: 0.0012, a: 664.5,  b: 1804.5 }, // видео 4: 720 ↔ 1745 Гц, 20 в секунду
    hilo:   { hi: 1100, lo: 670, half: 0.545, smooth: 0.002 },              // паспорт: 1100 / 670 Гц, 55 в минуту
  };
  // HORN — быстрый «рык»: тон пробегает 600 → 1650 Гц 54 раза в секунду (видео 1–4, период 18.3 мс)
  const HORN = { lo: 600, hi: 1650, rate: 54.4, rise: 0.3 };
  // MAN: разгон ~4800 Гц/с до ~1480 Гц, отпустил — спад по экспоненте (τ ≈ 0.8 с), ниже ~300 Гц глохнет (видео 4)
  const MAN = { start: 420, max: 1480, rise: 4800, tau: 0.8, cut: 300, spin: 1430, burst: 1000 };

  // тоны (совпадают с TONE в engine.js)
  const T = { OFF: 0, WAIL: 1, YELP: 2, HILO: 3, PHASER: 4 };
  const TONE_PAT = { 1: 'wail', 2: 'yelp', 3: 'hilo', 4: 'phaser' };

  // тембр: амплитуды гармоник 1..7 (синусная фаза — нечётные гармоники «сплющивают» пик, громче при том же потолке)
  const TIMBRE = {
    clean: [1, 0.03, 0.12, 0, 0.04, 0, 0.012],
    hard:  [1, 0.06, 0.30, 0.02, 0.14, 0.01, 0.065],
  };
  const TBL = 2048;
  function table(h) {
    const t = new Float32Array(TBL + 1);
    let peak = 0;
    for (let i = 0; i < TBL; i++) {
      const x = (i / TBL) * Math.PI * 2;
      let v = 0;
      for (let k = 0; k < h.length; k++) if (h[k]) v += h[k] * Math.sin(x * (k + 1));
      t[i] = v; peak = Math.max(peak, Math.abs(v));
    }
    for (let i = 0; i < TBL; i++) t[i] /= peak;
    t[TBL] = t[0];
    return t;
  }

  const OUT = 0.95; // потолок выхода: тоны идут почти на полную шкалу, без перегруза

  class HazardSynth {
    constructor(sr) {
      this.sr = sr;
      this.s = { power: false, tone: 0, man: 'off', manHeld: false, horn: false, mute: false };
      this.tbl = table(TIMBRE.clean);
      this.hornTbl = table([1, 0.02, 0.05]);
      // сирена
      this.ph = 0;          // фаза генератора
      this.f = 0;           // текущая частота (после скругления)
      this.tf = 0;          // «сырая» частота треугольника
      this.f1 = 0;          // первая ступень скругления
      this.dir = 1;
      this.mode = 'idle';   // idle | pat | manual
      this.pat = null;
      this.patName = '';
      this.hiloT = 0;
      this.mf = 0;          // частота ручной сирены
      this.trill = false;   // PA: трель после разгона
      this.amp = 0;
      // HORN
      this.hg = 0; this.hph = 0; this.hc = 0; this.hornWas = false; this.hf = 0;
      // «Волк» (запись)
      this.wolf = null; this.wolfPos = -1; this.wolfGain = 1; this.wg = 0;
      // общий мьют (PTT)
      this.gm = 1;
      // коэффициенты сглаживания
      const k = (sec) => 1 - Math.exp(-1 / (sec * sr));
      this.kAmp = k(0.003);
      this.kAmpOff = k(0.006);
      this.kHornOn = k(0.002);
      this.kHornOff = k(0.012);
      this.kMute = k(0.004);
      this.kMan = k(0.004);
      this.lnHorn = Math.log(HORN.hi / HORN.lo);
      // статистика для индикатора
      this.statN = 0; this.statPeak = 0; this.onStat = null;
    }

    message(m) {
      if (!m) return;
      if (m.type === 'state') Object.assign(this.s, m.s);
      else if (m.type === 'timbre') this.tbl = table(TIMBRE[m.id] || TIMBRE.clean);
      else if (m.type === 'wolfData') {
        const pcm = m.pcm; let peak = 0;
        for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
        this.wolf = pcm; this.wolfGain = peak > 0 ? OUT / peak : 1;
      } else if (m.type === 'wolf') { if (this.wolf) { this.wolfPos = 0; this.wg = 1; } }
      else if (m.type === 'wolfStop') this.wolfPos = -1;
      else if (m.type === 'reset') this.reset();
    }

    reset() {
      this.mode = 'idle'; this.mf = 0; this.trill = false; this.wolfPos = -1;
    }

    // войти в треугольный / HI-LO тон, продолжая с текущей высоты (как настоящий генератор)
    enterPat(name, fromSilence) {
      const p = PAT[name];
      this.pat = p; this.patName = name;
      if (name === 'hilo') {
        this.hiloT = 0; this.tf = p.hi;
        if (fromSilence) { this.f = this.f1 = p.hi; }
      } else if (fromSilence) {
        this.tf = this.f = this.f1 = p.lo; this.dir = 1;
      } else {
        this.tf = this.f; this.f1 = this.f;
      }
      this.mode = 'pat';
    }

    // управление — раз в блок (128 сэмплов ≈ 3 мс)
    control() {
      const s = this.s;
      const silent = this.amp < 0.02;
      if (!s.power) {
        if (this.mode !== 'idle') this.reset();
        this.trill = false;
        return 0;
      }
      if (s.tone) {
        const name = TONE_PAT[s.tone];
        if (this.mode !== 'pat' || this.patName !== name) this.enterPat(name, silent || this.mode === 'idle');
        this.trill = false;
        return 1;
      }
      if (s.man === 'pa') {
        if (s.manHeld) {
          if (!this.trill) {
            if (this.mode !== 'manual') { this.mf = this.mode === 'pat' ? this.f : (silent ? 0 : this.f); this.mode = 'manual'; }
            // во время спада нажатие сразу даёт всплеск трели (видео 4, 13–14.6 с)
            if (this.mf >= MAN.spin || (this.mf >= MAN.burst && this.wasFalling)) {
              this.trill = true; this.enterPat('phaser', false); this.tf = this.f; this.dir = 1;
              return 1;
            }
            this.wasFalling = false;
            return 2; // разгон
          }
          if (this.mode !== 'pat') this.enterPat('phaser', false);
          return 1;
        }
        if (this.trill || this.mode === 'pat') { this.mf = this.trill ? Math.max(this.f, MAN.spin) : this.f; this.trill = false; this.mode = 'manual'; }
        this.wasFalling = true;
        return 3; // спад
      }
      // STANDBY / RADIO / PA без MAN: идущий тон плавно спадает
      if (this.mode === 'pat') { this.mf = silent ? 0 : this.f; this.mode = 'manual'; }
      if (this.mode === 'idle') this.mode = 'manual';
      this.trill = false;
      if (s.man === 'manual' && s.manHeld) return 2;
      return 3;
    }

    render(out) {
      const n = out.length, sr = this.sr, s = this.s;
      const how = this.control(); // 0 тишина, 1 тон, 2 разгон MAN, 3 спад
      const dt = 1 / sr;
      const tbl = this.tbl, htbl = this.hornTbl;
      const muteT = s.mute || !s.power ? 0 : 1;
      const hornT = s.power && s.horn && !s.mute ? 1 : 0;
      if (hornT && !this.hornWas) { this.hph = 0; }
      this.hornWas = !!hornT;
      const decay = Math.exp(-dt / MAN.tau);
      const ks = how === 1 ? 1 - Math.exp(-dt / this.pat.smooth) : 0;
      let peak = 0;

      for (let i = 0; i < n; i++) {
        // ---- частота и громкость сирены
        let ampT = 0;
        if (how === 1) {
          const p = this.pat;
          if (this.patName === 'hilo') {
            this.hiloT += dt;
            if (this.hiloT >= p.half) { this.hiloT -= p.half; this.tf = this.tf === p.hi ? p.lo : p.hi; }
          } else if (this.dir > 0) {
            this.tf += (p.b - p.a) / p.up * dt;
            if (this.tf >= p.b) { this.tf = p.b; this.dir = -1; }
          } else {
            this.tf -= (p.b - p.a) / p.down * dt;
            if (this.tf <= p.a) { this.tf = p.a; this.dir = 1; }
          }
          this.f1 += (this.tf - this.f1) * ks;
          this.f += (this.f1 - this.f) * ks;
          ampT = 1;
        } else if (how === 2) {
          if (this.mf < MAN.start) this.mf = MAN.start;
          const room = (MAN.max - this.mf) / 80; // мягко упирается в потолок
          this.mf = Math.min(MAN.max, this.mf + MAN.rise * dt * Math.max(0, Math.min(1, room)));
          this.f += (this.mf - this.f) * this.kMan;
          ampT = Math.min(1, (this.mf - MAN.cut) / 120 + 0.5);
        } else if (how === 3) {
          if (this.mf > 0) {
            this.mf *= decay;
            this.f += (this.mf - this.f) * this.kMan;
            ampT = Math.max(0, Math.min(1, (this.mf - MAN.cut) / 180));
            if (this.mf < MAN.cut * 0.9) this.mf = 0;
          }
        }
        this.amp += (ampT - this.amp) * (ampT > this.amp ? this.kAmp : this.kAmpOff);

        let y = 0;
        if (this.amp > 1e-5) {
          this.ph += this.f * dt; this.ph -= Math.floor(this.ph);
          const x = this.ph * TBL, j = x | 0, fr = x - j;
          y = (tbl[j] + (tbl[j + 1] - tbl[j]) * fr) * this.amp;
        }

        // ---- HORN поверх: пока ревёт, тон уходит под него (как на блоке), но продолжает идти
        this.hg += (hornT - this.hg) * (hornT > this.hg ? this.kHornOn : this.kHornOff);
        if (this.hg > 1e-5) {
          this.hph += HORN.rate * dt; if (this.hph >= 1) this.hph -= 1;
          const u = this.hph < HORN.rise ? this.hph / HORN.rise : 1 - (this.hph - HORN.rise) / (1 - HORN.rise);
          const hf = HORN.lo * Math.exp(u * this.lnHorn);
          this.hc += hf * dt; this.hc -= Math.floor(this.hc);
          const x = this.hc * TBL, j = x | 0, fr = x - j;
          y = y * (1 - this.hg) + (htbl[j] + (htbl[j + 1] - htbl[j]) * fr) * this.hg;
          this.hf = hf;
        }

        // ---- «Волк»
        if (this.wolfPos >= 0) {
          y += this.wolf[this.wolfPos] * this.wolfGain;
          if (++this.wolfPos >= this.wolf.length) this.wolfPos = -1;
        }

        this.gm += (muteT - this.gm) * this.kMute;
        y *= this.gm * OUT;
        if (y > 0.98) y = 0.98; else if (y < -0.98) y = -0.98;
        out[i] = y;
        const a = y < 0 ? -y : y; if (a > peak) peak = a;
      }

      // индикатор: ~25 раз в секунду
      this.statPeak = Math.max(this.statPeak, peak);
      this.statN += n;
      if (this.statN >= sr / 25 && this.onStat) {
        const sounding = this.amp * this.gm > 0.05 && s.power;
        this.onStat({
          type: 'stat',
          f: this.hg > 0.5 ? 0 : sounding ? Math.round(this.f) : 0,
          horn: this.hg > 0.5,
          wolf: this.wolfPos >= 0,
          lvl: this.statPeak,
        });
        this.statN = 0; this.statPeak = 0;
      }
    }
  }

  HazardSynth.TONE = T;
  HazardSynth.PAT = PAT;
  HazardSynth.HORN = HORN;
  HazardSynth.MAN = MAN;
  root.HazardSynth = HazardSynth;

  // ---------------------------------------------------------------- звуковой поток (AudioWorklet)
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
