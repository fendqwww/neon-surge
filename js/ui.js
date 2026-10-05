// DOM-интерфейс: экраны, HUD, карточки улучшений
import { WEAPONS, PASSIVES, CHARS, SHOP, THREAT, shopCost } from './data.js';
import { save, shopLvl } from './save.js';
import { icon } from './icons.js';
import { fmtTime, fmtNum } from './util.js';
import { drawShipIcon } from './sprites.js';

export const $ = (id) => document.getElementById(id);
const SCREENS = ['menu', 'hangar', 'shop', 'settings', 'levelup', 'chest', 'pause', 'over'];

export function show(id) {
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
}
export function hideScreens() { for (const s of SCREENS) $(s).classList.add('hidden'); }
export function visible(id) { return !$(id).classList.contains('hidden'); }

let toastT = null;
export function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove('show'), 1800);
}

let bannerT = null;
export function banner(text, color = '#36f1ff', dur = 2.2) {
  const el = $('banner');
  el.textContent = text;
  el.style.color = color;
  el.style.textShadow = `0 0 18px ${color}, 0 0 4px #fff`;
  el.classList.remove('show');
  void el.offsetWidth;
  el.style.animationDuration = dur + 's';
  el.classList.add('show');
  clearTimeout(bannerT);
  bannerT = setTimeout(() => el.classList.remove('show'), dur * 1000);
}

// ---------- описание вариантов выбора ----------
export function choiceInfo(c, g) {
  switch (c.type) {
    case 'evo': {
      const d = WEAPONS[c.w.id];
      return { ic: icon(c.w.id, '#ffd23d', 34), c: '#ffd23d', nm: d.evo.name, tag: 'ЭВОЛЮЦИЯ', tagCls: 'evo', ds: d.evo.desc, kind: 'Эволюция оружия', evo: true };
    }
    case 'wnew': {
      const d = WEAPONS[c.id];
      const e = WEAPONS[c.id].evo;
      return { ic: icon(c.id, d.color, 34), c: d.color, nm: d.name, tag: 'НОВОЕ', tagCls: 'new', ds: d.desc, kind: `Оружие · эволюция с «${PASSIVES[e.with].name}»` };
    }
    case 'wup': {
      const d = WEAPONS[c.w.id];
      return { ic: icon(c.w.id, d.color, 34), c: d.color, nm: d.name, tag: `УР ${c.w.lvl} → ${c.w.lvl + 1}`, tagCls: '', ds: d.up[c.w.lvl], kind: c.w.lvl + 1 === 5 ? 'Макс. уровень — откроет эволюцию' : 'Оружие' };
    }
    case 'pnew': case 'pup': {
      const d = PASSIVES[c.id];
      const l = (g.passives[c.id] || 0);
      const forW = Object.keys(WEAPONS).filter((id) => WEAPONS[id].evo.with === c.id).map((id) => WEAPONS[id].name);
      return {
        ic: icon(c.id, d.color, 34), c: d.color, nm: d.name,
        tag: l ? `УР ${l} → ${l + 1}` : 'НОВОЕ', tagCls: l ? '' : 'new',
        ds: d.desc, kind: `Модуль · эволюция: ${forW.join(', ')}`,
      };
    }
    case 'heal': return { ic: icon('heal', '#ff3d5a', 34), c: '#ff3d5a', nm: 'Ремкомплект', tag: '', tagCls: '', ds: 'Восстановить 40% здоровья', kind: 'Расходник' };
    case 'gold': return { ic: icon('gold', '#9ffcff', 34), c: '#9ffcff', nm: 'Кристаллы', tag: '', tagCls: '', ds: '+15 кристаллов', kind: 'Награда' };
    case 'crystals': return { ic: icon('crystals', '#9ffcff', 28), c: '#9ffcff', nm: `+${c.v} кристаллов`, ds: 'Валюта Арсенала' };
  }
  return { ic: '', c: '#fff', nm: '?', ds: '' };
}

let lockT = null;
export function renderLevelUp(g, choices, onPick, onReroll) {
  const box = $('cards');
  box.innerHTML = '';
  choices.forEach((c, i) => {
    const inf = choiceInfo(c, g);
    const el = document.createElement('button');
    el.className = 'card locked' + (inf.evo ? ' evo' : '');
    el.style.setProperty('--c', inf.c);
    el.innerHTML = `<span class="key">${i + 1}</span><div class="ic">${inf.ic}</div>
      <div class="body"><span class="tag ${inf.tagCls}">${inf.tag}</span><div class="nm">${inf.nm}</div><div class="ds">${inf.ds}</div></div>
      <div class="kind">${inf.kind || ''}</div>`;
    el.addEventListener('click', () => { if (!el.classList.contains('locked')) onPick(i); });
    box.appendChild(el);
  });
  // защита от случайного нажатия: карточки активируются через мгновение
  clearTimeout(lockT);
  lockT = setTimeout(() => box.querySelectorAll('.card').forEach((c) => c.classList.remove('locked')), 380);
  $('rerollN').textContent = g.rerolls;
  const rb = $('btnReroll');
  rb.disabled = g.rerolls <= 0;
  rb.onclick = () => { if (g.rerolls > 0) onReroll(); };
}

