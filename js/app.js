import { Engine, TONE } from './engine.js?v=25';

// Положения переключателя — как на пульте Hazard 7007
const MODES = ['HI-LO', 'YELP', 'WAIL', 'STANDBY', 'PA', 'RADIO'];
// точки-метки положений, как напечатано на пульте
const MODE_C = { x: 452, y: 118 };
// метки положений по дуге вокруг ручки, как на блоке: HILO/YELP/WAIL/STANDBY слева, PA и RADIO снизу симметрично
const MODE_ANG = [-42, -68, -94, -120, -152, -208];
const MODE_DOTS = MODE_ANG.map((a) => [MODE_C.x + Math.sin(a * Math.PI / 180) * 90, MODE_C.y - Math.cos(a * Math.PI / 180) * 90]);
const SIREN_MODES = new Set([0, 1, 2]);
const VOL_C = { x: 136, y: 118 };
const VOL_OFF = -150, VOL_MIN = -120, VOL_MAX = 150;

const $ = (id) => document.getElementById(id);
const SVGNS = 'http://www.w3.org/2000/svg';
const dash = $('dash');
const panel = $('panel');
const engine = new Engine();
if (location.search.includes('debug')) window.__eng = engine;

const store = {
  get(k, d) { try { const v = localStorage.getItem('hz7007.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('hz7007.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
};

const state = {
  power: false,
  mode: store.get('mode', 3),
  alt: false,
  holds: { man: new Set(), horn: new Set(), ptt: new Set() },
  volume: store.get('volume2', 0.5),
  manStyle: store.get('manStyle', 'siren'),   // MAN на STANDBY / RADIO: WAIL или «Волк»
  source: store.get('source', 'rec'),          // звук: записи блока или синтез
  micDb: store.get('micDb', 18),
  wake: store.get('wake', true),
  haptic: store.get('haptic', true),
  beep: store.get('beep', true),
  running: false,     // тон сирены включён кнопкой MAN
  holdSound: false,   // MAN держат — разгон и трель
  radioName: null,
  hz: 0,
  level: 0,
};
if (!(state.mode >= 0 && state.mode < MODES.length)) state.mode = 3;
if (!(state.volume > 0.02)) state.volume = 0.5;
if (!['siren', 'wolf'].includes(state.manStyle)) state.manStyle = 'siren';
if (!['rec', 'synth'].includes(state.source)) state.source = 'rec';
engine.opts.volume = state.volume;
engine.opts.source = state.source;
engine.opts.micDb = state.micDb;

const held = (k) => state.holds[k].size > 0;
let statusTimer = 0, flashText = '', flashWarn = false; // сообщение во второй строке дисплея

// Звук на iPhone можно запустить только из жеста. На экране «Домой» iOS засчитывает
// жестом только touchend / click, поэтому будим звук на каждом из них.
for (const ev of ['touchend', 'click', 'keydown', 'pointerup']) {
  window.addEventListener(ev, () => { engine.unlock(); }, { capture: true, passive: true });
}

// экран включения: одна большая кнопка — звук и питание
const boot = $('boot');
function showBoot(text) {
  if (text) $('bootText').textContent = text;
  releaseAll();
  boot.hidden = false;
}
$('bootBtn').addEventListener('click', async () => {
  engine.unlock();
  $('bootText').textContent = 'Загружаю звуки…';
  try { await engine.start(); } catch (err) {
    $('bootText').textContent = 'Не получилось: ' + err.message + '. Нажми ещё раз.';
    return;
  }
  boot.hidden = true;
  if (!state.power) setPower(true);
  else sync();
});
// iOS глушит звук после сворачивания / звонка — просим один тап, чтобы вернуть
engine.onState = (st) => {
  if (st !== 'running' && !document.hidden && boot.hidden) {
    setTimeout(() => {
      if (!engine.running && !document.hidden && boot.hidden) showBoot('Звук приостановлен системой. Нажми, чтобы вернуть.');
    }, 400);
  }
};

// ---------------------------------------------------------------- тон
// Как у блока на видео: ручкой выбрал режим — тишина. HILO / YELP / WAIL:
//   нажал MAN — пошёл тон режима; ещё нажатие — второй тон (HI-LO → WAIL, YELP → PHASER, WAIL → YELP);
//   ещё нажатие — тишина. Держишь MAN — разгон и трель, отпустил — спад (или снова идущий тон).
// STANDBY / PA / RADIO: держишь MAN — разгон и трель, отпустил — спад.
const HOLD_MS = 300; // дольше — это «держишь», короче — «нажал»
function currentTone() {
  if (!state.power || !state.running || !SIREN_MODES.has(state.mode)) return TONE.OFF;
  switch (state.mode) {
    case 0: return state.alt ? TONE.WAIL : TONE.HILO;
    case 1: return state.alt ? TONE.PHASER : TONE.YELP;
    default: return state.alt ? TONE.YELP : TONE.WAIL;
  }
}
const TONE_NAME = { [TONE.WAIL]: 'WAIL', [TONE.YELP]: 'YELP', [TONE.HILO]: 'HI-LO', [TONE.PHASER]: 'PHASER' };
function manRole() {
  if (SIREN_MODES.has(state.mode)) return 'tone';
  if ((state.mode === 3 || state.mode === 5) && state.manStyle === 'wolf') return 'wolf';
  return 'manual';
}

function sync() {
  const p = state.power, role = manRole();
  engine.set({
    power: p,
    mode: state.mode,
    tone: currentTone(),
    hold: p && state.holdSound,
    man: p && role === 'wolf' ? 'wolf' : 'off',
    manHeld: p && held('man'),
    horn: p && held('horn'),
    mute: p && held('ptt') && engine.micOn,
    radio: p && state.mode === 5,
  });
  render();
}

// ---------------------------------------------------------------- геометрия SVG
function svgPoint(e) {
  const m = panel.getScreenCTM().inverse();
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
  return { x: p.x, y: p.y };
}
const angleOf = (p, c) => Math.atan2(p.x - c.x, -(p.y - c.y)) * 180 / Math.PI; // 0° — вверх, по часовой +
const polar = (c, r, a) => ({ x: c.x + Math.sin(a * Math.PI / 180) * r, y: c.y - Math.cos(a * Math.PI / 180) * r });
function el(tag, attrs, parent) {
  const n = document.createElementNS(SVGNS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  parent && parent.appendChild(n);
  return n;
}

// метки режимов
const LABELS = ['HILO', 'YELP', 'WAIL', 'STANDBY', 'PA', 'RADIO'];
const modeMarks = $('modeMarks');
MODES.forEach((name, i) => {
  const [dx, dy] = MODE_DOTS[i];
  el('circle', { cx: dx, cy: dy, r: 4.2, class: 'mode-dot', id: 'md' + i }, modeMarks);
  const below = i >= 4;
  const t = el('text', below
    ? { x: dx, y: dy + 25, 'text-anchor': 'middle', 'font-size': 19, class: 'gold-text' }
    : { x: dx - 11, y: dy + 7, 'text-anchor': 'end', 'font-size': 19, class: 'gold-text' }, modeMarks);
  t.textContent = LABELS[i];
  const w = LABELS[i].length * 12 + 24, h = 32;
  const hit = el('rect', below
    ? { x: dx - w / 2, y: dy - 8, width: w, height: 38, fill: 'transparent', class: 'hit' }
    : { x: dx - w, y: dy - h / 2, width: w + 10, height: h, fill: 'transparent', class: 'hit' }, modeMarks);
  for (const n of [t, hit]) n.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); selectMode(i, true); });
});

// рифление ручек
function knurl(g, r1, r2, n) {
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
    el('line', { x1: c * r1, y1: sn * r1, x2: c * r2, y2: sn * r2, stroke: i % 2 ? '#000' : '#3a3b40', 'stroke-width': 1.6 }, g);
  }
}
knurl($('volKnurl'), 40, 49, 60);
knurl($('modeKnurl'), 51, 63, 80);

