// Враги: ИИ, спавн-директор, события волн, боссы
import { TAU, rand, randi, clamp, weightedPick, angDiff } from './util.js';
import { ENEMIES, BOSSES, EVENTS, RUN_LENGTH, spawnMix } from './data.js';
import { sfx, music } from './audio.js';
import { burst, spawnPart, addFx } from './fx.js';

const MAX_BULLETS = 420;

function mults(g) {
  const m = g.t / 60;
  const T = g.threat;
  return {
    hp: (1 + 0.15 * m + 0.07 * m * m) * T.hp,
    spd: (1 + 0.03 * m) * T.spd,
    dmg: (1 + 0.15 * m) * T.dmg,
  };
}

export function spawnEnemy(g, type, x, y, opts = {}) {
  const d = ENEMIES[type];
  if (!d) return null;
  const M = mults(g);
  const elite = !!opts.elite;
  const hp = d.hp * M.hp * (elite ? 11 : 1);
  const e = {
    id: ++g.uid, type, name: d.name, x, y, vx: 0, vy: 0, kx: 0, ky: 0,
    r: d.r * (elite ? 1.45 : 1), baseR: d.r,
    hp, maxHp: hp,
    spd: d.spd * M.spd * rand(0.9, 1.1) * (opts.rush ? 1.2 : 1) * (elite ? 0.9 : 1),
    dmg: d.dmg * M.dmg * (elite ? 1.25 : 1),
    xp: d.xp * (elite ? 12 : 1),
    color: elite ? '#ffd23d' : d.color, baseColor: d.color,
    mass: d.mass * (elite ? 5 : 1),
    elite, boss: false, dead: false,
    t: 0, st: 0, state: 0, cd: rand(0.5, 2), flash: 0, slowT: 0,
    ang: Math.atan2(g.player.y - y, g.player.x - x), rot: Math.random() * TAU,
    hcd: new Float32Array(8), qs: 0, tx: 0, ty: 0,
  };
  g.enemies.push(e);
  return e;
}

// точка сразу за краем экрана (прямоугольник обзора + запас) в направлении a
function ringPos(g, biasMove) {
  const p = g.player;
  let a = Math.random() * TAU;
  if (biasMove && (Math.abs(p.vx) + Math.abs(p.vy) > 20) && Math.random() < 0.55) {
    a = Math.atan2(p.vy, p.vx) + rand(-1.0, 1.0);
  }
  const m = 50 + rand(0, 50);
  const hw = (g.hw || 400) + m, hh = (g.hh || 300) + m;
  const c = Math.cos(a), s = Math.sin(a);
  const t = Math.min(hw / (Math.abs(c) || 1e-6), hh / (Math.abs(s) || 1e-6));
  return [p.x + c * t, p.y + s * t, a];
}

export function director(g, dt) {
  const t = g.t;
  // предупреждение о боссе
  for (let i = g.evIdx; i < EVENTS.length; i++) {
    const ev = EVENTS[i];
    if (ev.t - t > 5) break;
    if (ev.k === 'boss' && !g.warned[i] && !g.boss) {
      g.warned[i] = true;
      g.cb.banner('⚠ ПРИБЛИЖАЕТСЯ ' + BOSSES[ev.b].name, BOSSES[ev.b].color, 4);
      sfx.warn();
    }
  }
  // следующий босс ждёт, пока жив текущий
  while (g.evIdx < EVENTS.length && EVENTS[g.evIdx].t <= t) {
    const ev = EVENTS[g.evIdx];
    if (ev.k === 'boss' && g.boss) break;
    g.evIdx++;
    runEvent(g, ev);
  }

  const T = g.threat;
  let rate = (1.5 + Math.pow(Math.min(t, RUN_LENGTH) / RUN_LENGTH, 1.2) * 10.5) * T.rate;
  if (g.boss) rate *= g.boss.type === 'core' ? 0.3 : 0.45;
  if (t > RUN_LENGTH) rate *= 1.25;
  const maxAlive = Math.min(g.quality > 0 ? 420 : 300, 60 + t * 0.7);
  g.spawnAcc += rate * dt;
  let guard = 0;
  while (g.spawnAcc >= 1 && guard++ < 20) {
    g.spawnAcc -= 1;
    if (g.enemies.length >= maxAlive) { g.spawnAcc = 0; break; }
    const mix = spawnMix(t);
    const type = weightedPick(mix, (m) => m[1])[0];
    const [x, y] = ringPos(g, true);
    spawnEnemy(g, type, x, y);
  }
}