export function focusCard(idx) {
  const cards = $('cards').querySelectorAll('.card');
  cards.forEach((c, i) => c.classList.toggle('focus', i === idx));
}

export function renderChest(g, rewards) {
  const list = $('chestList');
  list.innerHTML = '';
  const anim = $('chestAnim');
  anim.classList.remove('open');
  void anim.offsetWidth;
  setTimeout(() => anim.classList.add('open'), 850);
  rewards.forEach((r, i) => {
    let inf;
    if (r.type === 'evo') inf = { ...choiceInfo({ type: 'evo', w: r.w }, g), ds: 'Эволюция! ' + WEAPONS[r.w.id].evo.desc };
    else if (r.type === 'wup') { const d = WEAPONS[r.w.id]; inf = { ic: icon(r.w.id, d.color, 28), c: d.color, nm: d.name, ds: `Уровень ${r.w.lvl}` }; }
    else if (r.type === 'pup') { const d = PASSIVES[r.id]; inf = { ic: icon(r.id, d.color, 28), c: d.color, nm: d.name, ds: `Уровень ${g.passives[r.id]}` }; }
    else inf = choiceInfo(r, g);
    const el = document.createElement('div');
    el.className = 'chest-item';
    el.style.setProperty('--c', inf.c);
    el.style.animationDelay = (0.9 + i * 0.12) + 's';
    el.innerHTML = `<div>${inf.ic}</div><div><div class="nm">${inf.nm}</div><div class="ds">${inf.ds}</div></div>`;
    list.appendChild(el);
  });
  const ok = $('btnChestOk');
  ok.disabled = true;
  setTimeout(() => { ok.disabled = false; }, 900 + rewards.length * 120);
}

// ---------- HUD ----------
const H = {};
export function initHud() {
  for (const id of ['xpFill', 'lvlText', 'hpFill', 'hpText', 'timer', 'kills', 'crys', 'loadout', 'bossbar', 'bossName', 'bossFill', 'ultRing', 'btnUlt', 'ultPc', 'ultPcFill', 'ultPcText', 'dashCd', 'threatTag', 'ultLabel']) H[id] = $(id);
  H.cache = {};
}

function set(key, val, fn) {
  if (H.cache[key] === val) return;
  H.cache[key] = val;
  fn(val);
}

export function hudReset(g) {
  H.cache = {};
  H.threatTag.textContent = g.threatLvl > 0 ? THREAT[g.threatLvl].name.toUpperCase() : '';
  H.ultLabel.textContent = 'УЛЬТА';
  bossBar(null);
}

