// Симуляция забега: игрок, прокачка, опыт, урон, дропы, ультимейты
import { TAU, clamp, rand, randi, chance, pick, weightedPick, shuffle, SpatialHash } from './util.js';
import { WEAPONS, PASSIVES, CHARS, THREAT, MAX_WEAPONS, MAX_PASSIVES, applyPassive, xpNeed, RUN_LENGTH } from './data.js';
import { save, shopLvl } from './save.js';
import { sfx, music } from './audio.js';
import { spawnPart, burst, spawnNum, addFx, clearFx } from './fx.js';
import { updateWeapons, updateShots } from './weapons.js';
import { updateEnemies, director, spawnEnemy } from './enemies.js';

const GEM_CAP = 340;

export class Game {
  constructor(charId, threatLvl, cb) {
    this.cb = cb;
    this.charId = charId;
    this.char = CHARS[charId];
    this.threatLvl = threatLvl;
    this.threat = THREAT[threatLvl];
    this.t = 0;
    this.over = false;
    this.result = null;
    this.endT = 0;
    this.timeScale = 1;
    this.slowT = 0;
    this.enemies = [];
    this.bullets = [];
    this.shots = [];
    this.waves = [];
    this.beams = [];
    this.holes = [];
    this.gems = [];
    this.pickups = [];
    this.grid = new SpatialHash(64, 4096);
    this.q = [];
    this.q2 = [];
    this.weapons = [];
    this.passives = {};
    this.passiveOrder = [];
    this.level = 1;
    this.xp = 0;
    this.need = xpNeed(1);
    this.pendingLevels = 0;
    this.pendingChests = 0;
    this.kills = 0;
    this.crystals = 0;
    this.bossKills = 0;
    this.eliteKills = 0;
    this.dmgBy = {};
    this.dmgTaken = {};
    this.lastHitBy = null;
    this.rerolls = 1 + shopLvl('reroll');
    this.revives = shopLvl('revive');
    this.surge = 0;
    this.ult = { overdrive: 0, aegis: 0, stasis: 0, tick: 0 };
    this.eTime = 1;
    this.spawnAcc = 0;
    this.evIdx = 0;
    this.warned = {};
    this.boss = null;
    this.shake = 0;
    this.hurtFlash = 0;
    this.whiteFlash = 0;
    this.viewW = 800; this.viewH = 600;
    this.spawnR = 600;
    this.overflowGem = null;
    this.uid = 0;
    this.quality = 1;
    this.noDmgTime = 0;

    const p = this.player = {
      x: 0, y: 0, vx: 0, vy: 0, r: 12, hp: 100, face: -Math.PI / 2,
      invuln: 1.5, dashT: 0, dashCd: 0, dashDx: 0, dashDy: 0, trail: [], moving: false, flash: 0,
    };
    this.computeStats();
    p.hp = this.S.maxHp;
    this.addWeapon(this.char.weapon);
  }

  // ---------- характеристики ----------
  computeStats() {
    const S = {
      dmg: 1, cd: 1, area: 1, amt: 0, speed: 1, magnet: 1, armor: 0, maxHp: 100,
      crit: 0.05, critMul: 2, xp: 1, regen: 0, greed: 1, surgeGain: 1,
    };
    const cs = this.char.stats;
    if (cs.maxHp) S.maxHp += cs.maxHp;
    if (cs.speed) S.speed += cs.speed;
    if (cs.armor) S.armor += cs.armor;
    if (cs.crit) S.crit += cs.crit;
    if (cs.dmg) S.dmg += cs.dmg;
    S.dmg += 0.05 * shopLvl('might');
    S.maxHp += 10 * shopLvl('hull');
    S.armor += 0.03 * shopLvl('armor');
    S.speed += 0.03 * shopLvl('speed');
    S.cd *= 1 - 0.03 * shopLvl('cooldown');
    S.magnet += 0.1 * shopLvl('magnet');
    S.regen += 0.15 * shopLvl('regen');
    S.xp += 0.05 * shopLvl('growth');
    S.greed += 0.1 * shopLvl('greed');
    S.surgeGain += 0.15 * shopLvl('surge');
    for (const id of this.passiveOrder) applyPassive(S, id, this.passives[id]);
    S.armor = Math.min(0.65, S.armor);
    S.cd = Math.max(0.35, S.cd);
    const prevMax = this.S ? this.S.maxHp : S.maxHp;
    this.S = S;
    if (this.player && S.maxHp > prevMax) this.player.hp += S.maxHp - prevMax;
    if (this.player) this.player.hp = Math.min(this.player.hp, S.maxHp);
    for (const w of this.weapons) this.computeWeapon(w);
  }