function runEvent(g, ev) {
  const p = g.player;
  switch (ev.k) {
    case 'ring': {
      const R = g.spawnR * 0.9;
      for (let i = 0; i < ev.n; i++) {
        const a = (i / ev.n) * TAU;
        spawnEnemy(g, ev.e, p.x + Math.cos(a) * R, p.y + Math.sin(a) * R);
      }
      g.cb.banner('ОКРУЖЕНИЕ!', '#ff2e88', 1.6);
      sfx.warn();
      break;
    }
    case 'rush': {
      const [x, y, a] = ringPos(g, false);
      const nx = -Math.sin(a), ny = Math.cos(a);
      for (let i = 0; i < ev.n; i++) {
        const off = (i - ev.n / 2) * 16 + rand(-6, 6);
        const back = rand(0, 90);
        spawnEnemy(g, ev.e, x + nx * off + Math.cos(a) * back, y + ny * off + Math.sin(a) * back, { rush: true });
      }
      g.cb.banner('ВОЛНА РОЯ!', '#ffae2e', 1.6);
      sfx.warn();
      break;
    }
    case 'elite': {
      const [x, y] = ringPos(g, false);
      spawnEnemy(g, ev.e, x, y, { elite: true });
      break;
    }
    case 'boss': spawnBoss(g, ev.b); break;
  }
}

export function spawnBoss(g, id) {
  const d = BOSSES[id];
  const p = g.player;
  const a = Math.random() * TAU;
  const R = g.spawnR * 0.85;
  const hp = d.hp * g.threat.hp;
  const e = {
    id: ++g.uid, type: id, name: d.name, x: p.x + Math.cos(a) * R, y: p.y + Math.sin(a) * R,
    vx: 0, vy: 0, kx: 0, ky: 0, r: d.r, baseR: d.r, hp, maxHp: hp, spd: d.spd * g.threat.spd,
    dmg: d.dmg * g.threat.dmg, xp: 0, color: d.color, mass: 999, elite: false, boss: true, dead: false,
    t: 0, st: 0, state: 0, cd: 2, flash: 0, slowT: 0, ang: 0, rot: 0, hcd: new Float32Array(8), qs: 0,
    pat: 0, patT: 2.5, sub: 0, subT: 0, a2: 0, tx: 0, ty: 0, alpha: 1, phase: 1,
  };
  g.enemies.push(e);
  g.boss = e;
  g.cb.boss(e);
  g.cb.banner(d.name, d.color, 2.2);
  sfx.boss();
  music.setMode('boss');
  g.shake = Math.max(g.shake, 12);
}

function fire(g, x, y, a, spd, dmg, opts = {}) {
  if (g.bullets.length >= MAX_BULLETS) return;
  g.bullets.push({
    x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, r: opts.r || 6, dmg,
    life: opts.life || 6, spr: opts.spr || 'ebullet', home: opts.home || 0, acc: opts.acc || 0, src: opts.src || (g.boss ? g.boss.name : 'Снаряд'),
  });
}

function ringShot(g, e, n, spd, off = 0, spr) {
  for (let i = 0; i < n; i++) fire(g, e.x, e.y, off + (i / n) * TAU, spd, e.dmg * 0.7, { spr, r: spr === 'ebullet' ? 6 : 7.5 });
}