// ---------------------------------------------------------------- переключатель режимов
function selectMode(i, user) {
  i = Math.max(0, Math.min(MODES.length - 1, i));
  if (i === state.mode) return;
  state.mode = i;
  state.alt = false; state.running = false; state.holdSound = false;
  store.set('mode', i);
  if (user) { click(); haptic(); }
  sync();
}

const modeKnob = $('modeKnob');
let modeDrag = null;
modeKnob.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  modeDrag = e.pointerId;
  modeKnob.setPointerCapture(e.pointerId);
  modeKnob.classList.add('drag');
});
modeKnob.addEventListener('pointermove', (e) => {
  if (modeDrag !== e.pointerId) return;
  const p = svgPoint(e);
  if (Math.hypot(p.x - MODE_C.x, p.y - MODE_C.y) < 10) return;
  let a = angleOf(p, MODE_C);
  if (a > 60) a -= 360; // справа-снизу — это RADIO
  let best = 0, bd = 1e9;
  MODE_ANG.forEach((m, i) => { const d = Math.abs(m - a); if (d < bd) { bd = d; best = i; } });
  selectMode(best, true);
});
const modeUp = (e) => { if (modeDrag === e.pointerId) { modeDrag = null; modeKnob.classList.remove('drag'); } };
modeKnob.addEventListener('pointerup', modeUp);
modeKnob.addEventListener('pointercancel', modeUp);
panel.addEventListener('wheel', (e) => {
  const p = svgPoint(e);
  e.preventDefault();
  if (p.x > 300) selectMode(state.mode + (e.deltaY > 0 ? 1 : -1), true);
  else setVolume(state.volume + (e.deltaY > 0 ? -0.05 : 0.05));
}, { passive: false });