  computeWeapon(w) {
    const def = WEAPONS[w.id];
    const S = this.S;
    const b = w.evo ? def.evo.st : def.lv[w.lvl - 1];
    const s = Object.assign({}, b);
    s.dmg = b.dmg * S.dmg;
    if (b.cd != null) s.cd = b.cd * S.cd;
    if (def.usesAmt && b.amt != null) s.amt = b.amt + S.amt;
    if (b.r != null) s.r = b.r * S.area;
    if (b.blast != null) s.blast = b.blast * S.area;
    if (b.size != null) s.size = b.size * Math.sqrt(S.area);
    if (b.len != null) s.len = b.len * (0.6 + 0.4 * S.area);
    if (b.w != null) s.w = b.w * S.area;
    if (b.pull != null) s.pull = b.pull * S.area;
    if (b.range != null && w.id === 'disc') s.range = b.range * (0.7 + 0.3 * S.area);
    w.s = s;
  }

  addWeapon(id) {
    const slot = this.weapons.length;
    const w = { id, lvl: 1, evo: false, slot, cdT: 0.3 + slot * 0.15, ang: 0, blades: [], s: null };
    this.weapons.push(w);
    this.dmgBy[id] = this.dmgBy[id] || 0;
    this.computeWeapon(w);
    return w;
  }

  addPassive(id) {
    if (!this.passives[id]) { this.passives[id] = 0; this.passiveOrder.push(id); }
    this.passives[id]++;
    this.computeStats();
  }

  // ---------- выбор улучшений ----------
  evoReady() {
    return this.weapons.filter((w) => !w.evo && w.lvl >= 5 && this.passives[WEAPONS[w.id].evo.with]);
  }

  rollChoices(n = 3) {
    const out = [];
    const evos = shuffle(this.evoReady());
    if (evos.length) out.push({ type: 'evo', w: evos[0] });
    const pool = [];
    for (const w of this.weapons) if (!w.evo && w.lvl < 5) pool.push({ type: 'wup', w, wt: 1.25 });
    if (this.weapons.length < MAX_WEAPONS) {
      for (const id of Object.keys(WEAPONS)) {
        if (!this.weapons.some((w) => w.id === id)) pool.push({ type: 'wnew', id, wt: this.weapons.length < 3 ? 1.1 : 0.7 });
      }
    }
    for (const id of this.passiveOrder) if (this.passives[id] < PASSIVES[id].max) pool.push({ type: 'pup', id, wt: 1 });
    if (this.passiveOrder.length < MAX_PASSIVES) {
      for (const id of Object.keys(PASSIVES)) {
        if (this.passives[id] == null) {
          // пассивки, которые нужны для эволюции, выпадают чаще
          const needed = this.weapons.some((w) => !w.evo && WEAPONS[w.id].evo.with === id);
          pool.push({ type: 'pnew', id, wt: needed ? 1.3 : 0.75 });
        }
      }
    }
    while (out.length < n && pool.length) {
      const c = weightedPick(pool, (x) => x.wt);
      pool.splice(pool.indexOf(c), 1);
      out.push(c);
    }
    if (out.length < n) out.push({ type: 'heal' });
    if (out.length < n) out.push({ type: 'gold' });
    return out.slice(0, n);
  }