export function updateEnemies(g, dt) {
  const p = g.player;
  const edt = dt * g.eTime;
  const frameOdd = (g.frame = (g.frame || 0) + 1) & 1;
  const q = g.q;

  for (let i = 0; i < g.enemies.length; i++) {
    const e = g.enemies[i];
    if (e.dead) continue;
    e.t += edt;
    if (e.flash > 0) e.flash -= dt;
    if (e.slowT > 0) e.slowT -= dt;
    const slow = e.slowT > 0 ? 0.5 : 1;
    const dx = p.x - e.x, dy = p.y - e.y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist, uy = dy / dist;
    const k = Math.min(1, 7 * edt);

    if (e.boss) {
      bossAI(g, e, edt, dist, ux, uy);
    } else {
      let tvx = ux * e.spd, tvy = uy * e.spd;
      switch (e.type) {
        case 'shooter': {
          const prefer = 260;
          if (dist < prefer - 50) { tvx = -ux * e.spd; tvy = -uy * e.spd; }
          else if (dist < prefer + 50) { tvx = -uy * e.spd * 0.6; tvy = ux * e.spd * 0.6; }
          e.cd -= edt;
          if (e.cd <= 0 && dist < 560) {
            e.cd = e.elite ? 1.6 : rand(2.4, 3.0);
            const a = Math.atan2(dy, dx);
            if (e.elite) { for (let s = -1; s <= 1; s++) fire(g, e.x, e.y, a + s * 0.2, 190, e.dmg, { src: e.name }); }
            else fire(g, e.x, e.y, a, 185, e.dmg, { src: e.name });
            sfx.enemyShot();
          }
          break;
        }
        case 'dasher': {
          e.cd -= edt;
          if (e.state === 0) {
            if (dist < 290 && e.cd <= 0) { e.state = 1; e.st = 0.55; e.tx = ux; e.ty = uy; }
          } else if (e.state === 1) {
            tvx = 0; tvy = 0;
            e.st -= edt;
            if (e.st <= 0) { e.state = 2; e.st = 0.42; }
          } else {
            tvx = e.tx * 540 * (e.spd / 74); tvy = e.ty * 540 * (e.spd / 74);
            e.vx = tvx; e.vy = tvy;
            e.st -= edt;
            if (e.st <= 0) { e.state = 0; e.cd = rand(2, 3); }
          }
          break;
        }
        case 'bomber': {
          if (e.state === 0 && dist < 58 + e.r) { e.state = 1; e.st = 0.55; }
          if (e.state === 1) {
            tvx = 0; tvy = 0;
            e.st -= edt;
            e.flash = Math.sin(e.st * 40) > 0 ? 0.05 : 0;
            if (e.st <= 0) {
              e.dead = true;
              g.explodeBomber(e, true);
              continue;
            }
          }
          break;
        }
        case 'swarm': {
          // лёгкое виляние
          const w = Math.sin(e.t * 6 + e.id) * 0.5;
          tvx += -uy * e.spd * w; tvy += ux * e.spd * w;
          break;
        }
      }
      if (e.state !== 2 || e.type !== 'dasher') {
        e.vx += (tvx - e.vx) * k;
        e.vy += (tvy - e.vy) * k;
      }
      // раздвигаем толпу (через кадр — половина врагов)
      if ((e.id & 1) === frameOdd) {
        g.grid.query(e.x, e.y, e.r * 2 + 10, q);
        let c = 0;
        for (let n = 0; n < q.length && c < 6; n++) {
          const o = q[n];
          if (o === e || o.dead) continue;
          const ox = e.x - o.x, oy = e.y - o.y;
          const rr = e.r + o.r;
          const d2 = ox * ox + oy * oy;
          if (d2 < rr * rr && d2 > 0.01) {
            const d = Math.sqrt(d2);
            const push = (rr - d) / d * 0.5 * Math.min(1.5, o.mass / e.mass);
            e.x += ox * push * 0.6; e.y += oy * push * 0.6;
            c++;
          }
        }
      }
      // слишком далеко — переносим вперёд по ходу игрока
      if (Math.abs(dx) > g.hw + 520 || Math.abs(dy) > g.hh + 520) {
        const [nx, ny] = ringPos(g, true);
        e.x = nx; e.y = ny; e.vx = e.vy = 0;
        continue;
      }
    }

    e.x += (e.vx * slow + e.kx) * edt;
    e.y += (e.vy * slow + e.ky) * edt;
    const kd = Math.max(0, 1 - 9 * dt);
    e.kx *= kd; e.ky *= kd;
    if (Math.abs(e.vx) + Math.abs(e.vy) > 5) {
      const ta = Math.atan2(e.vy, e.vx);
      e.ang += angDiff(e.ang, ta) * Math.min(1, 10 * edt);
    }
    e.rot += edt * (e.type === 'sq' ? 0.8 : 1.4);

    // контакт с игроком
    const cr = e.r + p.r * 0.75;
    if (dist < cr) {
      if (e.type === 'bomber' && e.state === 0) { e.state = 1; e.st = 0.25; }
      g.hurtPlayer(e.dmg, e.name);
    }
  }
}

