import { Engine, TONE } from './engine.js';

// Положения переключателя — как на пульте Hazard 7007
const MODES = ['HI-LO', 'YELP', 'WAIL', 'STANDBY', 'PA', 'RADIO'];
const MODE_ANG = [-30, -60, -90, -120, -150, -180];
const SIREN_MODES = new Set([0, 1, 2]);
const MODE_C = { x: 436, y: 150 };
const VOL_C = { x: 180, y: 150 };
const VOL_OFF = -150, VOL_MIN = -120, VOL_MAX = 150;

const $ = (id) => document.getElementById(id);
const SVGNS = 'http://www.w3.org/2000/svg';
const dash = $('dash');
const panel = $('panel');
const engine = new Engine();

const store = {
  get(k, d) { try { const v = localStorage.getItem('hz7007.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('hz7007.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
};

const state = {
  power: false,
  mode: store.get('mode', 3),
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
if (!(state.mode >= 0 && state.mode < MODES.length)) state.mode = 3;
if (!(state.volume > 0.02)) state.volume = 0.7;
engine.opts.volume = state.volume;
engine.opts.micDb = state.micDb;
engine.opts.horn = state.timbre === 'horn';

const held = (k) => state.holds[k].size > 0;

// Звук на iPhone можно запустить только из жеста — создаём контекст на первом касании
for (const ev of ['pointerdown', 'touchend', 'keydown']) {
  window.addEventListener(ev, () => { engine.start().catch(() => {}); }, { capture: true, passive: true });
}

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
const TONE_NAME = { [TONE.WAIL]: 'WAIL', [TONE.YELP]: 'YELP', [TONE.HILO]: 'HI-LO', [TONE.PHASER]: 'PULSAR' };

function sync() {
  engine.set({
    tone: currentTone(),
    man: state.power && !SIREN_MODES.has(state.mode) && held('man'),
    horn: state.power && held('horn'),
    ptt: state.power && held('ptt') && engine.micOn,
    radio: state.power && state.mode === 5,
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
const modeMarks = $('modeMarks');
MODES.forEach((name, i) => {
  const a = MODE_ANG[i];
  const d = polar(MODE_C, 86, a);
  el('circle', { cx: d.x, cy: d.y, r: 3.6, class: 'mode-dot' }, modeMarks);
  let t;
  if (a === -180) t = el('text', { x: d.x, y: d.y + 22, 'text-anchor': 'middle', 'font-size': 15, class: 'silk-label' }, modeMarks);
  else t = el('text', { x: d.x - 10, y: d.y + 5.5, 'text-anchor': 'end', 'font-size': 15, class: 'silk-label' }, modeMarks);
  t.textContent = name;
  // широкая зона касания вокруг надписи
  const bb = { w: name.length * 10 + 30, h: 30 };
  const hx = a === -180 ? d.x - bb.w / 2 : d.x - bb.w + 8;
  const hy = a === -180 ? d.y : d.y - bb.h / 2;
  const hit = el('rect', { x: hx, y: hy, width: bb.w, height: bb.h, fill: 'transparent', class: 'hit' }, modeMarks);
  for (const n of [t, hit]) n.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); selectMode(i, true); });
});

// шкала громкости
const volScale = $('volScale');
for (let a = VOL_MIN; a <= VOL_MAX + 0.1; a += 27) {
  const d = polar(VOL_C, 66, a);
  el('circle', { cx: d.x, cy: d.y, r: a === VOL_MIN || a >= VOL_MAX - 1 ? 2.8 : 2, fill: '#e6e6df', opacity: .8 }, volScale);
}
{
  const d = polar(VOL_C, 66, VOL_OFF);
  el('path', { d: `M${d.x - 4} ${d.y - 4} L${d.x + 4} ${d.y + 4} M${d.x + 4} ${d.y - 4} L${d.x - 4} ${d.y + 4}`, stroke: '#e6e6df', 'stroke-width': 2, opacity: .8 }, volScale);
}

// ---------------------------------------------------------------- переключатель режимов
function selectMode(i, user) {
  i = Math.max(0, Math.min(MODES.length - 1, i));
  if (i === state.mode) return;
  state.mode = i;
  state.alt = false;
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
  if (a > 60) a -= 360; // всё, что справа-снизу, считаем за RADIO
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
  store.set('volume', v);
  engine.setVolume(v);
  render();
  flashStatus(`Громкость ${Math.round(v * 100)}%`);
}

// ---------------------------------------------------------------- питание
async function setPower(on, vol) {
  if (on === state.power) return;
  if (on) {
    state.power = true;           // сразу — чтобы ручка не «дёргалась»
    if (vol != null) { state.volume = vol; store.set('volume', vol); engine.setVolume(vol); }
    render();
    try { await engine.start(); } catch (err) {
      state.power = false; render();
      flashStatus('Звук не запустился: ' + err.message, true);
      return;
    }
    if (!state.power) return;
    click(1); haptic();
    wakeLock(true);
    flashStatus('Пульт включён');
  } else {
    state.power = false;
    state.alt = false;
    Object.values(state.holds).forEach((s) => s.clear());
    engine.reset();
    click(1); haptic();
    wakeLock(false);
    flashStatus('Пульт выключен');
  }
  sync();
}

// ---------------------------------------------------------------- MAN / HORN / PTT
function press(kind, src, down) {
  const set = state.holds[kind];
  const was = set.size > 0;
  if (down) {
    if (!state.power) { flashStatus('Сначала поверни OFF/VOL', true); return; }
    set.add(src);
  } else set.delete(src);
  const now = set.size > 0;
  if (now === was) return;
  if (now) {
    haptic();
    if (kind === 'man' && SIREN_MODES.has(state.mode)) state.alt = !state.alt;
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
bindHold($('mic'), 'ptt');

function stopAll() {
  if (!state.power) return;
  Object.values(state.holds).forEach((s) => s.clear());
  state.alt = false;
  state.mode = 3;
  store.set('mode', 3);
  engine.reset();
  click(); haptic();
  sync();
  flashStatus('СТОП — STANDBY');
}
function releaseAll() { Object.values(state.holds).forEach((s) => s.clear()); sync(); }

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
  else { engine.resume(); if (state.power) wakeLock(true); }
});

// ---------------------------------------------------------------- отрисовка
const volRot = $('volRot'), modeRot = $('modeRot');
function render() {
  dash.dataset.power = state.power ? 'on' : 'off';
  const va = state.power ? VOL_MIN + state.volume * (VOL_MAX - VOL_MIN) : VOL_OFF;
  volRot.style.transform = `rotate(${va}deg)`;
  modeRot.style.transform = `rotate(${MODE_ANG[state.mode]}deg)`;
  $('pwrLed').classList.toggle('on', state.power);
  $('keyMan').classList.toggle('down', held('man'));
  $('keyHorn').classList.toggle('down', held('horn'));
  $('mic').classList.toggle('down', held('ptt'));
  $('txLed').classList.toggle('on', state.power && held('ptt') && engine.micOn);

  let mode = 'ВЫКЛ';
  if (state.power) {
    const tone = currentTone();
    if (held('ptt') && engine.micOn) mode = 'PA · ЭФИР';
    else if (held('horn')) mode = 'AIR HORN';
    else if (tone) mode = TONE_NAME[tone];
    else if (held('man')) mode = 'MAN';
    else if (state.mode === 5) mode = state.radioName ? 'RADIO ♪' : 'RADIO · нет файла';
    else mode = MODES[state.mode];
  }
  $('roMode').textContent = mode;
}

// частота и индикатор микрофона
function frame() {
  requestAnimationFrame(frame);
  const hz = state.power && state.level > 0.02 && state.hz > 0 ? Math.round(state.hz) + ' Гц' : '';
  const ro = $('roHz');
  if (ro.textContent !== hz) ro.textContent = hz;
  if (engine.micAnalyser && $('settings').open) {
    const m = new Float32Array(engine.micAnalyser.fftSize);
    engine.micAnalyser.getFloatTimeDomainData(m);
    let mp = 0; for (const v of m) mp = Math.max(mp, Math.abs(v));
    $('micLevel').style.width = Math.min(100, mp * 160 * Math.pow(10, state.micDb / 40)) + '%';
  }
}
engine.onReport = (d) => { state.hz = d.f; state.level = d.level; };
requestAnimationFrame(frame);

// ---------------------------------------------------------------- статус, отклик
let statusTimer = 0;
const IDLE_HINT = () => state.power ? 'MAN — тон / ручной вой · HORN — ревун · тангента — громкая связь' : 'Поверни OFF/VOL, чтобы включить пульт.';
function flashStatus(text, warn = false) {
  const s = $('status');
  s.textContent = text;
  s.classList.toggle('warn', warn);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { s.classList.remove('warn'); s.textContent = IDLE_HINT(); }, 2500);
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

const segTimbre = $('segTimbre');
function renderTimbre() { for (const b of segTimbre.children) b.classList.toggle('on', b.dataset.v === state.timbre); }
segTimbre.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.timbre = b.dataset.v; store.set('timbre', state.timbre);
  engine.setTimbre(state.timbre === 'horn');
  renderTimbre();
});

const btnMic = $('btnMic');
function renderMic() {
  btnMic.textContent = engine.micOn ? 'Микрофон включён — выключить' : 'Включить микрофон';
  btnMic.classList.toggle('on', engine.micOn);
}
async function startMic(fromPtt) {
  try {
    await engine.start();
    await engine.enableMic();
    flashStatus(fromPtt ? 'Микрофон готов — держи тангенту и говори' : 'Микрофон включён');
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
  if (!engine.ready) { pendingRadio = { name, data }; state.radioName = name; radioInfo(`«${name}» — загрузится при включении.`); render(); return; }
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
engine.onReady = () => { if (pendingRadio) { const p = pendingRadio; pendingRadio = null; useRadio(p.name, p.data); } };
$('radioFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (f.size > 40 * 1024 * 1024) { radioInfo('Файл больше 40 МБ — выбери покороче.'); return; }
  const data = await f.arrayBuffer();
  DB.put('radio', { name: f.name, data }).catch(() => {});
  useRadio(f.name, data);
});
$('btnRadioClear').addEventListener('click', () => {
  engine.clearRadio(); state.radioName = null; pendingRadio = null;
  DB.del('radio').catch(() => {});
  radioInfo('Файл не выбран. Любой аудиофайл до 40 МБ — запоминается в телефоне.');
  sync();
});
DB.get('radio').then((r) => { if (r && r.data) useRadio(r.name, r.data); }).catch(() => {});

// ---------------------------------------------------------------- витой шнур тангенты
function drawCord() {
  const top = 0, bottom = 82, cx = 130;
  let d = `M${cx} ${top}`;
  const loops = 11, step = (bottom - top) / loops;
  for (let i = 0; i < loops; i++) {
    const y0 = top + i * step;
    d += ` C${cx + 22} ${y0 + step * 0.1}, ${cx + 22} ${y0 + step * 0.9}, ${cx} ${y0 + step}`;
    d += ` C${cx - 22} ${y0 + step * 1.05}, ${cx - 22} ${y0 + step * 0.2}, ${cx} ${y0 + step * 0.55}`;
  }
  d += ` L${cx} ${bottom + 6}`;
  $('cord').setAttribute('d', d);
  $('cordHi').setAttribute('d', d);
}
drawCord();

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

renderTimbre(); renderMic(); renderMicDb(); render();
$('status').textContent = IDLE_HINT();
setupOffline();