// ---------------------------------------------------------------- OFF/VOL
const volKnob = $('volKnob');
let volDrag = null;
volKnob.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const p = svgPoint(e);
  volDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), moved: false, last: angleOf(p, VOL_C) };
  volKnob.setPointerCapture(e.pointerId);
  volKnob.classList.add('drag');
});
volKnob.addEventListener('pointermove', (e) => {
  if (!volDrag || volDrag.id !== e.pointerId) return;
  if (!volDrag.moved && Math.hypot(e.clientX - volDrag.x, e.clientY - volDrag.y) < 6) return;
  volDrag.moved = true;
  const p = svgPoint(e);
  if (Math.hypot(p.x - VOL_C.x, p.y - VOL_C.y) < 8) return;
  const a = angleOf(p, VOL_C);
  if (Math.abs(a - volDrag.last) > 160) return; // не перескакиваем через низ ручки
  volDrag.last = a;
  if (a < (VOL_OFF + VOL_MIN) / 2) { if (state.power) setPower(false); }
  else {
    const v = Math.max(0.02, Math.min(1, (a - VOL_MIN) / (VOL_MAX - VOL_MIN)));
    if (!state.power) setPower(true, v); else setVolume(v);
  }
});
const volUp = (e) => {
  if (!volDrag || volDrag.id !== e.pointerId) return;
  const tap = !volDrag.moved && performance.now() - volDrag.t < 450;
  volDrag = null;
  volKnob.classList.remove('drag');
  if (tap) setPower(!state.power);
};
volKnob.addEventListener('pointerup', volUp);
volKnob.addEventListener('pointercancel', volUp);

function setVolume(v) {
  v = Math.round(Math.max(0.02, Math.min(1, v)) * 100) / 100;
  if (v === state.volume) return;
  if (Math.round(v * 10) !== Math.round(state.volume * 10)) haptic();
  state.volume = v;
  store.set('volume2', v);
  engine.setVolume(v);
  render();
}

// ---------------------------------------------------------------- питание
async function setPower(on, vol) {
  if (on === state.power) return;
  if (on) {
    state.power = true;           // сразу — чтобы ручка не «дёргалась»
    if (vol != null) { state.volume = vol; store.set('volume2', vol); engine.setVolume(vol); }
    render();
    try { await engine.start(); } catch (err) {
      state.power = false; render();
      flashStatus('звук не запустился: ' + err.message, true);
      return;
    }
    if (!state.power) return;
    click(1); haptic();
    wakeLock(true);
    if (engine.recFailed) flashStatus('записи не загрузились — звучит синтез', true);
  } else {
    state.power = false;
    state.alt = false; state.running = false; state.holdSound = false;
    Object.values(state.holds).forEach((s) => s.clear());
    engine.reset();
    click(1); haptic();
    wakeLock(false);
  }
  sync();
}

