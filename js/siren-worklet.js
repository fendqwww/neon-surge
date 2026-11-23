// HAZARD 7007 — генератор тонов СГУ (AudioWorklet).
// Выход 0 — сирена (прямоугольник с полиBLEP, как у выходного каскада усилителя),
// выход 1 — сырой «зуммер» для HORN (формантная окраска делается в графе).
//
// Профили — по паспорту Premier Hazard 7007:
//   WAIL    500–1800 Гц, 11 циклов/мин   (цикл 5.45 с)
//   YELP    500–1800 Гц, 178 циклов/мин  (цикл 0.337 с)
//   HI-LO   670 / 1100 Гц, 55 циклов/мин (цикл 1.09 с)
//   PULSAR  500–1800 Гц, 650 циклов/мин  (цикл 0.092 с)
//   MAN     ручной вой: разгон при удержании, выбег после отпускания
//   AIR HORN ревун: зуммер ~58 Гц через форманты рупора

const TONE = { OFF: 0, WAIL: 1, YELP: 2, HILO: 3, PHASER: 4 };

function tri(t, period) {
  const p = (t / period) % 1;
  return p < 0.5 ? p * 2 : 2 - p * 2;
}

function blep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}

class HazardSiren extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sr = sampleRate;
    this.tone = TONE.OFF;
    this.man = false;
    this.horn = false;
    this.square = 1;          // 1 — рупор/прямоугольник, 0 — чистый синус
    this.t = 0;               // время внутри текущего тона
    this.phase = 0;
    this.f = 700;             // сглаженная частота
    this.manF = 0;            // частота ручного воя
    this.amp = 0;
    this.manAmp = 0;
    this.hornAmp = 0;
    this.hornPhase = 0;
    this.hornT = 0;
    this.reportIn = 0;
    this.glide = 1 - Math.exp(-1 / (this.sr * 0.0016));
    this.ampK = 1 - Math.exp(-1 / (this.sr * 0.004));
    this.hornAtk = 1 - Math.exp(-1 / (this.sr * 0.012));
    this.hornRel = 1 - Math.exp(-1 / (this.sr * 0.05));
    this.port.onmessage = (e) => {
      const d = e.data;
      if ('tone' in d && d.tone !== this.tone) {
        const fromSilence = this.amp < 0.05;
        this.tone = d.tone;
        this.t = 0;
        if (fromSilence) this.f = this.target(0);
      }
      if ('man' in d) this.man = !!d.man;
      if ('horn' in d) {
        if (d.horn && !this.horn) this.hornT = 0;
        this.horn = !!d.horn;
      }
      if ('square' in d) this.square = d.square ? 1 : 0;
      if (d.reset) { this.t = 0; this.manF = 0; this.manAmp = 0; }
    };
  }

  target(t) {
    switch (this.tone) {
      case TONE.WAIL: return 500 + 1300 * tri(t, 60 / 11);
      case TONE.YELP: return 500 + 1300 * tri(t, 60 / 178);
      case TONE.HILO: return (t / (60 / 55)) % 1 < 0.5 ? 1100 : 670;
      case TONE.PHASER: return 500 + 1300 * tri(t, 60 / 650);
      default: return this.f;
    }
  }

  process(_inputs, outputs) {
    const siren = outputs[0][0];
    const hornOut = outputs[1][0];
    const n = siren.length, sr = this.sr, dtS = 1 / sr;
    for (let i = 0; i < n; i++) {
      // --- ручной вой (MAN): разгон к ~1750 Гц, выбег до нуля
      if (this.man) this.manF += ((1750 - this.manF) * 0.95 + 60) * dtS;
      else this.manF -= (this.manF * 0.55 + 45) * dtS;
      if (this.manF < 0) this.manF = 0;
      if (this.manF > 1800) this.manF = 1800;

      const auto = this.tone !== TONE.OFF;
      let want;
      if (auto) { want = this.target(this.t); this.t += dtS; }
      else want = this.manF;
      if (!auto) this.f = want; // ручной вой и так плавный
      else this.f += (want - this.f) * this.glide;

      const manLevel = Math.min(1, this.manF / 420);
      const ampTarget = this.horn ? 0 : (auto ? 1 : manLevel * manLevel);
      this.amp += (ampTarget - this.amp) * this.ampK;

      // --- осциллятор сирены
      const f = Math.max(this.f, 1);
      const dt = f / sr;
      this.phase += dt;
      if (this.phase >= 1) this.phase -= 1;
      let s;
      if (this.square) {
        let sq = this.phase < 0.5 ? 1 : -1;
        sq += blep(this.phase, dt);
        let p2 = this.phase + 0.5; if (p2 >= 1) p2 -= 1;
        sq -= blep(p2, dt);
        s = sq * 0.62 + Math.sin(this.phase * 6.283185307) * 0.25;
      } else {
        s = Math.sin(this.phase * 6.283185307) * 0.9;
      }
      siren[i] = s * this.amp;

      // --- HORN: узкий импульс ~58 Гц с «подсадкой» тона на атаке
      const hf = 58 + 7 * Math.exp(-this.hornT * 14);
      this.hornT += dtS;
      const hdt = hf / sr;
      this.hornPhase += hdt;
      if (this.hornPhase >= 1) this.hornPhase -= 1;
      let saw1 = 2 * this.hornPhase - 1 - blep(this.hornPhase, hdt);
      let p3 = this.hornPhase + 0.82; if (p3 >= 1) p3 -= 1;
      let saw2 = 2 * p3 - 1 - blep(p3, hdt);
      const pulse = (saw1 - saw2) * 0.5;
      const ha = this.horn ? 1 : 0;
      this.hornAmp += (ha - this.hornAmp) * (this.horn ? this.hornAtk : this.hornRel);
      hornOut[i] = pulse * this.hornAmp;
    }
    this.reportIn -= n;
    if (this.reportIn <= 0) {
      this.reportIn = 1536;
      const audible = Math.max(this.amp, this.hornAmp);
      this.port.postMessage({ f: this.hornAmp > this.amp ? 0 : this.f, level: audible });
    }
    return true;
  }
}

registerProcessor('hazard-siren', HazardSiren);
