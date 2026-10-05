// Точка входа: цикл, состояния, связка UI ↔ игра
import { Game } from './game.js';
import { Renderer } from './render.js';
import { input, initInput, pollInput, resetInput, releaseJoy } from './input.js';
import { initAudio, setVolumes, sfx, music, suspendAudio } from './audio.js';
import { save, loadSave, storeSave, resetSave, shopLvl } from './save.js';
import { CHARS, THREAT } from './data.js';
import { updateParts, updateNums, updateFx, clearFx, parts } from './fx.js';
import {
  $, show, hideScreens, toast, banner, renderLevelUp, focusCard, renderChest, initHud, hudReset, updateHud,
  bossBar, renderMenu, renderHangar, renderShop, renderSettings, renderPause, renderOver,
} from './ui.js';

const canvas = $('game');
const R = new Renderer(canvas);
let state = 'menu';
let game = null;
let quality = 1;
let lastT = performance.now();
let choices = null;
let focusIdx = -1;
let settingsReturn = 'menu';
let tutorialT = 0;
const perf = { acc: 0, n: 0, slow: 0 };

function qualityLevel() {
  const q = save.settings.quality;
  if (q === 'low') return 0;
  if (q === 'high') return 1;
  return quality;
}

function applyQuality() {
  const q = qualityLevel();
  R.resize(q);
  parts.limit = q > 0 ? parts.max : 700;
  if (game) { game.quality = q; syncView(); }
}

function syncView() {
  if (!game) return;
  game.viewW = R.viewW; game.viewH = R.viewH;
  game.hw = R.viewW / 2; game.hh = R.viewH / 2;
  game.spawnR = Math.hypot(game.hw, game.hh) + 40;
}

function onGesture() {
  initAudio();
  setVolumes(save.settings.music, save.settings.sfx);
  music.ensure();
}

// ---------- забег ----------
function startRun() {
  clearFx();
  game = new Game(save.char, save.threat, {
    banner: (t, c, d) => banner(t, c, d),
    boss: (e) => bossBar(e),
  });
  game.input = input;
  game.showNums = save.settings.dmgNums;
  game.quality = qualityLevel();
  syncView();
  R.cam.x = 0; R.cam.y = 0;
  hudReset(game);
  hideScreens();
  $('hud').classList.remove('hidden');
  resetInput();
  input.enabled = true;
  state = 'playing';
  music.setMode('game');
  save.runs++;
  storeSave();
  if (!save.seenTutorial) {
    const tut = $('tutorial');
    tut.innerHTML = input.touchMode
      ? 'Води пальцем по экрану — корабль летит. <b>Оружие стреляет само.</b><br>Собирай кристаллы опыта, жми <b>РЫВОК</b>, чтобы уворачиваться.'
      : '<b>WASD</b> — движение. <b>Оружие стреляет само.</b><br>Собирай кристаллы опыта. <b>ПРОБЕЛ</b> — рывок, <b>E</b> — ультимейт.';
    tut.classList.remove('hidden');
    tutorialT = 9;
  }
}

function resumePlay() {
  hideScreens();
  state = 'playing';
  input.enabled = true;
  lastT = performance.now();
}

function nextModal() {
  if (!game || game.over) return resumePlay();
  if (game.pendingChests > 0) return openChest();
  if (game.pendingLevels > 0) return openLevelUp();
  resumePlay();
}

function openLevelUp() {
  game.pendingLevels--;
  state = 'levelup';
  input.enabled = false;
  resetInput();
  choices = game.rollChoices(3);
  focusIdx = -1;
  sfx.level();
  renderLevelUp(game, choices, pickChoice, reroll);
  show('levelup');
}

function pickChoice(i) {
  if (state !== 'levelup' || !choices || !choices[i]) return;
  game.applyChoice(choices[i]);
  choices = null;
  sfx.select();
  nextModal();
}

function reroll() {
  if (game.rerolls <= 0) return;
  game.rerolls--;
  sfx.click();
  choices = game.rollChoices(3);
  focusIdx = -1;
  renderLevelUp(game, choices, pickChoice, reroll);
}