// ---------------------------------------------------------------- MAN / HORN / PTT
let manTimer = 0;
function press(kind, src, down) {
  const set = state.holds[kind];
  const was = set.size > 0;
  if (down) {
    if (!state.power) { flashStatus('пульт выключен — нажми ⏻', true); return; }
    set.add(src);
  } else set.delete(src);
  const now = set.size > 0;
  if (now === was) return;
  if (kind === 'man') {
    if (now) {
      haptic();
      if (manRole() === 'wolf') { sync(); return; }
      if (!SIREN_MODES.has(state.mode)) { state.holdSound = true; sync(); return; }
      // на сирене: подождём — нажал или держит
      clearTimeout(manTimer);
      manTimer = setTimeout(() => { if (held('man')) { state.holdSound = true; sync(); } }, HOLD_MS);
      sync();
      return;
    }
    clearTimeout(manTimer);
    // отпустил после удержания — спад до тишины (идущий тон тоже уходит)
    if (state.holdSound) { state.holdSound = false; state.running = false; state.alt = false; sync(); return; }
    if (SIREN_MODES.has(state.mode)) {
      // короткое нажатие: тишина → тон режима → второй тон → тишина
      if (!state.running) { state.running = true; state.alt = false; }
      else if (!state.alt) state.alt = true;
      else { state.running = false; state.alt = false; }
      flashStatus(state.running ? `MAN → ${TONE_NAME[currentTone()]}` : 'MAN → тишина');
    }
    sync();
    return;
  }
  if (now) {
    haptic();
    if (kind === 'ptt' && !engine.micOn) { set.clear(); startMic(true); render(); return; }
  }
  sync();
}

function bindHold(node, kind) {
  node.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { node.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    press(kind, 'p' + e.pointerId, true);
  });
  const up = (e) => press(kind, 'p' + e.pointerId, false);
  node.addEventListener('pointerup', up);
  node.addEventListener('pointercancel', up);
  node.addEventListener('lostpointercapture', up);
  node.addEventListener('contextmenu', (e) => e.preventDefault());
}
bindHold($('keyMan'), 'man');
bindHold($('keyHorn'), 'horn');
bindHold($('bigMan'), 'man');
bindHold($('bigHorn'), 'horn');
bindHold($('mic'), 'ptt');

// крупные кнопки режимов, питание, громкость
for (const b of document.querySelectorAll('#modes [data-mode]')) {
  b.addEventListener('click', () => {
    const i = +b.dataset.mode;
    if (!state.power) { flashStatus('сначала включи — кнопка ⏻', true); }
    selectMode(i, true);
  });
}
$('btnPower').addEventListener('click', () => setPower(!state.power));
const volInput = $('vol');
volInput.addEventListener('input', () => {
  const v = +volInput.value / 100;
  if (!state.power) setPower(true, v); else setVolume(v);
});

function stopAll() {
  if (!state.power) return;
  Object.values(state.holds).forEach((s) => s.clear());
  state.alt = false; state.running = false; state.holdSound = false;
  state.mode = 3;
  store.set('mode', 3);
  engine.reset();
  click(); haptic();
  sync();
  flashStatus('стоп — STANDBY');
}
function releaseAll() { Object.values(state.holds).forEach((s) => s.clear()); state.holdSound = false; clearTimeout(manTimer); sync(); }

// ---------------------------------------------------------------- клавиатура
const KEY_HOLD = { KeyX: 'man', KeyC: 'horn', KeyV: 'ptt' };
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if ($('settings').open) return;
  const fn = /^F([1-6])$/.exec(e.key) || /^Digit([1-6])$/.exec(e.code);
  if (fn) { e.preventDefault(); selectMode(+fn[1] - 1, true); return; }
  if (e.key === 'F9' || e.code === 'KeyP') { e.preventDefault(); if (!e.repeat) setPower(!state.power); return; }
  if (e.key === 'Escape') { e.preventDefault(); stopAll(); return; }
  if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); if (state.power) setVolume(state.volume + 0.05); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); if (state.power) setVolume(state.volume - 0.05); return; }
  const k = KEY_HOLD[e.code];
  if (k) { e.preventDefault(); if (!e.repeat) press(k, 'key', true); }
});
window.addEventListener('keyup', (e) => { const k = KEY_HOLD[e.code]; if (k) press(k, 'key', false); });