// ---------------- Боссы ----------------
function bossAI(g, e, dt, dist, ux, uy) {
  const p = g.player;
  e.patT -= dt;
  e.rot += dt * 0.6;
  const hpf = e.hp / e.maxHp;
  if (e.type === 'colossus') colossus(g, e, dt, dist, ux, uy, hpf);
  else if (e.type === 'weaver') weaver(g, e, dt, dist, ux, uy, hpf);
  else core(g, e, dt, dist, ux, uy, hpf);
  // держим босса недалеко
  if (dist > g.spawnR * 1.5) {
    e.x = p.x - ux * g.spawnR * 0.9; e.y = p.y - uy * g.spawnR * 0.9;
  }
}

function chase(e, ux, uy, spd, dt) {
  const k = Math.min(1, 4 * dt);
  e.vx += (ux * spd - e.vx) * k;
  e.vy += (uy * spd - e.vy) * k;
}

function colossus(g, e, dt, dist, ux, uy, hpf) {
  const enraged = hpf < 0.5;
  // 0 преследование, 1 прицел для рывка, 2 рывок, 3 удар по земле, 4 призыв
  switch (e.pat) {
    case 0:
      chase(e, ux, uy, e.spd * (enraged ? 1.35 : 1), dt);
      if (e.patT <= 0) {
        const next = [1, 3, 1, 4][e.sub++ % 4];
        e.pat = next;
        e.patT = next === 1 ? 0.85 : next === 3 ? 0.4 : 0.5;
        e.subT = 0;
        if (next === 1) { e.tx = ux; e.ty = uy; }
      }
      break;
    case 1: // прицеливание
      e.vx *= 0.85; e.vy *= 0.85;
      e.tx = ux; e.ty = uy;
      if (e.patT <= 0) { e.pat = 2; e.patT = 0.75; sfx.dash(); }
      break;
    case 2: // рывок
      e.vx = e.tx * 620; e.vy = e.ty * 620;
      if (g.quality > 0) spawnPart(e.x, e.y, -e.tx * 100, -e.ty * 100, 0.4, 14, e.color);
      if (e.patT <= 0) { e.pat = 0; e.patT = enraged ? 1.6 : 2.4; e.vx *= 0.2; e.vy *= 0.2; }
      break;
    case 3: // удары
      e.vx *= 0.8; e.vy *= 0.8;
      e.subT -= dt;
      if (e.subT <= 0) {
        e.a2 = (e.a2 || 0) + 1;
        const n = enraged ? 26 : 18;
        ringShot(g, e, n, 170, e.a2 * 0.37, 'ebulletO');
        addFx({ k: 'ring', x: e.x, y: e.y, r0: 20, r1: 140, dur: 0.35, t: 0, col: e.color, w: 8 });
        g.shake = Math.max(g.shake, 8);
        sfx.boom(false);
        e.subT = 0.6;
        e.cnt = (e.cnt || 0) + 1;
        if (e.cnt >= (enraged ? 3 : 2)) { e.cnt = 0; e.pat = 0; e.patT = 2.2; }
      }
      break;
    case 4: // призыв
      e.vx *= 0.8; e.vy *= 0.8;
      if (e.patT <= 0) {
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU;
          spawnEnemy(g, enraged ? 'dasher' : 'drone', e.x + Math.cos(a) * 70, e.y + Math.sin(a) * 70);
        }
        burst(e.x, e.y, e.color, 30, 300, 0.6, 12);
        e.pat = 0; e.patT = 2.4;
      }
      break;
  }
}