function openChest() {
  game.pendingChests--;
  state = 'chest';
  input.enabled = false;
  resetInput();
  const rewards = game.openChest();
  sfx.chest();
  renderChest(game, rewards);
  show('chest');
}

function pause() {
  if (state !== 'playing' || !game || game.over) return;
  state = 'paused';
  input.enabled = false;
  resetInput();
  renderPause(game);
  show('pause');
}

function endRun() {
  state = 'over';
  input.enabled = false;
  resetInput();
  const g = game;
  const reward = g.reward();
  save.crystals += reward;
  const rec = {
    time: g.t > save.best.time,
    level: g.level > save.best.level,
    kills: g.kills > save.best.kills,
  };
  if (rec.time) save.best.time = Math.floor(g.t);
  if (rec.level) save.best.level = g.level;
  if (rec.kills) save.best.kills = g.kills;
  save.totalKills += g.kills;
  let unlocked = false;
  if (g.result === 'win') {
    save.wins++;
    if (g.threatLvl === save.maxThreat && save.maxThreat < THREAT.length - 1) { save.maxThreat++; unlocked = true; }
  }
  save.seenTutorial = true;
  storeSave();
  renderOver(g, reward, rec);
  $('hud').classList.add('hidden');
  $('tutorial').classList.add('hidden');
  show('over');
  music.setMode('menu');
  if (unlocked) setTimeout(() => toast('Открыт новый уровень: ' + THREAT[save.maxThreat].name), 600);
}

function toMenu() {
  state = 'menu';
  game = null;
  clearFx();
  $('hud').classList.add('hidden');
  renderMenu();
  show('menu');
  music.setMode('menu');
}

// ---------- цикл ----------
function loop(now) {
  requestAnimationFrame(loop);
  let dt = (now - lastT) / 1000;
  lastT = now;
  if (!(dt > 0)) dt = 0.001;
  if (dt > 0.1) dt = 0.1;

  if (!game) {
    R.drawMenu(dt);
    pollMenuPad();
    return;
  }

  if (state === 'playing') {
    pollInput();
    if (input.pauseQ) { input.pauseQ = false; pause(); }
    const steps = dt > 0.026 ? 2 : 1;
    for (let i = 0; i < steps; i++) game.update(dt / steps);
    const wdt = dt * game.timeScale;
    updateParts(wdt);
    updateNums(wdt);
    updateFx(wdt);
    if (game.over) {
      if (game.endT <= 0) endRun();
    } else if (game.pendingChests > 0) openChest();
    else if (game.pendingLevels > 0) openLevelUp();
    updateHud(game);
    if (tutorialT > 0) {
      tutorialT -= dt;
      if (tutorialT <= 0 || game.t > 12) { tutorialT = 0; $('tutorial').classList.add('hidden'); }
    }
    trackPerf(dt);
  } else {
    pollMenuPad();
  }

  // экранные оверлеи
  if (game) {
    const p = game.player;
    const low = p.hp / game.S.maxHp < 0.3 && !game.over ? 0.25 + 0.15 * Math.sin(now / 160) : 0;
    $('hurt').style.opacity = Math.max(game.hurtFlash, low).toFixed(3);
    $('flash').style.opacity = Math.min(0.85, game.whiteFlash).toFixed(3);
    const tint = $('tint');
    const u = game.ult;
    if (u.stasis > 0) { tint.style.background = 'rgba(60,120,255,0.22)'; tint.style.opacity = 1; }
    else if (u.overdrive > 0) { tint.style.background = 'rgba(54,241,255,0.12)'; tint.style.opacity = 1; }
    else if (u.aegis > 0) { tint.style.background = 'rgba(255,210,61,0.10)'; tint.style.opacity = 1; }
    else tint.style.opacity = 0;
  }
  R.draw(game, state === 'playing' ? dt : dt * 0.25, save.settings);
}

function trackPerf(dt) {
  if (save.settings.quality !== 'auto' || quality === 0) return;
  perf.acc += dt; perf.n++;
  if (perf.acc >= 2) {
    const avg = perf.acc / perf.n;
    perf.slow = avg > 0.024 ? perf.slow + 1 : 0;
    perf.acc = 0; perf.n = 0;
    if (perf.slow >= 2) {
      quality = 0;
      applyQuality();
    }
  }
}