window.addEventListener('blur', releaseAll);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) releaseAll();
  else {
    if (state.power) wakeLock(true);
    setTimeout(() => {
      if (engine.startPromise && !engine.running && boot.hidden) showBoot('Звук приостановлен системой. Нажми, чтобы вернуть.');
    }, 500);
  }
});

// ---------------------------------------------------------------- отрисовка
const volRot = $('volRot'), modeRot = $('modeRot');
const MAN_CAP = {
  tone: () => !state.running ? `нажми — ${TONE_NAME[[TONE.HILO, TONE.YELP, TONE.WAIL][state.mode]]}` : state.alt ? 'нажми — тишина' : `нажми — ${TONE_NAME[altTone()]}`,
  manual: () => 'держи — разгон и трель',
  wolf: () => '«Волк»',
};
// тон, на который переключит MAN
function altTone() {
  return [[TONE.WAIL, TONE.HILO], [TONE.PHASER, TONE.YELP], [TONE.YELP, TONE.WAIL]][state.mode][state.alt ? 1 : 0];
}
function render() {
  dash.dataset.power = state.power ? 'on' : 'off';
  const va = state.power ? VOL_MIN + state.volume * (VOL_MAX - VOL_MIN) : VOL_OFF;
  volRot.style.transform = `rotate(${va}deg)`;
  modeRot.style.transform = `rotate(${MODE_ANG[state.mode]}deg)`;
  $('pwrLed').classList.toggle('on', state.power);
  $('btnPower').setAttribute('aria-pressed', state.power);
  MODES.forEach((_, i) => $('md' + i).classList.toggle('on', state.power && i === state.mode));
  for (const b of document.querySelectorAll('#modes [data-mode]')) {
    const on = +b.dataset.mode === state.mode;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', on);
  }
  const man = held('man'), horn = held('horn'), ptt = held('ptt');
  $('keyMan').classList.toggle('down', man);
  $('keyHorn').classList.toggle('down', horn);
  $('bigMan').classList.toggle('down', man);
  $('bigHorn').classList.toggle('down', horn);
  $('mic').classList.toggle('down', ptt);
  $('txLed').classList.toggle('on', state.power && ptt && engine.micOn);
  $('manCap').textContent = MAN_CAP[manRole()]();
  $('pttCap').textContent = engine.micOn ? 'держи и говори — голос в рупор' : 'нажми — включить микрофон';
  const vp = Math.round(state.volume * 100);
  if (+volInput.value !== vp) volInput.value = vp;
  volInput.style.setProperty('--p', vp + '%');
  $('volVal').textContent = vp + '%';

  let mode = 'ВЫКЛ', sub = 'нажми ⏻ или поверни OFF/VOL';
  if (state.power) {
    const tone = currentTone(), role = manRole();
    sub = MODES[state.mode];
    if (ptt && engine.micOn) { mode = 'PA · ЭФИР'; sub = 'говори — сирена заглушена'; }
    else if (horn) { mode = 'HORN'; sub = 'ревун'; }
    else if (state.holdSound) { mode = 'MAN'; sub = 'разгон и трель — отпусти, будет спад'; }
    else if (man && role === 'wolf') { mode = 'ВОЛК'; sub = MODES[state.mode]; }
    else if (SIREN_MODES.has(state.mode)) { mode = state.running ? TONE_NAME[tone] : MODES[state.mode]; sub = state.running ? 'MAN — сменить / выключить' : 'готов — нажми MAN'; }
    else if (state.mode === 5) { mode = 'RADIO'; sub = state.radioName ? '♪ ' + state.radioName : 'файл не выбран — ⚙'; }
    else { mode = MODES[state.mode]; sub = state.mode === 4 ? 'громкая связь — PTT' : 'тишина'; }
  }
  $('roMode').textContent = mode;
  const roSub = $('roSub');
  roSub.textContent = flashText || sub;
  roSub.classList.toggle('warn', !!flashText && flashWarn);
  roSub.classList.toggle('flash', !!flashText && !flashWarn);
}

