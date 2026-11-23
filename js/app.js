import { Engine, TONE } from './engine.js';

// Порядок положений ручки как на пульте Hazard 7007
const MODES = ['HI-LO', 'YELP', 'WAIL', 'STANDBY', 'PA', 'RADIO'];
const SIREN_MODES = new Set([0, 1, 2]);
const ANGLE0 = -120, STEP = 48;

const $ = (id) => document.getElementById(id);
const unit = $('unit');
const engine = new Engine();

const store = {
  get(k, d) { try { const v = localStorage.getItem('hz7007.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('hz7007.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
};

const state = {
  power: false,
  mode: 3,
  alt: false,
  holds: { man: new Set(), horn: new Set(), ptt: new Set() },
  volume: store.get('volume', 0.7),
  timbre: store.get('timbre', 'horn'),
  micDb: store.get('micDb', 18),
  wake: store.get('wake', true),
  haptic: store.get('haptic', true),
  beep: store.get('beep', true),
  radioName: null,
  hz: 0,
  level: 0,
};
engine.opts.volume = state.volume;
engine.opts.micDb = state.micDb;
engine.opts.horn = state.timbre === 'horn';

const held = (k) => state.holds[k].size > 0;

// ---------------------------------------------------------------- тон
function currentTone() {
  if (!state.power) return TONE.OFF;
  switch (state.mode) {
    case 0: return state.alt ? TONE.WAIL : TONE.HILO;
    case 1: return state.alt ? TONE.PHASER : TONE.YELP;
    case 2: return state.alt ? TONE.YELP : TONE.WAIL;
    default: return TONE.OFF;
  }
}
const TONE_NAME = { [TONE.WAIL]: 'WAIL', [TONE.YELP]: 'YELP', [TONE.HILO]: 'HI-LO', [TONE.PHASER]: 'PHASER' };

function sync() {
  const tone = currentTone();
  const manualWail = state.power && !SIREN_MODES.has(state.mode) && held('man');
  engine.set({
    tone,
    man: manualWail,
    horn: state.power && held('horn'),
    ptt: state.power && held('ptt') && engine.micOn,
    radio: state.power && state.mode === 5,
  });
  render();
}

// ---------------------------------------------------------------- UI: ручка
const dial = $('dial'), knob = $('knob');
const labels = MODES.map((name, i) => {
  const b = document.createElement('button');
  b.className = 'dial-label' + (SIREN_MODES.has(i) ? ' siren' : '');
  b.type = 'button';
  b.innerHTML = `<i></i><span>${name}</span>`;
  const a = (ANGLE0 + i * STEP) * Math.PI / 180;
  const r = 44; // % от центра
  b.style.left = (50 + Math.sin(a) * r) + '%';
  b.style.top = (50 - Math.cos(a) * r) + '%';
  b.addEventListener('click', () => selectMode(i, true));
  dial.appendChild(b);
  return b;
});

function selectMode(i, user) {
  i = Math.max(0, Math.min(MODES.length - 1, i));
  if (i === state.mode) return;
  state.mode = i;
  state.alt = false;
  store.set('mode', i);
  if (user) { tick(); haptic(); }
  sync();
}

let dragging = null;
knob.addEventListener('pointerdown', (e) => {
  dragging = { id: e.pointerId };
  knob.setPointerCapture(e.pointerId);
  e.preventDefault();
});
knob.addEventListener('pointermove', (e) => {
  if (!dragging || dragging.id !== e.pointerId) return;
  const r = dial.getBoundingClientRect();
  const x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2);
  if (Math.hypot(x, y) < 12) return;
  let deg = Math.atan2(x, -y) * 180 / Math.PI;
  if (deg > 150) deg = 150; if (deg < -150) deg = -150;
  selectMode(Math.round((deg - ANGLE0) / STEP), true);
});
const endDrag = (e) => { if (dragging && dragging.id === e.pointerId) dragging = null; };
knob.addEventListener('pointerup', endDrag);
knob.addEventListener('pointercancel', endDrag);
knob.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') { selectMode(state.mode - 1, true); e.preventDefault(); }
  if (e.key === 'ArrowRight') { selectMode(state.mode + 1, true); e.preventDefault(); }
});
dial.addEventListener('wheel', (e) => { e.preventDefault(); selectMode(state.mode + (e.deltaY > 0 ? 1 : -1), true); }, { passive: false });