// ---------- клавиатура и геймпад в меню ----------
const padPrev = {};
function pollMenuPad() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : null;
  if (!pads) return;
  let p = null;
  for (const x of pads) if (x && x.connected) { p = x; break; }
  if (!p) return;
  const btn = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
  const cur = {
    a: btn(0), b: btn(1), y: btn(3), start: btn(9),
    left: btn(14) || (p.axes[0] || 0) < -0.6, right: btn(15) || (p.axes[0] || 0) > 0.6,
    up: btn(12) || (p.axes[1] || 0) < -0.6, down: btn(13) || (p.axes[1] || 0) > 0.6,
  };
  const press = (k) => cur[k] && !padPrev[k];
  if (state === 'levelup') {
    if (press('left') || press('up')) moveFocus(-1);
    if (press('right') || press('down')) moveFocus(1);
    if (press('a') && focusIdx >= 0) pickChoice(focusIdx);
    if (press('y')) reroll();
  } else if (state === 'chest') {
    if (press('a') && !$('btnChestOk').disabled) $('btnChestOk').click();
  } else if (state === 'paused') {
    if (press('start') || press('b')) resumePlay();
  } else if (state === 'menu') {
    if (press('a') || press('start')) $('btnPlay').click();
  } else if (state === 'over') {
    if (press('a')) $('btnAgain').click();
    if (press('b')) $('btnMenu').click();
  }
  Object.assign(padPrev, cur);
}

function moveFocus(d) {
  if (!choices) return;
  focusIdx = focusIdx < 0 ? 0 : (focusIdx + d + choices.length) % choices.length;
  focusCard(focusIdx);
  sfx.click();
}

window.addEventListener('keydown', (e) => {
  if (state === 'levelup') {
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= (choices ? choices.length : 0)) { pickChoice(n - 1); return; }
    if (e.code === 'ArrowLeft' || e.code === 'ArrowUp' || e.code === 'KeyA' || e.code === 'KeyW') moveFocus(-1);
    if (e.code === 'ArrowRight' || e.code === 'ArrowDown' || e.code === 'KeyD' || e.code === 'KeyS') moveFocus(1);
    if ((e.code === 'Enter' || e.code === 'Space') && focusIdx >= 0) { e.preventDefault(); pickChoice(focusIdx); }
    if (e.code === 'KeyR') reroll();
  } else if (state === 'chest') {
    if ((e.code === 'Enter' || e.code === 'Space') && !$('btnChestOk').disabled) { e.preventDefault(); $('btnChestOk').click(); }
  } else if (state === 'paused') {
    if (e.code === 'Escape' || e.code === 'KeyP') resumePlay();
  } else if (state === 'menu') {
    if (e.code === 'Enter' && $('menu') && !$('menu').classList.contains('hidden')) $('btnPlay').click();
  } else if (state === 'over') {
    if (e.code === 'Enter') $('btnAgain').click();
  }
});

