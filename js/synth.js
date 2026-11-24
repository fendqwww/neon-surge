// HAZARD 7007 — звук блока.
// Играют сами записи с видео настоящего Hazard 7007 (sounds/*.wav — бесшовные петли).
// Здесь — «мозги» пульта: какой звук звучит, с какой высоты, плавные переходы, ручная сирена, HORN поверх.
// Если записи не загрузились (или в ⚙ выбран «Синтез») — те же тоны генерируются по замерам с видео.
// Один файл работает и в AudioWorklet (звуковой поток), и в обычном окне (запасной вариант для старых iOS).
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- замеры с видео
  // треугольный «вой»: lo ↔ hi, up / down — время подъёма и спада (с), smooth — скругление углов (с);
  // a / b — внутренние границы треугольника: после скругления крайние частоты ровно lo / hi
  const PAT = {
    wail:   { lo: 1120, hi: 1770, up: 2.40,  down: 2.20,  smooth: 0.07,   a: 1097.5, b: 1791.9 }, // видео 3
    yelp:   { lo: 520,  hi: 1775, up: 0.160, down: 0.170, smooth: 0.004,  a: 486.7,  b: 1808.9 }, // видео 4
    phaser: { lo: 580,  hi: 1720, up: 0.046, down: 0.049, smooth: 0.0025, a: 509.7,  b: 1791.5 }, // ~10.5 раза в секунду
    hilo:   { hi: 1100, lo: 670, half: 0.545, smooth: 0.002 },                                     // паспорт
  };
  // HORN (для синтеза): тон пробегает 600 → 1650 Гц 54 раза в секунду (видео 1–4, период 18.3 мс)
  const HORN = { lo: 600, hi: 1650, rate: 54.4, rise: 0.3 };
  // MAN на PA: разгон до ~1150 Гц (выше — писк), отпустил — спад по экспоненте (τ ≈ 0.8 с), ниже ~300 Гц глохнет (видео 4)
  const MAN = { start: 420, max: 1150, rise: 4000, tau: 0.8, cut: 300 };
  // MAN на PA — прерывистый «вау-вау»: 4.5 → 12 раз в секунду, ускорение 5 /с², звук 80 % такта
  const PA = { from: 4.5, to: 12, acc: 5, duty: 0.8 };

  const T = { OFF: 0, WAIL: 1, YELP: 2, HILO: 3, PHASER: 4 };
  const TONE_PAT = { 1: 'wail', 2: 'yelp', 3: 'hilo', 4: 'phaser' };
  const LOOPS = ['wail', 'yelp', 'phaser']; // HI-LO и MAN — из ровного тона блока по контуру

  // тембр синтеза: обертоны как на записи (верх мягкий, без писка)
  const TIMBRE = [1, 0.02, 0.035, 0, 0.01];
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
  const OUT_SYN = 0.9;

  // чтение записи с дробной позицией (линейная интерполяция) и петлёй [ls, len)
  function read(pcm, pos) {
    const i = pos | 0, fr = pos - i;
    const a = pcm[i], b = i + 1 < pcm.length ? pcm[i + 1] : a;
    return a + (b - a) * fr;
  }
  const eq = (g) => Math.sin(g * Math.PI / 2); // равная мощность при перекрёстном переходе

  class HazardSynth {
    constructor(sr) {
      this.sr = sr;
      this.s = { power: false, tone: 0, man: 'off', manHeld: false, horn: false, mute: false };
      this.source = 'rec';
      this.tbl = table(TIMBRE);
      this.hornTbl = table([1, 0.02, 0.05]);
      this.rec = {};           // name → { pcm, ls, track, stepS, hz }
      // общий генератор частоты (и для синтеза, и чтобы знать высоту записи)
      this.ph = 0; this.f = 0; this.tf = 0; this.f1 = 0; this.dir = 1;
      this.mode = 'idle'; this.pat = null; this.patName = '';
      this.hiloT = 0; this.mf = 0; this.amp = 0;
      this.paT = 0; this.paGate = 0; this.paWas = false;
      // голоса записей
      this.v = {};
      for (const n of LOOPS.concat(['tone'])) this.v[n] = { pos: 0, g: 0 };
      this.want = null; this.fPrev = 0;
      // HORN
      this.hg = 0; this.hph = 0; this.hc = 0; this.hornWas = false; this.hornPos = 0;
      // «Волк»
      this.wolf = null; this.wolfPos = -1; this.wolfGain = 1;
      this.gm = 1;
      const k = (sec) => 1 - Math.exp(-1 / (sec * sr));
      this.kAmp = k(0.003); this.kAmpOff = k(0.006);
      this.kHornOn = k(0.002); this.kHornOff = k(0.015);
      this.kMute = k(0.004); this.kMan = k(0.004);
      this.kX = 1 / (0.035 * sr); // перекрёстный переход между записями — 35 мс
      this.lnHorn = Math.log(HORN.hi / HORN.lo);
      this.statN = 0; this.statPeak = 0; this.onStat = null;
    }

    get useRec() {
      const r = this.rec;
      return this.source === 'rec' && !!(r.wail && r.yelp && r.phaser && r.tone);
    }

    message(m) {
      if (!m) return;
      if (m.type === 'state') Object.assign(this.s, m.s);
      else if (m.type === 'source') this.source = m.id === 'synth' ? 'synth' : 'rec';
      else if (m.type === 'sample') {
        this.rec[m.name] = {
          pcm: m.pcm, ls: Math.round((m.loopStart || 0) * this.sr),
          track: m.track || null, stepS: (m.step || 0.02) * this.sr, hz: m.hz || 0,
        };
      } else if (m.type === 'wolfData') {
        const pcm = m.pcm; let peak = 0;
        for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
        this.wolf = pcm; this.wolfGain = peak > 0 ? 0.94 / peak : 1;
      } else if (m.type === 'wolf') { if (this.wolf) this.wolfPos = 0; }
      else if (m.type === 'wolfStop') this.wolfPos = -1;
      else if (m.type === 'reset') this.reset();
    }

    reset() { this.mode = 'idle'; this.mf = 0; this.wolfPos = -1; }

    // частота записи в текущей точке (по замеру, шаг 20 мс)
    trackF(name, pos) {
      const r = this.rec[name], t = r.track;
      if (!t) return this.f;
      const x = pos / r.stepS, i = Math.min(t.length - 1, x | 0), j = (i + 1) % t.length;
      return t[i] + (t[j] - t[i]) * (x - i);
    }

    // с какого места записи войти, чтобы высота совпала с текущей и шла в ту же сторону
    findPos(name, f, dir) {
      const r = this.rec[name], t = r.track;
      if (!t) return 0;
      let best = 0, cost = 1e9;
      for (let i = 0; i < t.length; i++) {
        const d = t[(i + 1) % t.length] - t[i];
        const c = Math.abs(t[i] - f) + ((d >= 0 ? 1 : -1) !== dir ? 250 : 0);
        if (c < cost) { cost = c; best = i; }
      }
      return best * r.stepS;
    }

    enterPat(name, fromSilence) {
      const p = PAT[name];
      this.pat = p; this.patName = name;
      if (name === 'hilo') {
        this.hiloT = 0; this.tf = p.hi;
        if (fromSilence) this.f = this.f1 = p.hi;
      } else if (fromSilence) {
        this.tf = this.f = this.f1 = p.lo; this.dir = 1;
      } else { this.tf = this.f; this.f1 = this.f; }
      this.mode = 'pat';
    }

    // логика пульта — раз в блок (128 сэмплов ≈ 3 мс). 0 — тишина, 1 — тон, 2 — разгон MAN, 3 — спад
    control() {
      const s = this.s;
      const silent = this.amp < 0.02;
      if (!s.power) { if (this.mode !== 'idle') this.reset(); return 0; }
      // HI-LO / YELP / WAIL воют сами; на STANDBY и RADIO, пока держишь MAN, — WAIL
      const name = s.tone ? TONE_PAT[s.tone] : s.man === 'manual' && s.manHeld ? 'wail' : null;
      if (name) {
        if (this.mode !== 'pat' || this.patName !== name) this.enterPat(name, silent || this.mode === 'idle');
        return 1;
      }
      // отпустил / перевёл на STANDBY — тон плавно спадает с той высоты, где был
      if (this.mode === 'pat') { this.mf = silent ? 0 : this.f; }
      this.mode = 'manual';
      // PA: держишь MAN — разгон прерывистым «вау-вау»
      if (s.man === 'pa' && s.manHeld) return 2;
      return 3;
    }

    render(out) {
      const n = out.length, sr = this.sr, s = this.s, dt = 1 / sr;
      const how = this.control();
      const rec = this.useRec;
      const muteT = s.mute || !s.power ? 0 : 1;
      const hornT = s.power && s.horn && !s.mute ? 1 : 0;
      if (hornT && !this.hornWas) { this.hph = 0; this.hornPos = 0; }
      this.hornWas = !!hornT;
      const decay = Math.exp(-dt / MAN.tau);
      const paOn = how === 2 && s.man === 'pa';
      if (paOn && !this.paWas) this.paT = 0;
      this.paWas = paOn;
      const paEdge = 1 / (0.001 * sr);
      const paRamp = (PA.to - PA.from) / PA.acc;
      const ks = how === 1 && this.pat ? 1 - Math.exp(-dt / this.pat.smooth) : 0;

      // какая запись нужна сейчас
      const isLoop = LOOPS.indexOf(this.patName) >= 0;
      const loopName = rec && how === 1 && isLoop ? this.patName : null;
      const toneOn = rec && (how === 2 || how === 3 || (how === 1 && !isLoop));
      if (loopName !== this.want) {
        if (loopName) {
          const dirS = this.f >= this.fPrev ? 1 : -1;
          this.v[loopName].pos = this.amp < 0.02 || this.v[loopName].g > 0.5 ? (this.amp < 0.02 ? 0 : this.v[loopName].pos)
            : this.findPos(loopName, this.f, dirS);
        }
        this.want = loopName;
      }
      this.fPrev = this.f;

      const tbl = this.tbl, htbl = this.hornTbl, R = this.rec, V = this.v;
      const tone = R.tone, toneV = V.tone, hornR = R.horn;
      let peak = 0;

      for (let i = 0; i < n; i++) {
        // ---- высота и громкость сирены
        let ampT = 0;
        if (how === 1) {
          if (loopName) {
            this.f = this.trackF(loopName, V[loopName].pos);
          } else {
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
          }
          ampT = 1;
        } else if (how === 2) {
          if (this.mf < MAN.start) this.mf = MAN.start;
          const room = (MAN.max - this.mf) / 80;
          this.mf = Math.min(MAN.max, this.mf + MAN.rise * dt * Math.max(0, Math.min(1, room)));
          this.f += (this.mf - this.f) * this.kMan;
          ampT = 1;
        } else if (how === 3 && this.mf > 0) {
          this.mf *= decay;
          this.f += (this.mf - this.f) * this.kMan;
          ampT = Math.max(0, Math.min(1, (this.mf - MAN.cut) / 180));
          if (this.mf < MAN.cut * 0.9) this.mf = 0;
        }
        this.amp += (ampT - this.amp) * (ampT > this.amp ? this.kAmp : this.kAmpOff);
        // такт «вау-вау» на PA (по сэмплам, как на образце: края 1 мс, без щелчков)
        let gateT = 1;
        if (paOn) {
          this.paT += dt;
          const r = Math.min(this.paT, paRamp);
          const cyc = PA.from * r + 0.5 * PA.acc * r * r + PA.to * Math.max(0, this.paT - paRamp);
          gateT = cyc - Math.floor(cyc) < PA.duty ? 1 : 0;
        }
        this.paGate += Math.max(-paEdge, Math.min(paEdge, gateT - this.paGate));

        let y = 0;
        if (rec) {
          // записи: перекрёстный переход между WAIL / YELP / PHASER и ровным тоном (MAN, HI-LO)
          for (let k = 0; k < LOOPS.length; k++) {
            const name = LOOPS[k], v = V[name], r = R[name];
            const t = name === loopName ? 1 : 0;
            if (v.g !== t) v.g = t > v.g ? Math.min(t, v.g + this.kX) : Math.max(t, v.g - this.kX);
            if (v.g > 0) {
              y += read(r.pcm, v.pos) * eq(v.g);
              v.pos += 1; if (v.pos >= r.pcm.length) v.pos = r.ls + (v.pos - r.pcm.length);
            }
          }
          const tt = toneOn ? 1 : 0;
          if (toneV.g !== tt) toneV.g = tt > toneV.g ? Math.min(tt, toneV.g + this.kX) : Math.max(tt, toneV.g - this.kX);
          if (toneV.g > 0) {
            y += read(tone.pcm, toneV.pos) * eq(toneV.g);
            toneV.pos += this.f / tone.hz;
            while (toneV.pos >= tone.pcm.length) toneV.pos -= tone.pcm.length;
          }
          y *= this.amp * this.paGate;
        } else if (this.amp > 1e-5) {
          this.ph += this.f * dt; this.ph -= Math.floor(this.ph);
          const x = this.ph * TBL, j = x | 0, fr = x - j;
          y = (tbl[j] + (tbl[j + 1] - tbl[j]) * fr) * this.amp * this.paGate * OUT_SYN;
        }

        // ---- HORN: пока держишь, тон уходит под него, но продолжает идти
        this.hg += (hornT - this.hg) * (hornT > this.hg ? this.kHornOn : this.kHornOff);
        if (this.hg > 1e-5) {
          let h;
          if (rec && hornR) {
            h = read(hornR.pcm, this.hornPos);
            this.hornPos += 1; if (this.hornPos >= hornR.pcm.length) this.hornPos = hornR.ls + (this.hornPos - hornR.pcm.length);
          } else {
            this.hph += HORN.rate * dt; if (this.hph >= 1) this.hph -= 1;
            const u = this.hph < HORN.rise ? this.hph / HORN.rise : 1 - (this.hph - HORN.rise) / (1 - HORN.rise);
            this.hc += HORN.lo * Math.exp(u * this.lnHorn) * dt; this.hc -= Math.floor(this.hc);
            const x = this.hc * TBL, j = x | 0, fr = x - j;
            h = (htbl[j] + (htbl[j + 1] - htbl[j]) * fr) * OUT_SYN;
          }
          y = y * (1 - this.hg) + h * this.hg;
        }

        // ---- «Волк»
        if (this.wolfPos >= 0) {
          y += this.wolf[this.wolfPos] * this.wolfGain;
          if (++this.wolfPos >= this.wolf.length) this.wolfPos = -1;
        }

        this.gm += (muteT - this.gm) * this.kMute;
        y *= this.gm;
        if (y > 0.98) y = 0.98; else if (y < -0.98) y = -0.98;
        out[i] = y;
        const a = y < 0 ? -y : y; if (a > peak) peak = a;
      }

      this.statPeak = Math.max(this.statPeak, peak);
      this.statN += n;
      if (this.statN >= sr / 25 && this.onStat) {
        const sounding = this.amp * this.gm > 0.05 && s.power;
        this.onStat({
          type: 'stat', f: this.hg > 0.5 ? 0 : sounding ? Math.round(this.f) : 0,
          horn: this.hg > 0.5, wolf: this.wolfPos >= 0, lvl: this.statPeak, rec,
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