// частота, уровень и индикатор микрофона
let meterBuf = null, meterVal = 0;
const roMeter = $('roMeter');
function frame() {
  requestAnimationFrame(frame);
  const f = state.power ? engine.peakHz() : 0;
  const hz = f ? Math.round(f / 10) * 10 + ' Гц' : '';
  const ro = $('roHz');
  if (ro.textContent !== hz) ro.textContent = hz;
  // уровень на выходе — полоска под дисплеем
  let lvl = 0;
  if (state.power && engine.analyser) {
    const d = meterBuf || (meterBuf = new Float32Array(engine.analyser.fftSize));
    engine.analyser.getFloatTimeDomainData(d);
    let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] * d[i];
    lvl = Math.min(1, Math.sqrt(sum / (d.length / 4)) * 1.35);
  }
  meterVal = Math.max(lvl, meterVal * 0.9);
  const w = Math.round(meterVal * 100) + '%';
  if (roMeter.style.width !== w) roMeter.style.width = w;
  if (engine.micAnalyser && $('settings').open) {
    const m = new Float32Array(engine.micAnalyser.fftSize);
    engine.micAnalyser.getFloatTimeDomainData(m);
    let mp = 0; for (const v of m) mp = Math.max(mp, Math.abs(v));
    $('micLevel').style.width = Math.min(100, mp * 160 * Math.pow(10, state.micDb / 40)) + '%';
  }
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------- статус, отклик
// короткое сообщение во второй строке дисплея, через 2.5 с — снова описание режима
function flashStatus(text, warn = false) {
  flashText = text; flashWarn = warn;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { flashText = ''; render(); }, 2500);
  render();
}

const hapticLabel = $('hapticLabel');
function haptic() {
  if (!state.haptic) return;
  if (navigator.vibrate) { try { navigator.vibrate(12); return; } catch { /* ignore */ } }
  try { hapticLabel.click(); } catch { /* iOS 18+: системный отклик переключателя */ }
}
// механический щелчок переключателя
function click(strong) {
  if (!state.beep || !engine.ready) return;
  engine.click(strong ? 1 : 0.6);
}

let wakeSentinel = null;
async function wakeLock(on) {
  try {
    if (on && state.wake && 'wakeLock' in navigator) {
      if (!wakeSentinel) {
        wakeSentinel = await navigator.wakeLock.request('screen');
        wakeSentinel.addEventListener('release', () => { wakeSentinel = null; });
      }
    } else if (wakeSentinel) { await wakeSentinel.release(); wakeSentinel = null; }
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------- настройки
const sheet = $('settings');
$('btnSettings').addEventListener('click', () => { releaseAll(); sheet.showModal(); });
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });

// выбор из двух-трёх вариантов — сегментный переключатель
const variantsBox = $('variants');
function segRow(title, opts, value, onPick) {
  const row = document.createElement('div');
  row.className = 'var-row';
  row.innerHTML = `<span>${title}</span>`;
  const seg = document.createElement('div');
  seg.className = 'seg';
  seg.style.gridTemplateColumns = `repeat(${opts.length}, 1fr)`;
  for (const v of opts) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = v.name;
    b.classList.toggle('on', value === v.id);
    b.addEventListener('click', () => {
      for (const x of seg.children) x.classList.toggle('on', x === b);
      onPick(v);
    });
    seg.appendChild(b);
  }
  row.appendChild(seg);
  variantsBox.appendChild(row);
}
{
  const out = store.get('output', 'media');
  engine.useMedia = out !== 'direct';
  segRow('Вывод звука', [{ id: 'media', name: 'Как видео' }, { id: 'direct', name: 'Напрямую' }], out, (v) => {
    store.set('output', v.id); engine.setOutput(v.id);
    flashStatus(v.id === 'media' ? 'звук как у видео — плотнее' : 'звук напрямую — без задержки');
  });
}
segRow('MAN на STANDBY и RADIO', [{ id: 'siren', name: 'Разгон и трель' }, { id: 'wolf', name: '«Волк»' }], state.manStyle, (v) => {
  state.manStyle = v.id; store.set('manStyle', v.id); sync();
  flashStatus(v.id === 'wolf' ? 'MAN на STANDBY — «Волк»' : 'MAN на STANDBY — разгон и трель');
});