// ---------------------------------------------------------------- UI: кнопки
function press(kind, src, down) {
  const set = state.holds[kind];
  const was = set.size > 0;
  if (down) { if (!state.power) { flashStatus('Сначала включи питание', true); return; } set.add(src); }
  else set.delete(src);
  const now = set.size > 0;
  if (now === was) return;
  if (now) {
    haptic();
    if (kind === 'man' && SIREN_MODES.has(state.mode)) state.alt = !state.alt;
    if (kind === 'ptt' && !engine.micOn) { set.clear(); startMic(true); return; }
  }
  sync();
}

for (const pad of document.querySelectorAll('[data-hold]')) {
  const kind = pad.dataset.hold;
  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { pad.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    press(kind, 'p' + e.pointerId, true);
  });
  const up = (e) => press(kind, 'p' + e.pointerId, false);
  pad.addEventListener('pointerup', up);
  pad.addEventListener('pointercancel', up);
  pad.addEventListener('lostpointercapture', up);
  pad.addEventListener('contextmenu', (e) => e.preventDefault());
}

$('padStop').addEventListener('click', stopAll);
function stopAll() {
  if (!state.power) return;
  Object.values(state.holds).forEach((s) => s.clear());
  state.alt = false;
  state.mode = 3;
  engine.reset();
  haptic(); tick();
  sync();
  flashStatus('СТОП — режим ожидания');
}

function releaseAll() {
  Object.values(state.holds).forEach((s) => s.clear());
  sync();
}

// ---------------------------------------------------------------- питание
$('btnPower').addEventListener('click', togglePower);
async function togglePower() {
  if (!state.power) {
    try {
      await engine.start();
    } catch (err) {
      flashStatus('Звук не запустился: ' + err.message, true);
      return;
    }
    state.power = true;
    haptic();
    engine.beep(1800, 0.05); engine.beep(2400, 0.07, 0.08);
    wakeLock(true);
    flashStatus('Готов. Выбери сигнал.');
  } else {
    state.power = false;
    state.alt = false;
    Object.values(state.holds).forEach((s) => s.clear());
    engine.beep(1400, 0.06);
    engine.reset();
    wakeLock(false);
    flashStatus('Питание выключено');
  }
  sync();
}

// ---------------------------------------------------------------- громкость
const fader = $('fader');
let faderId = null;
function faderSet(e) {
  const r = fader.getBoundingClientRect();
  setVolume((e.clientX - r.left) / r.width);
}
fader.addEventListener('pointerdown', (e) => { faderId = e.pointerId; fader.setPointerCapture(e.pointerId); faderSet(e); });
fader.addEventListener('pointermove', (e) => { if (faderId === e.pointerId) faderSet(e); });
fader.addEventListener('pointerup', () => { faderId = null; });
fader.addEventListener('pointercancel', () => { faderId = null; });
fader.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { setVolume(state.volume + 0.05); e.preventDefault(); }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { setVolume(state.volume - 0.05); e.preventDefault(); }
});
function setVolume(v) {
  v = Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
  if (v === state.volume) return;
  if (Math.round(v * 10) !== Math.round(state.volume * 10)) haptic();
  state.volume = v;
  store.set('volume', v);
  engine.setVolume(v);
  renderVolume();
}
function renderVolume() {
  const p = Math.round(state.volume * 100);
  $('faderFill').style.width = p + '%';
  $('faderFill').style.backgroundSize = p ? `${10000 / p}% 100%` : '0 100%';
  $('faderCap').style.left = p + '%';
  $('volVal').textContent = p + '%';
  $('lcdVol').textContent = 'VOL ' + String(p).padStart(3, ' ');
  fader.setAttribute('aria-valuenow', p);
}