export function updateHud(g) {
  const p = g.player;
  set('xp', Math.round((g.xp / g.need) * 200), (v) => { H.xpFill.style.transform = `scaleX(${v / 200})`; });
  set('lvl', g.level, (v) => { H.lvlText.textContent = 'УР ' + v; });
  set('hp', Math.ceil(p.hp) + '/' + Math.round(g.S.maxHp), () => {
    H.hpFill.style.transform = `scaleX(${Math.max(0, p.hp / g.S.maxHp)})`;
    H.hpText.textContent = Math.ceil(Math.max(0, p.hp)) + ' / ' + Math.round(g.S.maxHp);
  });
  const remain = g.runLength - g.t;
  set('time', Math.floor(g.t), () => {
    H.timer.textContent = remain > 0 ? fmtTime(remain) : '+' + fmtTime(-remain);
    H.timer.classList.toggle('final', remain <= 30);
  });
  set('kills', g.kills, (v) => { H.kills.textContent = fmtNum(v); });
  set('crys', g.crystals, (v) => { H.crys.textContent = v; });
  const sig = g.weapons.map((w) => w.id + w.lvl + (w.evo ? 'e' : '')).join() + '|' + g.passiveOrder.map((id) => id + g.passives[id]).join();
  set('loadout', sig, () => {
    let h = '';
    for (const w of g.weapons) {
      const d = WEAPONS[w.id];
      h += `<div class="slot${w.evo ? ' evo' : ''}">${icon(w.id, w.evo ? '#ffd23d' : d.color, 18)}<span class="lv">${w.evo ? '★' : w.lvl}</span></div>`;
    }
    h += '<div class="sep"></div>';
    for (const id of g.passiveOrder) {
      h += `<div class="slot">${icon(id, PASSIVES[id].color, 16)}<span class="lv">${g.passives[id]}</span></div>`;
    }
    H.loadout.innerHTML = h;
  });
  // ультимейт
  const active = g.ult.overdrive > 0 || g.ult.aegis > 0 || g.ult.stasis > 0 || g.holes.length > 0;
  const sv = active ? -1 : Math.floor(g.surge);
  set('surge', sv, (v) => {
    const ready = v >= 100;
    const deg = v < 0 ? 360 : v * 3.6;
    H.ultRing.style.background = `conic-gradient(${g.char.color} ${deg}deg, transparent ${deg}deg)`;
    H.btnUlt.classList.toggle('ready', ready);
    H.ultPcFill.style.transform = `scaleX(${v < 0 ? 1 : v / 100})`;
    H.ultPc.classList.toggle('ready', ready);
    H.ultPcText.textContent = v < 0 ? g.char.ultName.toUpperCase() + ' АКТИВНА' : ready ? 'E — ' + g.char.ultName.toUpperCase() + ' ГОТОВА' : 'E — ' + g.char.ultName.toUpperCase() + ' ' + v + '%';
  });
  set('dash', Math.ceil(Math.max(0, p.dashCd) / 1.5 * 20), (v) => { H.dashCd.style.transform = `scaleY(${v / 20})`; });
  if (g.boss) set('boss', Math.round(g.boss.hp / g.boss.maxHp * 300), (v) => { H.bossFill.style.transform = `scaleX(${Math.max(0, v / 300)})`; });
}

export function bossBar(e) {
  if (!e) { H.bossbar.classList.add('hidden'); return; }
  H.bossbar.classList.remove('hidden');
  H.bossName.textContent = e.name;
  H.bossbar.style.color = e.color;
  H.bossFill.style.transform = 'scaleX(1)';
  H.cache.boss = null;
}

// ---------- меню ----------
export function renderMenu() {
  const ch = CHARS[save.char];
  drawShipIcon($('menuShip'), save.char);
  $('menuShipName').textContent = ch.name;
  $('menuShipName').style.color = ch.color;
  $('menuShipUlt').textContent = 'Ульта: ' + ch.ultName + ' · ' + WEAPONS[ch.weapon].name;
  $('menuCrystals').textContent = save.crystals;
  const b = save.best;
  $('menuBest').textContent = b.time > 0 ? `Рекорд: ${fmtTime(b.time)} · ур. ${b.level}${save.wins ? ' · побед: ' + save.wins : ''}` : '';
  const t = THREAT[save.threat];
  $('thrName').textContent = t.name.toUpperCase();
  $('thrName').classList.toggle('hot', save.threat > 0);
  $('thrSub').textContent = save.threat > 0 ? `Враги сильнее · награда ×${t.reward}` : save.maxThreat > 0 ? 'Выберите уровень угрозы' : 'Победите Ядро, чтобы открыть Угрозу';
  $('thrPrev').disabled = save.threat <= 0;
  $('thrNext').disabled = save.threat >= save.maxThreat;
}

export function renderHangar(onAction) {
  const list = $('shipList');
  list.innerHTML = '';
  document.querySelectorAll('.crysLabel').forEach((e) => { e.textContent = save.crystals; });
  for (const [id, c] of Object.entries(CHARS)) {
    const owned = !!save.chars[id];
    const sel = save.char === id;
    const el = document.createElement('div');
    el.className = 'ship-card' + (sel ? ' sel' : '');
    el.style.setProperty('--c', c.color);
    el.innerHTML = `<canvas width="128" height="128"></canvas>
      <div class="info">
        <div class="nm">${c.name}</div>
        <div class="ds">${c.desc}</div>
        <div class="st">Старт: ${WEAPONS[c.weapon].name} · ${c.statText.join(' · ')}</div>
        <div class="ul"><b>${c.ultName}:</b> ${c.ultDesc}</div>
      </div>`;
    const btn = document.createElement('button');
    btn.className = 'btn small' + (owned && !sel ? ' primary' : '');
    if (sel) { btn.textContent = 'Выбран'; btn.disabled = true; }
    else if (owned) btn.textContent = 'Выбрать';
    else { btn.innerHTML = `Купить · ${c.cost} <span class="ico gem"></span>`; if (save.crystals < c.cost) btn.classList.add('dim'); }
    btn.addEventListener('click', () => onAction(id));
    el.querySelector('.info').appendChild(btn);
    list.appendChild(el);
    drawShipIcon(el.querySelector('canvas'), id);
  }
}