  applyChoice(c) {
    switch (c.type) {
      case 'evo':
        c.w.evo = true;
        this.computeWeapon(c.w);
        this.cb.banner('ЭВОЛЮЦИЯ: ' + WEAPONS[c.w.id].evo.name.toUpperCase(), '#ffd23d');
        this.whiteFlash = 0.6;
        break;
      case 'wup': c.w.lvl++; this.computeWeapon(c.w); break;
      case 'wnew': this.addWeapon(c.id); break;
      case 'pup': case 'pnew': this.addPassive(c.id); break;
      case 'heal': this.heal(this.S.maxHp * 0.4); break;
      case 'gold': this.crystals += 15; break;
    }
  }

  // улучшения из сундука
  openChest() {
    const rewards = [];
    const evos = shuffle(this.evoReady());
    if (evos.length) {
      const w = evos[0];
      w.evo = true; this.computeWeapon(w);
      rewards.push({ type: 'evo', w });
    }
    const roll = Math.random();
    const count = evos.length ? (roll < 0.7 ? 0 : 2) : roll < 0.55 ? 1 : roll < 0.88 ? 3 : 5;
    for (let i = 0; i < count; i++) {
      const pool = [];
      for (const w of this.weapons) if (!w.evo && w.lvl < 5) pool.push({ type: 'wup', w });
      for (const id of this.passiveOrder) if (this.passives[id] < PASSIVES[id].max) pool.push({ type: 'pup', id });
      if (!pool.length) break;
      const c = pick(pool);
      if (c.type === 'wup') c.w.lvl++, this.computeWeapon(c.w);
      else this.addPassive(c.id);
      rewards.push(c);
    }
    const gold = randi(8, 20);
    this.crystals += gold;
    rewards.push({ type: 'crystals', v: gold });
    return rewards;
  }