function weaver(g, e, dt, dist, ux, uy, hpf) {
  const p = g.player;
  const enraged = hpf < 0.5;
  // кружит вокруг игрока
  e.orb = (e.orb || Math.atan2(e.y - p.y, e.x - p.x)) + dt * 0.45;
  if (e.pat !== 3) {
    const tx = p.x + Math.cos(e.orb) * 300, ty = p.y + Math.sin(e.orb) * 300;
    const dx = tx - e.x, dy = ty - e.y, d = Math.hypot(dx, dy) || 1;
    const sp = Math.min(e.spd * 1.6, d * 2.5);
    chase(e, dx / d, dy / d, sp, dt);
  }
  switch (e.pat) {
    case 0: // пауза
      if (e.patT <= 0) {
        e.pat = [1, 2, 1, 3, 4][e.sub++ % 5];
        e.patT = e.pat === 1 ? 3.6 : e.pat === 2 ? 1.6 : e.pat === 3 ? 1.0 : 0.5;
        e.subT = 0; e.cnt = 0;
      }
      break;
    case 1: // спираль
      e.subT -= dt;
      if (e.subT <= 0) {
        e.subT = enraged ? 0.075 : 0.1;
        e.a2 += enraged ? 0.27 : 0.22;
        const arms = enraged ? 4 : 3;
        for (let i = 0; i < arms; i++) fire(g, e.x, e.y, e.a2 + (i / arms) * TAU, 165, e.dmg * 0.7, { spr: 'ebulletP', r: 7 });
        sfx.enemyShot();
      }
      if (e.patT <= 0) { e.pat = 0; e.patT = 1.3; }
      break;
    case 2: // веер прицельно
      e.subT -= dt;
      if (e.subT <= 0) {
        e.subT = 0.5;
        const a = Math.atan2(p.y - e.y, p.x - e.x);
        const n = enraged ? 9 : 7;
        for (let i = 0; i < n; i++) fire(g, e.x, e.y, a + (i - (n - 1) / 2) * 0.16, 240, e.dmg * 0.7, { spr: 'ebulletP', r: 7 });
        sfx.enemyShot();
      }
      if (e.patT <= 0) { e.pat = 0; e.patT = 1.1; }
      break;
    case 3: // телепорт
      e.alpha = Math.max(0.1, e.patT);
      e.vx *= 0.9; e.vy *= 0.9;
      if (e.patT <= 0) {
        const a = Math.atan2(e.y - p.y, e.x - p.x) + Math.PI + rand(-0.6, 0.6);
        burst(e.x, e.y, e.color, 25, 300, 0.5, 12);
        e.x = p.x + Math.cos(a) * 280; e.y = p.y + Math.sin(a) * 280;
        e.orb = a;
        e.alpha = 1;
        ringShot(g, e, enraged ? 30 : 22, 150, Math.random(), 'ebulletP');
        addFx({ k: 'ring', x: e.x, y: e.y, r0: 80, r1: 10, dur: 0.3, t: 0, col: e.color, w: 6 });
        sfx.zap();
        e.pat = 0; e.patT = 1.2;
      }
      break;
    case 4: // призыв роя
      if (e.patT <= 0) {
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * TAU;
          spawnEnemy(g, 'swarm', p.x + Math.cos(a) * 340, p.y + Math.sin(a) * 340);
        }
        e.pat = 0; e.patT = 1.6;
      }
      break;
  }
}