export function renderShop(onBuy) {
  const list = $('shopList');
  list.innerHTML = '';
  document.querySelectorAll('.crysLabel').forEach((e) => { e.textContent = save.crystals; });
  for (const it of SHOP) {
    const l = shopLvl(it.id);
    const maxed = l >= it.max;
    const cost = maxed ? 0 : shopCost(it, l);
    const el = document.createElement('div');
    el.className = 'shop-item';
    let pips = '';
    for (let i = 0; i < it.max; i++) pips += `<i class="${i < l ? 'on' : ''}"></i>`;
    el.innerHTML = `<div class="info"><div class="nm">${it.name}</div><div class="ds">${it.desc}</div><div class="pips">${pips}</div></div>`;
    const btn = document.createElement('button');
    btn.className = 'btn buy' + (maxed ? ' max' : '');
    if (maxed) { btn.textContent = 'МАКС'; btn.disabled = true; }
    else { btn.innerHTML = `${cost} <span class="ico gem"></span>`; btn.disabled = save.crystals < cost; }
    btn.addEventListener('click', () => onBuy(it, cost));
    el.appendChild(btn);
    list.appendChild(el);
  }
}

export function renderSettings() {
  const s = save.settings;
  $('setMusic').value = s.music;
  $('setSfx').value = s.sfx;
  $('setShake').checked = s.shake;
  $('setNums').checked = s.dmgNums;
  $('setQuality').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.q === s.quality));
}

export function buildSummary(g) {
  let h = '';
  for (const w of g.weapons) {
    const d = WEAPONS[w.id];
    h += `<div class="bi${w.evo ? ' evo' : ''}">${icon(w.id, w.evo ? '#ffd23d' : d.color, 18)}${w.evo ? d.evo.name : d.name} ${w.evo ? '★' : w.lvl}</div>`;
  }
  for (const id of g.passiveOrder) {
    const d = PASSIVES[id];
    h += `<div class="bi">${icon(id, d.color, 16)}${d.name} ${g.passives[id]}</div>`;
  }
  return h;
}

export function renderPause(g) {
  $('pauseBuild').innerHTML = buildSummary(g);
  const S = g.S;
  $('pauseStats').innerHTML = `
    <span>Урон: <b>+${Math.round((S.dmg - 1) * 100)}%</b></span>
    <span>Перезарядка: <b>−${Math.round((1 - S.cd) * 100)}%</b></span>
    <span>Зона: <b>+${Math.round((S.area - 1) * 100)}%</b></span>
    <span>Скорость: <b>+${Math.round((S.speed - 1) * 100)}%</b></span>
    <span>Броня: <b>${Math.round(S.armor * 100)}%</b></span>
    <span>Крит: <b>${Math.round(S.crit * 100)}%</b></span>
    <span>Регенерация: <b>${S.regen.toFixed(1)}/с</b></span>
    <span>Опыт: <b>+${Math.round((S.xp - 1) * 100)}%</b></span>`;
}

export function renderOver(g, reward, rec) {
  const win = g.result === 'win';
  const t = $('overTitle');
  t.textContent = win ? 'ПОБЕДА' : 'КОРАБЛЬ УНИЧТОЖЕН';
  t.classList.toggle('win', win);
  $('overSub').textContent = win ? 'Ядро Пустоты уничтожено. Неон спасён.' : `${g.char.name} · ${THREAT[g.threatLvl].name}`;
  const cell = (v, l, r) => `<div class="cell${r ? ' rec' : ''}"><b>${v}</b><span>${l}</span></div>`;
  $('overGrid').innerHTML =
    cell(fmtTime(g.t), 'Время', rec.time) + cell(g.level, 'Уровень', rec.level) +
    cell(fmtNum(g.kills), 'Убито', rec.kills) + cell(g.bossKills, 'Боссы');
  $('overReward').innerHTML = `+${reward} кристаллов<small>Потратьте их в Арсенале или Ангаре</small>`;
  const rows = g.weapons.map((w) => ({ w, d: g.dmgBy[w.id] || 0 })).sort((a, b) => b.d - a.d);
  const max = Math.max(1, ...rows.map((r) => r.d));
  $('dmgTable').innerHTML = rows.map(({ w, d }) => {
    const def = WEAPONS[w.id];
    const col = w.evo ? '#ffd23d' : def.color;
    return `<div class="dmg-row" style="--c:${col}"><span class="ic">${icon(w.id, col, 20)}</span><span>${w.evo ? def.evo.name : def.name}</span><b>${fmtNum(d)}</b><div class="bar"><i style="width:${(d / max) * 100}%"></i></div></div>`;
  }).join('');
}