  // ---------- игровой цикл ----------
  update(rdt) {
    if (this.slowT > 0) { this.slowT -= rdt; this.timeScale = this.slowT > 0 ? 0.25 : 1; }
    const dt = rdt * this.timeScale;
    if (this.over) {
      this.endT -= rdt;
      this.shake = Math.max(0, this.shake - rdt * 30);
      return;
    }
    this.t += dt;
    this.numBudget = 3;
    const p = this.player, S = this.S;

    // ультимейты
    const u = this.ult;
    if (u.overdrive > 0) u.overdrive -= dt;
    if (u.aegis > 0) u.aegis -= dt;
    if (u.stasis > 0) u.stasis -= dt;
    this.eTime = u.stasis > 0 ? 0.15 : 1;

    this.updatePlayer(dt);

    // сетка врагов
    this.grid.clear();
    for (const e of this.enemies) if (!e.dead && !e.boss) this.grid.insert(e);

    director(this, dt);
    updateEnemies(this, dt);
    updateWeapons(this, dt);
    updateShots(this, dt);
    this.updateBullets(dt);
    this.updateHoles(dt);
    this.updatePickups(dt);
    if (u.aegis > 0) this.aegisTick(dt);

    // убрать мёртвых
    let j = 0;
    const en = this.enemies;
    for (let i = 0; i < en.length; i++) if (!en[i].dead) en[j++] = en[i];
    en.length = j;

    this.shake = Math.max(0, this.shake - dt * 30);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2.5);
    this.whiteFlash = Math.max(0, this.whiteFlash - dt * 2);
  }

  updatePlayer(dt) {
    const p = this.player, S = this.S;
    const inp = this.input;
    let mx = inp.mx, my = inp.my;
    const ml = Math.hypot(mx, my);
    p.moving = ml > 0.05;
    const speed = 185 * S.speed * (this.ult.stasis > 0 && this.char.ult === 'stasis' ? 1.3 : 1);

    if (p.dashCd > 0) p.dashCd -= dt;
    if (inp.dashQ) {
      inp.dashQ = false;
      if (p.dashCd <= 0 && p.dashT <= 0) {
        let dx = mx, dy = my;
        if (ml < 0.1) { dx = Math.cos(p.face); dy = Math.sin(p.face); }
        const l = Math.hypot(dx, dy) || 1;
        p.dashDx = dx / l; p.dashDy = dy / l;
        p.dashT = 0.17;
        p.dashCd = 1.5;
        p.invuln = Math.max(p.invuln, 0.32);
        sfx.dash();
        for (let i = 0; i < 12; i++) spawnPart(p.x, p.y, -p.dashDx * rand(50, 200) + rand(-60, 60), -p.dashDy * rand(50, 200) + rand(-60, 60), 0.4, 8, this.char.color);
      }
    }
    if (inp.surgeQ) { inp.surgeQ = false; this.activateUlt(); }

    if (p.dashT > 0) {
      p.dashT -= dt;
      p.vx = p.dashDx * speed * 3.6;
      p.vy = p.dashDy * speed * 3.6;
      p.trail.push(p.x, p.y, p.face);
      if (p.trail.length > 30) p.trail.splice(0, 3);
    } else {
      const k = 1 - Math.exp(-14 * dt);
      p.vx += (mx * speed - p.vx) * k;
      p.vy += (my * speed - p.vy) * k;
      if (p.trail.length) p.trail.splice(0, 3);
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.moving) {
      const ta = Math.atan2(my, mx);
      let d = ta - p.face;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      p.face += d * Math.min(1, 14 * dt);
      // выхлоп двигателя
      if (this.quality > 0 && Math.random() < 0.7) {
        const bx = p.x - Math.cos(p.face) * 9, by = p.y - Math.sin(p.face) * 9;
        spawnPart(bx, by, -Math.cos(p.face) * 80 + rand(-25, 25), -Math.sin(p.face) * 80 + rand(-25, 25), 0.28, 7, this.char.color, 4);
      }
    }
    if (p.invuln > 0) p.invuln -= dt;
    if (p.flash > 0) p.flash -= dt;
    if (S.regen > 0 && p.hp < S.maxHp) p.hp = Math.min(S.maxHp, p.hp + S.regen * dt);
    this.noDmgTime += dt;
  }

  activateUlt() {
    if (this.surge < 100) { sfx.deny(); return; }
    this.surge = 0;
    const p = this.player;
    const u = this.ult;
    sfx.surge();
    this.shake = Math.max(this.shake, 10);
    this.whiteFlash = 0.5;
    burst(p.x, p.y, this.char.color, 40, 420, 0.7, 12);
    addFx({ k: 'ring', x: p.x, y: p.y, r0: 10, r1: 320, dur: 0.5, t: 0, col: this.char.color, w: 8 });
    switch (this.char.ult) {
      case 'overdrive': u.overdrive = 6; break;
      case 'aegis': u.aegis = 5; p.invuln = Math.max(p.invuln, 5); break;
      case 'stasis': u.stasis = 6; break;
      case 'blackhole': {
        const tx = p.x + Math.cos(p.face) * 120, ty = p.y + Math.sin(p.face) * 120;
        this.holes.push({ x: tx, y: ty, t: 0, dur: 3.2, tick: 0 });
        break;
      }
    }
    this.cb.banner(this.char.ultName.toUpperCase() + '!', this.char.color);
  }

  aegisTick(dt) {
    const p = this.player, u = this.ult;
    u.tick -= dt;
    const R = 140 * this.S.area;
    const pulse = u.tick <= 0;
    if (pulse) u.tick = 0.2;
    this.grid.query(p.x, p.y, R + 40, this.q);
    const list = this.boss ? this.q.concat([this.boss]) : this.q;
    for (const e of list) {
      if (e.dead) continue;
      const dx = e.x - p.x, dy = e.y - p.y, d = Math.hypot(dx, dy) || 1;
      if (d < R + e.r) {
        if (!e.boss) { e.kx += dx / d * 900 * dt * 6; e.ky += dy / d * 900 * dt * 6; }
        if (pulse) this.damageEnemy(e, 22 * this.S.dmg * (1 + this.t / 240), null, 0, 0);
      }
    }
  }

  updateHoles(dt) {
    for (let i = this.holes.length - 1; i >= 0; i--) {
      const h = this.holes[i];
      h.t += dt;
      h.tick -= dt;
      const R = 430;
      const pulse = h.tick <= 0;
      if (pulse) h.tick = 0.25;
      for (const e of this.enemies) {
        if (e.dead) continue;
        const dx = h.x - e.x, dy = h.y - e.y, d = Math.hypot(dx, dy) || 1;
        if (d < R) {
          if (!e.boss) {
            const pull = (300 * (1 - d / R) + 90) * dt;
            const m = Math.min(pull, d);
            e.x += dx / d * m; e.y += dy / d * m;
          }
          if (pulse && d < 120) this.damageEnemy(e, 14 * this.S.dmg * (1 + this.t / 200), null, 0, 0);
        }
      }
      if (this.quality > 0) {
        const a = Math.random() * TAU, rr = rand(150, 380);
        spawnPart(h.x + Math.cos(a) * rr, h.y + Math.sin(a) * rr, -Math.cos(a) * rr * 1.6, -Math.sin(a) * rr * 1.6, 0.5, 8, '#b36bff', 0);
      }
      if (h.t >= h.dur) {
        const dmg = 320 * this.S.dmg * (1 + this.t / 150);
        for (const e of this.enemies) {
          if (e.dead) continue;
          const d = Math.hypot(e.x - h.x, e.y - h.y);
          if (d < 300 + e.r) this.damageEnemy(e, dmg, null, (e.x - h.x) / (d || 1) * 500, (e.y - h.y) / (d || 1) * 500);
        }
        burst(h.x, h.y, '#ff4d6d', 70, 700, 0.8, 14);
        burst(h.x, h.y, '#ffffff', 30, 400, 0.5, 10);
        addFx({ k: 'ring', x: h.x, y: h.y, r0: 20, r1: 320, dur: 0.45, t: 0, col: '#ff4d6d', w: 14 });
        addFx({ k: 'flash', x: h.x, y: h.y, r: 300, dur: 0.3, t: 0, col: '#ffffff' });
        this.shake = Math.max(this.shake, 18);
        sfx.boom(true);
        this.holes.splice(i, 1);
      }
    }
  }

  updateBullets(dt) {
    const p = this.player;
    const edt = dt * this.eTime;
    const b = this.bullets;
    let j = 0;
    for (let i = 0; i < b.length; i++) {
      const o = b[i];
      o.life -= edt;
      if (o.home > 0) {
        o.home -= edt;
        const a = Math.atan2(p.y - o.y, p.x - o.x);
        const sp = Math.hypot(o.vx, o.vy);
        const cur = Math.atan2(o.vy, o.vx);
        let d = a - cur;
        while (d > Math.PI) d -= TAU;
        while (d < -Math.PI) d += TAU;
        const na = cur + clamp(d, -2.2 * edt, 2.2 * edt);
        o.vx = Math.cos(na) * sp; o.vy = Math.sin(na) * sp;
      }
      if (o.acc) { o.vx *= 1 + o.acc * edt; o.vy *= 1 + o.acc * edt; }
      o.x += o.vx * edt; o.y += o.vy * edt;
      if (o.life <= 0) continue;
      const dx = o.x - p.x, dy = o.y - p.y;
      if (dx * dx + dy * dy < (o.r + p.r * 0.6) ** 2) {
        if (this.hurtPlayer(o.dmg, o.src)) continue;
        if (this.ult.aegis > 0) continue;
      }
      // эгида сжигает пули
      if (this.ult.aegis > 0 && dx * dx + dy * dy < (140 * this.S.area) ** 2) { spawnPart(o.x, o.y, 0, 0, 0.2, 8, '#ffd23d'); continue; }
      b[j++] = o;
    }
    b.length = j;
  }

  updatePickups(dt) {
    const p = this.player, S = this.S;
    const mR = 85 * S.magnet;
    const mR2 = mR * mR;
    // кристаллы опыта
    const g = this.gems;
    let j = 0;
    for (let i = 0; i < g.length; i++) {
      const o = g[i];
      const dx = p.x - o.x, dy = p.y - o.y;
      const d2 = dx * dx + dy * dy;
      if (!o.fly && d2 < mR2) o.fly = true;
      if (o.fly) {
        const d = Math.sqrt(d2) || 1;
        o.sp = Math.min(1400, (o.sp || 120) + 1800 * dt);
        o.x += dx / d * o.sp * dt;
        o.y += dy / d * o.sp * dt;
        if (d < p.r + 8) {
          this.addXp(o.v);
          sfx.gem();
          if (o === this.overflowGem) this.overflowGem = null;
          continue;
        }
      }
      g[j++] = o;
    }
    g.length = j;
    // прочие предметы
    const pk = this.pickups;
    for (let i = pk.length - 1; i >= 0; i--) {
      const o = pk[i];
      o.t += dt;
      const dx = p.x - o.x, dy = p.y - o.y;
      const d = Math.hypot(dx, dy) || 1;
      if (o.type !== 'chest' && !o.fly && d < mR) o.fly = true;
      if (o.fly) {
        o.sp = Math.min(1100, (o.sp || 100) + 1500 * dt);
        o.x += dx / d * o.sp * dt;
        o.y += dy / d * o.sp * dt;
      }
      if (d < p.r + (o.type === 'chest' ? 22 : 12)) {
        pk.splice(i, 1);
        this.collect(o);
      }
    }
  }

  collect(o) {
    const p = this.player;
    switch (o.type) {
      case 'heart':
        this.heal(Math.max(25, this.S.maxHp * 0.3));
        sfx.pickup();
        break;
      case 'magnet':
        for (const gm of this.gems) gm.fly = true;
        for (const pk of this.pickups) if (pk.type === 'crystal') pk.fly = true;
        sfx.pickup();
        this.cb.banner('МАГНИТ', '#5dffb0');
        break;
      case 'bomb': {
        sfx.boom(true);
        this.whiteFlash = 0.7;
        this.shake = Math.max(this.shake, 16);
        const dmg = 300 + this.t * 2;
        const hw = this.viewW / 2 + 40, hh = this.viewH / 2 + 40;
        for (const e of this.enemies) {
          if (e.dead) continue;
          if (Math.abs(e.x - p.x) < hw && Math.abs(e.y - p.y) < hh) this.damageEnemy(e, e.boss ? dmg * 0.5 : dmg, null, 0, 0);
        }
        this.bullets.length = 0;
        addFx({ k: 'ring', x: p.x, y: p.y, r0: 20, r1: 700, dur: 0.6, t: 0, col: '#ffe23b', w: 16 });
        break;
      }
      case 'chest':
        sfx.chest();
        this.pendingChests++;
        break;
      case 'crystal':
        this.crystals += o.v;
        sfx.pickup();
        break;
    }
  }

  heal(v) {
    const p = this.player;
    const before = p.hp;
    p.hp = Math.min(this.S.maxHp, p.hp + v);
    if (p.hp - before > 1) spawnNum(p.x, p.y - 16, p.hp - before, false, '#3dff9e');
  }

  addXp(v) {
    this.xp += v * this.S.xp;
    while (this.xp >= this.need) {
      this.xp -= this.need;
      this.level++;
      this.need = xpNeed(this.level);
      this.pendingLevels++;
    }
  }

  // ---------- урон ----------
  damageEnemy(e, dmg, w, kx, ky, critBonus = 0) {
    if (e.dead) return;
    if (this.ult.overdrive > 0) dmg *= 1.3;
    const crit = Math.random() < this.S.crit + critBonus;
    if (crit) dmg *= this.S.critMul;
    const real = Math.min(dmg, e.hp);
    e.hp -= dmg;
    e.flash = 0.07;
    if (w) this.dmgBy[w.id] = (this.dmgBy[w.id] || 0) + real;
    if (!e.boss && (kx || ky)) { const m = e.mass; e.kx += kx / m; e.ky += ky / m; }
    if (this.showNums && (crit || this.numBudget-- > 0)) spawnNum(e.x, e.y - e.r, dmg, crit);
    sfx.hit();
    if (e.hp <= 0) this.killEnemy(e);
  }

  killEnemy(e) {
    if (e.dead) return;
    e.dead = true;
    this.kills++;
    const S = this.S;
    if (this.ult.overdrive <= 0 && this.ult.aegis <= 0 && this.ult.stasis <= 0) {
      this.surge = Math.min(100, this.surge + (e.boss ? 50 : e.elite ? 14 : 0.85) * S.surgeGain);
    }
    const n = this.quality > 0 ? (e.boss ? 120 : e.elite ? 40 : 10) : (e.boss ? 60 : e.elite ? 20 : 4);
    burst(e.x, e.y, e.color, n, e.boss ? 600 : e.elite ? 340 : 220, e.boss ? 1.2 : 0.55, e.boss ? 16 : 10);
    if (!e.boss) sfx.kill();

    if (e.boss) {
      this.onBossDeath(e);
      return;
    }
    // особые смерти
    if (e.type === 'splitter') {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + Math.random();
        const s = spawnEnemy(this, 'swarm', e.x + Math.cos(a) * 10, e.y + Math.sin(a) * 10, { noXpScale: true });
        if (s) { s.kx = Math.cos(a) * 260; s.ky = Math.sin(a) * 260; }
      }
    }
    if (e.type === 'bomber') this.explodeBomber(e, false);

    // опыт
    this.dropGem(e.x, e.y, e.xp);
    if (e.elite) {
      this.eliteKills++;
      this.pickups.push({ type: 'chest', x: e.x, y: e.y, t: 0 });
      for (let i = 0; i < 4; i++) this.pickups.push({ type: 'crystal', x: e.x + rand(-25, 25), y: e.y + rand(-25, 25), t: 0, v: 1 });
      this.shake = Math.max(this.shake, 8);
      sfx.boom(true);
      return;
    }
    const luck = 1 + 0.02 * (this.passives.focus || 0);
    const r = Math.random();
    if (r < 0.012 * luck) this.pickups.push({ type: 'crystal', x: e.x, y: e.y, t: 0, v: 1 });
    else if (r < 0.012 * luck + 0.0045) this.pickups.push({ type: 'heart', x: e.x, y: e.y, t: 0 });
    else if (r < 0.012 * luck + 0.0045 + 0.0016) this.pickups.push({ type: 'magnet', x: e.x, y: e.y, t: 0 });
    else if (r < 0.012 * luck + 0.0045 + 0.0016 + 0.0014) this.pickups.push({ type: 'bomb', x: e.x, y: e.y, t: 0 });
  }

  explodeBomber(e, self) {
    const R = 85;
    addFx({ k: 'ring', x: e.x, y: e.y, r0: 6, r1: R, dur: 0.3, t: 0, col: '#ffe23b', w: 6 });
    addFx({ k: 'flash', x: e.x, y: e.y, r: R, dur: 0.2, t: 0, col: '#ffe23b' });
    burst(e.x, e.y, '#ffe23b', this.quality > 0 ? 18 : 8, 300, 0.45, 11);
    sfx.boom(false);
    this.shake = Math.max(this.shake, 4);
    const p = this.player;
    if (self && Math.hypot(p.x - e.x, p.y - e.y) < R + p.r) this.hurtPlayer(e.dmg, e.name);
    // цепная реакция: взрыв ранит других врагов
    this.grid.query(e.x, e.y, R + 30, this.q2);
    const list = this.q2.slice();
    for (const o of list) {
      if (o === e || o.dead) continue;
      const d = Math.hypot(o.x - e.x, o.y - e.y);
      if (d < R + o.r) this.damageEnemy(o, 40 + this.t * 0.25, null, (o.x - e.x) / (d || 1) * 300, (o.y - e.y) / (d || 1) * 300);
    }
  }

  onBossDeath(e) {
    this.bossKills++;
    this.boss = null;
    this.cb.boss(null);
    this.shake = 26;
    this.whiteFlash = 1;
    this.slowT = 1.2;
    sfx.boom(true);
    burst(e.x, e.y, '#ffffff', 60, 700, 1.0, 14);
    addFx({ k: 'ring', x: e.x, y: e.y, r0: 20, r1: 600, dur: 0.8, t: 0, col: e.color, w: 18 });
    this.bullets.length = 0;
    if (e.type === 'core') {
      this.finish('win');
      return;
    }
    music.setMode('game');
    this.cb.banner(e.name + ' ПОВЕРЖЕН', e.color);
    this.pickups.push({ type: 'chest', x: e.x, y: e.y, t: 0 });
    this.pickups.push({ type: 'heart', x: e.x + 30, y: e.y, t: 0 });
    for (let i = 0; i < 12; i++) this.pickups.push({ type: 'crystal', x: e.x + rand(-60, 60), y: e.y + rand(-60, 60), t: 0, v: 1 });
    for (let i = 0; i < 24; i++) this.dropGem(e.x + rand(-70, 70), e.y + rand(-70, 70), 8);
  }

  dropGem(x, y, v) {
    if (this.gems.length >= GEM_CAP) {
      if (this.overflowGem) { this.overflowGem.v += v; this.overflowGem.tier = 3; return; }
      const o = { x, y, v, tier: 3, fly: false };
      this.overflowGem = o;
      this.gems.push(o);
      return;
    }
    const tier = v >= 50 ? 3 : v >= 10 ? 2 : v >= 3 ? 1 : 0;
    this.gems.push({ x, y, v, tier, fly: false });
  }

  hurtPlayer(dmg, src) {
    const p = this.player;
    if (p.invuln > 0 || this.ult.aegis > 0 || this.over) return false;
    const real = dmg * (1 - this.S.armor);
    this.lastHitBy = src || '?';
    this.dmgTaken[this.lastHitBy] = (this.dmgTaken[this.lastHitBy] || 0) + real;
    p.hp -= real;
    p.invuln = 0.75;
    p.flash = 0.15;
    this.noDmgTime = 0;
    this.hurtFlash = Math.min(1, 0.45 + real / 40);
    this.shake = Math.max(this.shake, 9);
    sfx.hurt();
    burst(p.x, p.y, '#ff3d5a', 14, 260, 0.4, 9);
    spawnNum(p.x, p.y - 18, real, false, '#ff3d5a');
    if (p.hp <= 0) {
      if (this.revives > 0) {
        this.revives--;
        p.hp = this.S.maxHp * 0.6;
        p.invuln = 3;
        this.whiteFlash = 1;
        this.shake = 20;
        sfx.surge();
        this.cb.banner('ФЕНИКС: ВОЗРОЖДЕНИЕ', '#ff8a1f');
        this.bullets.length = 0;
        for (const e of this.enemies) {
          if (e.dead) continue;
          const dx = e.x - p.x, dy = e.y - p.y, d = Math.hypot(dx, dy) || 1;
          if (d < 400) { if (!e.boss) this.damageEnemy(e, 9999, null, dx / d * 600, dy / d * 600); }
        }
        addFx({ k: 'ring', x: p.x, y: p.y, r0: 10, r1: 420, dur: 0.6, t: 0, col: '#ff8a1f', w: 18 });
      } else {
        p.hp = 0;
        this.finish('dead');
      }
    }
    return true;
  }

  finish(result) {
    if (this.over) return;
    this.over = true;
    this.result = result;
    this.endT = result === 'win' ? 2.6 : 2.0;
    this.slowT = 0;
    this.timeScale = 1;
    const p = this.player;
    if (result === 'dead') {
      sfx.lose();
      burst(p.x, p.y, this.char.color, 80, 500, 1.2, 14);
      burst(p.x, p.y, '#ffffff', 40, 300, 0.8, 10);
      addFx({ k: 'ring', x: p.x, y: p.y, r0: 10, r1: 300, dur: 0.7, t: 0, col: '#ff3d5a', w: 12 });
      this.shake = 24;
      music.setMode('off');
    } else {
      sfx.win();
      this.whiteFlash = 1.2;
      music.setMode('menu');
      // все враги рассыпаются
      for (const e of this.enemies) { if (!e.dead) { e.dead = true; burst(e.x, e.y, e.color, 4, 200, 0.6, 9); } }
      this.bullets.length = 0;
    }
  }

  // Награда кристаллами по итогам забега
  reward() {
    const win = this.result === 'win';
    const base = this.crystals + Math.floor(this.kills / 35) + Math.floor(this.t / 20) + this.bossKills * 25 + (win ? 150 : 0);
    return Math.round(base * this.S.greed * this.threat.reward);
  }

  get minutes() { return this.t / 60; }
  get runLength() { return RUN_LENGTH; }
}

export function resetWorldFx() { clearFx(); }