// ---------- кнопки ----------
function wire() {
  const click = (id, fn) => $(id).addEventListener('click', (e) => { onGesture(); fn(e); });
  click('btnPlay', () => { sfx.select(); startRun(); });
  click('btnHangar', () => { sfx.click(); renderHangar(hangarAction); show('hangar'); });
  click('shipPick', () => { sfx.click(); renderHangar(hangarAction); show('hangar'); });
  click('btnShop', () => { sfx.click(); renderShop(buy); show('shop'); });
  click('btnSettings', () => { sfx.click(); settingsReturn = 'menu'; renderSettings(); show('settings'); });
  click('thrPrev', () => { if (save.threat > 0) { save.threat--; storeSave(); sfx.click(); renderMenu(); } });
  click('thrNext', () => { if (save.threat < save.maxThreat) { save.threat++; storeSave(); sfx.click(); renderMenu(); } });
  document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => {
    sfx.click();
    if (settingsReturn === 'pause' && state === 'paused') { settingsReturn = 'menu'; renderPause(game); show('pause'); return; }
    renderMenu(); show('menu');
  }));

  click('btnPause', () => { pause(); });
  $('btnDash').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); input.dashQ = true; });
  $('btnUlt').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); input.surgeQ = true; });
  click('btnResume', () => { sfx.click(); resumePlay(); });
  click('btnPauseSettings', () => { sfx.click(); settingsReturn = 'pause'; renderSettings(); show('settings'); });
  click('btnQuit', () => {
    if (!game) return;
    game.over = true; game.result = 'quit';
    endRun();
  });
  click('btnChestOk', () => { sfx.click(); nextModal(); });
  click('btnAgain', () => { sfx.select(); startRun(); });
  click('btnMenu', () => { sfx.click(); toMenu(); });

  // настройки
  $('setMusic').addEventListener('input', (e) => { save.settings.music = +e.target.value; setVolumes(save.settings.music, save.settings.sfx); storeSave(); });
  $('setSfx').addEventListener('input', (e) => { save.settings.sfx = +e.target.value; setVolumes(save.settings.music, save.settings.sfx); storeSave(); });
  $('setSfx').addEventListener('change', () => sfx.pickup());
  $('setShake').addEventListener('change', (e) => { save.settings.shake = e.target.checked; storeSave(); });
  $('setNums').addEventListener('change', (e) => { save.settings.dmgNums = e.target.checked; if (game) game.showNums = e.target.checked; storeSave(); });
  $('setQuality').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    save.settings.quality = b.dataset.q;
    if (b.dataset.q === 'auto') quality = 1;
    storeSave(); renderSettings(); applyQuality(); sfx.click();
  }));
  click('btnReset', () => {
    if (confirm('Сбросить весь прогресс? Кристаллы, корабли и улучшения будут потеряны.')) {
      resetSave(); renderSettings(); toast('Прогресс сброшен');
    }
  });
}

function hangarAction(id) {
  const c = CHARS[id];
  if (save.chars[id]) {
    save.char = id; sfx.select();
  } else if (save.crystals >= c.cost) {
    save.crystals -= c.cost; save.chars[id] = true; save.char = id; sfx.buy();
    toast(c.name + ' в строю!');
  } else {
    sfx.deny(); toast(`Нужно ещё ${c.cost - save.crystals} кристаллов`); return;
  }
  storeSave();
  renderHangar(hangarAction);
}

function buy(it, cost) {
  if (shopLvl(it.id) >= it.max) return;
  if (save.crystals < cost) { sfx.deny(); toast(`Нужно ещё ${cost - save.crystals} кристаллов`); return; }
  save.crystals -= cost;
  save.shop[it.id] = shopLvl(it.id) + 1;
  storeSave();
  sfx.buy();
  renderShop(buy);
}

// ---------- старт ----------
function boot() {
  loadSave();
  setVolumes(save.settings.music, save.settings.sfx);
  applyQuality();
  initHud();
  initInput(canvas, onGesture);
  // iOS разрешает запуск звука только из touchend/click
  document.addEventListener('touchend', onGesture, { passive: true });
  document.addEventListener('click', onGesture);
  wire();
  renderMenu();
  show('menu');
  music.setMode('menu');

  const ua = navigator.userAgent;
  const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches;
  if (iOS && !standalone) $('iosHint').classList.remove('hidden');
  if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
    if (matchMedia('(pointer: coarse)').matches) { input.touchMode = true; document.body.classList.add('touch'); }
  }

  let rt = null;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(applyQuality, 80); };
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { pause(); releaseJoy(); suspendAudio(true); }
    else { suspendAudio(false); lastT = performance.now(); }
  });
  window.addEventListener('blur', () => pause());

  requestAnimationFrame((t) => { lastT = t; loop(t); });

  // хук для автотестов
  window.__ns = {
    get game() { return game; },
    get state() { return state; },
    get choices() { return choices; },
    pick: (i) => pickChoice(i),
    chestOk: () => nextModal(),
    start: () => startRun(),
  };
}

boot();