// ---------------------------------------------------------------- клавиатура
const KEY_HOLD = { KeyX: 'man', KeyC: 'horn', KeyV: 'ptt' };
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if ($('settings').open && e.code !== 'Escape') return;
  const fn = /^F([1-6])$/.exec(e.key) || /^Digit([1-6])$/.exec(e.code);
  if (fn) { e.preventDefault(); if (state.power) selectMode(+fn[1] - 1, true); return; }
  if (e.key === 'F9' || e.code === 'KeyP') { e.preventDefault(); if (!e.repeat) togglePower(); return; }
  if (e.key === 'Escape') { if (!$('settings').open) { e.preventDefault(); stopAll(); } return; }
  if (e.key === 'ArrowUp') { e.preventDefault(); setVolume(state.volume + 0.05); return; }
  if (e.key === 'ArrowDown') { e.preventDefault(); setVolume(state.volume - 0.05); return; }
  const k = KEY_HOLD[e.code];
  if (k) { e.preventDefault(); if (!e.repeat) press(k, 'key', true); }
});
window.addEventListener('keyup', (e) => {
  const k = KEY_HOLD[e.code];
  if (k) press(k, 'key', false);
});

// Отпускаем всё, если вкладка ушла в фон — чтобы ничего не «залипло»
window.addEventListener('blur', releaseAll);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) releaseAll();
  else { engine.resume(); if (state.power) wakeLock(true); }
});
document.addEventListener('pointerdown', () => { if (state.power) engine.resume(); }, true);

// ---------------------------------------------------------------- отрисовка
const meter = $('meter');
const METER_N = 12;
for (let i = 0; i < METER_N; i++) { const s = document.createElement('i'); if (i >= 9) s.className = 'hot'; meter.appendChild(s); }

function render() {
  unit.dataset.power = state.power ? 'on' : 'off';
  $('btnPower').setAttribute('aria-pressed', state.power);
  knob.style.transform = `rotate(${ANGLE0 + state.mode * STEP}deg)`;
  knob.setAttribute('aria-valuenow', state.mode);
  knob.setAttribute('aria-valuetext', MODES[state.mode]);
  labels.forEach((l, i) => {
    l.classList.toggle('sel', i === state.mode);
    l.classList.toggle('alt', i === state.mode && state.alt);
  });
  for (const k of ['man', 'horn', 'ptt']) {
    $('pad' + k[0].toUpperCase() + k.slice(1)).classList.toggle('down', held(k));
  }
  $('padMan').classList.toggle('lit', state.power && SIREN_MODES.has(state.mode) && state.alt);

  $('lcdPower').textContent = state.power ? 'PWR' : 'OFF';
  $('lcdPower').classList.toggle('on', state.power);
  $('lcdMic').classList.toggle('on', engine.micOn);
  $('lcdMic').classList.toggle('alert', engine.micOn && held('ptt'));
  $('lcdTimbre').textContent = state.timbre === 'horn' ? 'HORN SPK' : 'CLEAN';
  $('lcdTimbre').classList.toggle('on', state.power);

  let mode = '— — —', sub = 'ПИТАНИЕ ВЫКЛЮЧЕНО';
  if (state.power) {
    const tone = currentTone();
    if (held('ptt') && engine.micOn) { mode = 'PA ◉ LIVE'; sub = 'ГРОМКАЯ СВЯЗЬ'; }
    else if (held('horn')) { mode = 'HORN'; sub = 'ГУДОК'; }
    else if (tone) { mode = TONE_NAME[tone]; sub = state.alt ? `${MODES[state.mode]} · MAN → ${TONE_NAME[tone]}` : 'СИРЕНА РАБОТАЕТ'; }
    else if (state.mode === 3) { mode = held('man') ? 'MANUAL' : 'STANDBY'; sub = held('man') ? 'РУЧНОЙ ВОЙ' : 'ОЖИДАНИЕ · MAN — РУЧНОЙ ВОЙ'; }
    else if (state.mode === 4) { mode = held('man') ? 'PA · MAN' : 'PA'; sub = engine.micOn ? 'ДЕРЖИ PTT И ГОВОРИ' : 'ВКЛЮЧИ МИКРОФОН · PTT'; }
    else if (state.mode === 5) { mode = 'RADIO'; sub = state.radioName ? '♪ ' + state.radioName.toUpperCase() : 'ФАЙЛ НЕ ВЫБРАН · НАСТРОЙКИ'; }
  }
  $('lcdMode').textContent = mode;
  $('lcdSub').textContent = sub;
}