function core(g, e, dt, dist, ux, uy, hpf) {
  const p = g.player;
  const ph = hpf > 0.6 ? 1 : hpf > 0.25 ? 2 : 3;
  if (ph !== e.phase) {
    e.phase = ph;
    g.cb.banner(ph === 2 ? 'ЯДРО В ЯРОСТИ' : 'ЯДРО НЕСТАБИЛЬНО', '#ff3b5c', 1.8);
    g.shake = Math.max(g.shake, 14);
    ringShot(g, e, 40, 200, 0, 'ebulletO');
    sfx.boss();
  }
  chase(e, ux, uy, e.spd * (ph === 3 ? 1.6 : ph === 2 ? 1.25 : 1), dt);
  switch (e.pat) {
    case 0:
      if (e.patT <= 0) {
        const seq = ph === 1 ? [1, 2, 1, 4] : ph === 2 ? [1, 3, 2, 5, 3, 4] : [3, 5, 2, 3, 1, 5];
        e.pat = seq[e.sub++ % seq.length];
        e.patT = e.pat === 1 ? 2.2 : e.pat === 2 ? 3.2 : e.pat === 3 ? 3.4 : e.pat === 4 ? 0.6 : 1.5;
        e.subT = 0; e.cnt = 0;
      }
      break;
    case 1: // кольца
      e.subT -= dt;
      if (e.subT <= 0) {
        e.subT = 0.5;
        e.cnt++;
        ringShot(g, e, ph === 1 ? 20 : 26, 150, e.cnt * 0.15, e.cnt % 2 ? 'ebulletO' : 'ebullet');
        sfx.enemyShot();
      }
      if (e.patT <= 0) { e.pat = 0; e.patT = 1.0; }
      break;
    case 2: // вращающийся крест
      e.subT -= dt;
      if (e.subT <= 0) {
        e.subT = 0.09;
        e.a2 += 0.11;
        const arms = ph === 1 ? 4 : 6;
        for (let i = 0; i < arms; i++) fire(g, e.x, e.y, e.a2 + (i / arms) * TAU, 190, e.dmg * 0.7, { spr: 'ebullet' });
      }
      if (e.patT <= 0) { e.pat = 0; e.patT = 1.0; }
      break;
    case 3: // спираль-двойка
      e.subT -= dt;
      if (e.subT <= 0) {
        e.subT = 0.07;
        e.a2 += 0.21;
        fire(g, e.x, e.y, e.a2, 170, e.dmg * 0.7, { spr: 'ebulletP', r: 7 });
        fire(g, e.x, e.y, -e.a2 * 1.1 + Math.PI, 170, e.dmg * 0.7, { spr: 'ebulletO', r: 7.5 });
        if (ph === 3) fire(g, e.x, e.y, e.a2 + Math.PI / 2, 150, e.dmg * 0.7, { spr: 'ebullet' });
      }
      if (e.patT <= 0) { e.pat = 0; e.patT = 0.9; }
      break;
    case 4: // призыв элиты
      if (e.patT <= 0) {
        const types = ['brute', 'shooter', 'dasher', 'splitter'];
        for (let i = 0; i < 2; i++) {
          const a = Math.random() * TAU;
          spawnEnemy(g, types[randi(0, 3)], e.x + Math.cos(a) * 90, e.y + Math.sin(a) * 90, { elite: true });
        }
        burst(e.x, e.y, '#ffd23d', 30, 300, 0.6, 12);
        e.pat = 0; e.patT = 1.2;
      }
      break;
    case 5: // самонаводящиеся сферы
      if (e.cnt === 0) {
        e.cnt = 1;
        const n = ph === 3 ? 10 : 7;
        for (let i = 0; i < n; i++) fire(g, e.x, e.y, (i / n) * TAU, 120, e.dmg * 0.8, { spr: 'ebulletO', r: 8, home: 2.6, life: 7 });
        sfx.zap();
      }
      if (e.patT <= 0) { e.pat = 0; e.patT = 1.0; }
      break;
  }
}

export { clamp };