const optMic = $('optMic');
function renderMic() {
  optMic.checked = engine.micOn;
  $('micState').textContent = engine.micOn ? 'включён — держи PTT и говори' : 'выключен';
}
async function startMic(fromPtt) {
  try {
    await engine.start();
    await engine.enableMic();
    flashStatus(fromPtt ? 'микрофон готов — держи PTT' : 'микрофон включён');
  } catch (err) {
    flashStatus('нет доступа к микрофону', true);
  }
  renderMic(); render();
}
optMic.addEventListener('change', () => {
  if (engine.micOn) { engine.disableMic(); renderMic(); render(); }
  else startMic(false);
});
const micDb = $('micDb');
micDb.value = state.micDb;
function renderMicDb() { $('micDbVal').textContent = '+' + state.micDb + ' дБ'; }
micDb.addEventListener('input', () => {
  state.micDb = +micDb.value; store.set('micDb', state.micDb);
  engine.setMicDb(state.micDb); renderMicDb();
});

for (const [id, key] of [['optWake', 'wake'], ['optHaptic', 'haptic'], ['optBeep', 'beep']]) {
  const box = $(id);
  box.checked = state[key];
  box.addEventListener('change', () => {
    state[key] = box.checked; store.set(key, box.checked);
    if (key === 'wake') wakeLock(state.power && box.checked);
  });
}

// RADIO: файл хранится в IndexedDB и переживает перезапуск
const DB = {
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('hazard7007', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  },
  async put(k, v) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction('files', 'readwrite'); t.objectStore('files').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); },
  async get(k) { const db = await this.open(); return new Promise((res, rej) => { const q = db.transaction('files').objectStore('files').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  async del(k) { const db = await this.open(); return new Promise((res) => { const t = db.transaction('files', 'readwrite'); t.objectStore('files').delete(k); t.oncomplete = res; t.onerror = res; }); },
};

let pendingRadio = null;
const radioInfo = (t) => { $('radioInfo').textContent = t; };
async function useRadio(name, data) {
  if (!engine.ready) { pendingRadio = { name, data }; state.radioName = name; radioInfo(`«${name}» — загрузится при включении`); render(); return; }
  try {
    const dur = await engine.loadRadio(data);
    state.radioName = name;
    radioInfo(`«${name}» · ${Math.floor(dur / 60)}:${String(Math.round(dur % 60)).padStart(2, '0')} · играет на RADIO по кругу`);
  } catch {
    state.radioName = null;
    radioInfo('не читается — попробуй MP3, M4A или WAV');
  }
  render();
}
engine.onReady = () => { if (pendingRadio) { const p = pendingRadio; pendingRadio = null; useRadio(p.name, p.data); } };
$('radioFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (f.size > 40 * 1024 * 1024) { radioInfo('больше 40 МБ — выбери покороче'); return; }
  const data = await f.arrayBuffer();
  DB.put('radio', { name: f.name, data }).catch(() => {});
  useRadio(f.name, data);
});
$('btnRadioClear').addEventListener('click', () => {
  engine.clearRadio(); state.radioName = null; pendingRadio = null;
  DB.del('radio').catch(() => {});
  radioInfo('не выбран');
  sync();
});
DB.get('radio').then((r) => { if (r && r.data) useRadio(r.name, r.data); }).catch(() => {});

// ---------------------------------------------------------------- офлайн
async function setupOffline() {
  const info = $('offlineInfo');
  if (window.HZ_SYNTH_URL) { info.textContent = 'Версия одним файлом: нужен интернет при открытии'; return; }
  if (!('serviceWorker' in navigator)) { info.textContent = 'Офлайн-режим не поддерживается этим браузером'; return; }
  try {
    const reg = await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    info.textContent = '✓ Работает без интернета';
    reg.addEventListener('updatefound', () => { info.textContent = 'Скачиваю обновление…'; });
  } catch {
    info.textContent = 'Офлайн-режим недоступен';
  }
}

// на телефоне клавиатура не нужна; «на экран Домой» — только если ещё не добавлен
if (matchMedia('(pointer: coarse)').matches) $('keysHelp').hidden = true;
if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) $('installCard').hidden = true;

renderMic(); renderMicDb(); render();
setupOffline();