// осциллограф + индикатор уровня
const scope = $('scope'), sctx = scope.getContext('2d');
let wave = null;
function resizeScope() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  scope.width = scope.clientWidth * dpr; scope.height = scope.clientHeight * dpr;
}
window.addEventListener('resize', resizeScope);
resizeScope();

let lastBars = -1;
function frame() {
  requestAnimationFrame(frame);
  const w = scope.width, h = scope.height;
  sctx.clearRect(0, 0, w, h);
  sctx.strokeStyle = 'rgba(255,176,46,.12)';
  sctx.lineWidth = 1;
  sctx.beginPath();
  for (let x = 0; x <= 10; x++) { const xx = Math.round(x * w / 10) + .5; sctx.moveTo(xx, 0); sctx.lineTo(xx, h); }
  sctx.moveTo(0, h / 2 + .5); sctx.lineTo(w, h / 2 + .5);
  sctx.stroke();

  let peak = 0;
  if (engine.ready && state.power) {
    const an = engine.analyser;
    if (!wave || wave.length !== an.fftSize) wave = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(wave);
    // синхронизация по фронту — картинка стоит, как на осциллографе
    let start = 0;
    for (let i = 1; i < wave.length / 2; i++) { if (wave[i - 1] < 0 && wave[i] >= 0) { start = i; break; } }
    const span = Math.min(wave.length - start, 700);
    sctx.strokeStyle = '#ffb02e';
    sctx.shadowColor = 'rgba(255,176,46,.8)';
    sctx.shadowBlur = 6;
    sctx.lineWidth = Math.max(1.5, h / 40);
    sctx.beginPath();
    for (let i = 0; i < span; i++) {
      const v = wave[start + i];
      peak = Math.max(peak, Math.abs(v));
      const x = i / (span - 1) * w, y = h / 2 - v * h * 0.42 / Math.max(0.35, state.volume);
      i ? sctx.lineTo(x, y) : sctx.moveTo(x, y);
    }
    sctx.stroke();
    sctx.shadowBlur = 0;
    if (engine.micAnalyser) {
      const m = new Float32Array(engine.micAnalyser.fftSize);
      engine.micAnalyser.getFloatTimeDomainData(m);
      let mp = 0; for (const v of m) mp = Math.max(mp, Math.abs(v));
      $('micLevel').style.width = Math.min(100, mp * 160 * Math.pow(10, state.micDb / 40)) + '%';
    }
  }
  const bars = Math.round(Math.min(1, peak / 0.9) * METER_N);
  if (bars !== lastBars) {
    lastBars = bars;
    [...meter.children].forEach((el, i) => el.classList.toggle('on', i < bars));
  }
  $('lcdHz').textContent = state.power && state.level > 0.02 && state.hz > 0 ? Math.round(state.hz) : (state.power && held('horn') ? 'HRN' : '0');
}
engine.onReport = (d) => { state.hz = d.f; state.level = d.level; };
requestAnimationFrame(frame);

// ---------------------------------------------------------------- статус, отклик
let statusTimer = 0;
function flashStatus(text, warn = false) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('warn', warn);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { el.classList.remove('warn'); el.textContent = state.power ? 'X — MAN · C — HORN · V — PTT · Esc — стоп' : 'Нажми питание, затем выбери сигнал.'; }, 3500);
}

const hapticLabel = $('hapticLabel');
function haptic() {
  if (!state.haptic) return;
  if (navigator.vibrate) { try { navigator.vibrate(12); return; } catch { /* ignore */ } }
  // iOS 18+: переключатель <input switch> даёт системный тактильный отклик
  try { hapticLabel.click(); } catch { /* ignore */ }
}
function tick() { if (state.beep && state.power) engine.beep(3200, 0.012); }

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

const segTimbre = $('segTimbre');
function renderTimbre() {
  for (const b of segTimbre.children) b.classList.toggle('on', b.dataset.v === state.timbre);
}
segTimbre.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.timbre = b.dataset.v; store.set('timbre', state.timbre);
  engine.setTimbre(state.timbre === 'horn');
  renderTimbre(); render();
});

const btnMic = $('btnMic');
function renderMic() {
  btnMic.textContent = engine.micOn ? 'Микрофон включён — выключить' : 'Включить микрофон';
  btnMic.classList.toggle('on', engine.micOn);
}
async function startMic(fromPtt) {
  if (!state.power) { await togglePower(); if (!state.power) return; }
  try {
    await engine.enableMic();
    flashStatus(fromPtt ? 'Микрофон готов — держи PTT и говори' : 'Микрофон включён');
  } catch (err) {
    flashStatus('Нет доступа к микрофону: ' + (err.message || err.name), true);
  }
  renderMic(); render();
}
btnMic.addEventListener('click', () => {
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
  const el = $(id);
  el.checked = state[key];
  el.addEventListener('change', () => {
    state[key] = el.checked; store.set(key, el.checked);
    if (key === 'wake') wakeLock(state.power && el.checked);
  });
}

// RADIO: файл хранится в IndexedDB, переживает перезапуск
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
function radioInfo(text) { $('radioInfo').textContent = text; }
async function useRadio(name, data) {
  if (!engine.ready) { pendingRadio = { name, data }; state.radioName = name; radioInfo(`«${name}» — загрузится при включении питания.`); render(); return; }
  try {
    const dur = await engine.loadRadio(data);
    state.radioName = name;
    radioInfo(`«${name}» · ${Math.floor(dur / 60)}:${String(Math.round(dur % 60)).padStart(2, '0')} · играет в положении RADIO по кругу.`);
  } catch {
    state.radioName = null;
    radioInfo('Не удалось прочитать файл. Попробуй MP3, M4A или WAV.');
  }
  render();
}
$('radioFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (f.size > 40 * 1024 * 1024) { radioInfo('Файл больше 40 МБ — выбери покороче.'); return; }
  const data = await f.arrayBuffer();
  DB.put('radio', { name: f.name, data }).catch(() => {});
  if (!state.power) await togglePower();
  useRadio(f.name, data);
});
$('btnRadioClear').addEventListener('click', () => {
  engine.clearRadio(); state.radioName = null; pendingRadio = null;
  DB.del('radio').catch(() => {});
  radioInfo('Файл не выбран. Любой аудиофайл до 40 МБ — запоминается в телефоне.');
  sync();
});
DB.get('radio').then((r) => { if (r && r.data) useRadio(r.name, r.data); }).catch(() => {});

// подгружаем отложенный файл после старта звука
const origStart = engine.start.bind(engine);
engine.start = async () => {
  await origStart();
  if (pendingRadio) { const p = pendingRadio; pendingRadio = null; useRadio(p.name, p.data); }
};

// ---------------------------------------------------------------- офлайн
async function setupOffline() {
  const info = $('offlineInfo');
  if (!('serviceWorker' in navigator)) { info.textContent = 'Офлайн-режим не поддерживается этим браузером.'; return; }
  try {
    const reg = await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    info.textContent = '✓ Готово без интернета.';
    reg.addEventListener('updatefound', () => { info.textContent = 'Скачиваю обновление пульта…'; });
  } catch {
    info.textContent = 'Офлайн-режим недоступен (нужен https).';
  }
}

// ---------------------------------------------------------------- старт
state.mode = store.get('mode', 3);
if (!(state.mode >= 0 && state.mode < MODES.length)) state.mode = 3;
renderVolume(); renderTimbre(); renderMic(); renderMicDb(); render();
setupOffline();
