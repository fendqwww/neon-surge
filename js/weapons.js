// Поведение оружия игрока и его снарядов
import { TAU, rand, segDist2 } from './util.js';
import { WEAPONS } from './data.js';
import { sfx } from './audio.js';
import { spawnPart, burst, addFx, lightningPts } from './fx.js';

const MAXR = 34; // запас на радиус врага при поиске в сетке

function nearest(g, x, y, maxR) {
  let best = null, bd = maxR * maxR;
  for (const e of g.enemies) {
    if (e.dead) continue;
    const dx = e.x - x, dy = e.y - y;
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

function randomInRange(g, x, y, R, exclude) {
  const cand = [];
  for (const e of g.enemies) {
    if (e.dead || (exclude && exclude.includes(e))) continue;
    const dx = e.x - x, dy = e.y - y;
    if (dx * dx + dy * dy < R * R) cand.push(e);
  }
  return cand.length ? cand[(Math.random() * cand.length) | 0] : null;
}

// враги в радиусе, включая босса
function around(g, x, y, R, out) {
  g.grid.query(x, y, R + MAXR, out);
  if (g.boss && !g.boss.dead) out.push(g.boss);
  return out;
}

export function updateWeapons(g, dt) {
  const p = g.player;
  const cdMul = g.ult.overdrive > 0 ? 0.33 : 1;
  for (const w of g.weapons) {
    const s = w.s;
    switch (w.id) {
      case 'pulse': {
        w.cdT -= dt;
        let guard = 0;
        while (w.cdT <= 0 && guard++ < 4) {
          const tgt = nearest(g, p.x, p.y, w.evo ? 620 : 560);
          if (!tgt) { w.cdT = 0.1; break; }
          w.cdT += s.cd * cdMul;
          const base = Math.atan2(tgt.y - p.y, tgt.x - p.x);
          const n = s.amt;
          for (let i = 0; i < n; i++) {
            const a = w.evo ? base + rand(-0.06, 0.06) + (i - (n - 1) / 2) * 0.1 : base + (i - (n - 1) / 2) * 0.14;
            g.shots.push({
              k: 'bolt', x: p.x + Math.cos(a) * 10, y: p.y + Math.sin(a) * 10,
              vx: Math.cos(a) * s.spd, vy: Math.sin(a) * s.spd, a, r: s.size, dmg: s.dmg,
              pierce: s.pierce, life: 1.0, w, hit: [], spr: w.evo ? 'hyper' : 'bolt',
            });
          }
          sfx.shoot();
        }
        if (w.cdT < -1) w.cdT = 0;
        break;
      }
      case 'orbit': {
        w.ang += s.spd * dt * (g.ult.overdrive > 0 ? 1.8 : 1);
        const bl = w.blades;
        bl.length = 0;
        const rings = s.ring2 ? 2 : 1;
        for (let ring = 0; ring < rings; ring++) {
          const R = ring ? s.r * 1.7 : s.r;
          const ang = ring ? -w.ang * 0.8 : w.ang;
          const n = s.amt;
          for (let i = 0; i < n; i++) {
            const a = ang + (i / n) * TAU;
            const bx = p.x + Math.cos(a) * R, by = p.y + Math.sin(a) * R;
            bl.push(bx, by, a + Math.PI / 2 * (ring ? -1 : 1));
            around(g, bx, by, s.size, g.q);
            for (const e of g.q) {
              if (e.dead) continue;
              const dx = e.x - bx, dy = e.y - by;
              const rr = s.size + e.r;
              if (dx * dx + dy * dy < rr * rr && g.t >= e.hcd[w.slot]) {
                e.hcd[w.slot] = g.t + 0.42;
                const ox = e.x - p.x, oy = e.y - p.y, od = Math.hypot(ox, oy) || 1;
                const kn = s.ring2 ? 420 : 160;
                g.damageEnemy(e, s.dmg, w, ox / od * kn, oy / od * kn);
                if (g.quality > 0) spawnPart(bx, by, rand(-80, 80), rand(-80, 80), 0.25, 8, '#ffd23d');
              }
            }
          }
        }
        break;
      }
      case 'arc': {
        w.cdT -= dt;
        if (w.cdT > 0) break;
        const first = randomInRange(g, p.x, p.y, s.range);
        if (!first) { w.cdT = 0.15; break; }
        w.cdT = s.cd * cdMul;
        sfx.zap();
        const used = [];
        for (let k = 0; k < s.amt; k++) {
          const start = k === 0 ? first : randomInRange(g, p.x, p.y, s.range, used);
          if (!start) break;
          const pts = lightningPts(p.x, p.y, start.x, start.y);
          let cur = start, dmg = s.dmg;
          used.push(cur);
          g.damageEnemy(cur, dmg, w, 0, 0, s.crit || 0);
          for (let c = 0; c < s.chain; c++) {
            let best = null, bd = 160 * 160;
            around(g, cur.x, cur.y, 160, g.q);
            for (const e of g.q) {
              if (e.dead || used.includes(e)) continue;
              const dx = e.x - cur.x, dy = e.y - cur.y, d = dx * dx + dy * dy;
              if (d < bd) { bd = d; best = e; }
            }
            if (!best) break;
            const seg = lightningPts(cur.x, cur.y, best.x, best.y);
            for (let i = 2; i < seg.length; i++) pts.push(seg[i]);
            dmg *= 0.9;
            used.push(best);
            g.damageEnemy(best, dmg, w, 0, 0, s.crit || 0);
            cur = best;
          }
          addFx({ k: 'bolt', pts, dur: 0.2, t: 0, col: w.evo ? '#d6c9ff' : '#9d8cff' });
          if (g.quality > 0) burst(cur.x, cur.y, '#c9bfff', 6, 160, 0.3, 8);
        }
        break;
      }
      case 'nova': {
        w.cdT -= dt;
        if (w.cdT > 0) break;
        w.cdT = s.cd * cdMul;
        w.waveId = (w.waveId || 0) + 1;
        g.waves.push({ x: p.x, y: p.y, r: 0, max: s.r, spd: s.r / 0.32, dmg: s.dmg, knock: s.knock, slow: s.slow, w, id: w.waveId });
        addFx({ k: 'ring', x: p.x, y: p.y, r0: 10, r1: s.r, dur: 0.34, t: 0, col: w.evo ? '#ff9ae6' : '#ff5ad1', w: w.evo ? 14 : 9, follow: true });
        sfx.nova();
        break;
      }
      case 'missile': {
        w.cdT -= dt;
        if (w.cdT > 0) break;
        if (!nearest(g, p.x, p.y, 600)) { w.cdT = 0.2; break; }
        w.cdT = s.cd * cdMul;
        for (let i = 0; i < s.amt; i++) {
          const a = p.face + Math.PI + (i - (s.amt - 1) / 2) * (TAU / Math.max(6, s.amt + 2)) + rand(-0.2, 0.2);
          g.shots.push({
            k: 'missile', x: p.x, y: p.y, a, sp: 160, tgt: randomInRange(g, p.x, p.y, 600), retarget: 0,
            life: 3.2, dmg: s.dmg, blast: s.blast, w, delay: i * 0.04,
          });
        }
        sfx.missile();
        break;
      }
      case 'laser': {
        if (w.evo) {
          w.ang += s.rot * dt * (g.ult.overdrive > 0 ? 1.6 : 1);
          w.tick = (w.tick || 0) - dt;
          const fire = w.tick <= 0;
          if (fire) w.tick = 0.12;
          w.rays = w.rays || [];
          w.rays.length = 0;
          for (let i = 0; i < s.amt; i++) {
            const a = w.ang + (i / s.amt) * TAU;
            w.rays.push(a);
            if (fire) beamHit(g, p.x, p.y, a, s.len, s.w, s.dmg, w);
          }
          break;
        }
        w.cdT -= dt;
        if (w.cdT > 0) break;
        const tgt = nearest(g, p.x, p.y, s.len);
        if (!tgt) { w.cdT = 0.2; break; }
        w.cdT = s.cd * cdMul;
        const base = Math.atan2(tgt.y - p.y, tgt.x - p.x);
        for (let i = 0; i < s.amt; i++) {
          const a = base + (i - (s.amt - 1) / 2) * 0.5;
          g.beams.push({ a, len: s.len, w: s.w, dur: s.dur, t: 0, tick: 0, dmg: s.dmg, wp: w });
        }
        sfx.laser();
        break;
      }
      case 'mine': {
        w.cdT -= dt;
        if (w.cdT > 0) break;
        w.cdT = s.cd * cdMul;
        for (let i = 0; i < s.amt; i++) {
          const a = Math.random() * TAU, r = i === 0 ? rand(0, 20) : rand(30, 80);
          g.shots.push({
            k: 'mine', x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r, arm: 0.35, life: 7,
            dmg: s.dmg, blast: s.blast, pull: s.pull || 0, w, phase: 0, pt: 0,
          });
        }
        break;
      }
      case 'disc': {
        w.cdT -= dt;
        if (w.cdT > 0) break;
        const tgt = nearest(g, p.x, p.y, 500);
        if (!tgt && !s.all) { w.cdT = 0.2; break; }
        w.cdT = s.cd * cdMul;
        const base = tgt ? Math.atan2(tgt.y - p.y, tgt.x - p.x) : p.face;
        for (let i = 0; i < s.amt; i++) {
          const a = s.all ? base + (i / s.amt) * TAU : base + (i - (s.amt - 1) / 2) * 0.38;
          g.shots.push({
            k: 'disc', x: p.x, y: p.y, vx: Math.cos(a) * s.spd, vy: Math.sin(a) * s.spd, out: true,
            trav: 0, range: s.range, size: s.size, dmg: s.dmg, w, spin: 0, life: 4, sp: s.spd,
          });
        }
        sfx.shoot();
        break;
      }
    }
  }
}

function beamHit(g, x, y, a, len, width, dmg, w) {
  const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
  for (const e of g.enemies) {
    if (e.dead) continue;
    // быстрый отсев
    if (Math.abs(e.x - x) > len + e.r && Math.abs(e.y - y) > len + e.r) continue;
    const rr = width / 2 + e.r;
    if (segDist2(e.x, e.y, x, y, ex, ey) < rr * rr) {
      g.damageEnemy(e, dmg, w, Math.cos(a) * 40, Math.sin(a) * 40);
      if (g.quality > 0 && Math.random() < 0.3) spawnPart(e.x, e.y, rand(-120, 120), rand(-120, 120), 0.3, 8, '#3dff9e');
    }
  }
}

function explode(g, x, y, R, dmg, w, col, big) {
  around(g, x, y, R, g.q2);
  const list = g.q2.slice();
  for (const e of list) {
    if (e.dead) continue;
    const dx = e.x - x, dy = e.y - y, d = Math.hypot(dx, dy) || 1;
    if (d < R + e.r) g.damageEnemy(e, dmg, w, dx / d * 220, dy / d * 220);
  }
  addFx({ k: 'ring', x, y, r0: R * 0.2, r1: R, dur: 0.28, t: 0, col, w: big ? 10 : 6 });
  addFx({ k: 'flash', x, y, r: R * 1.1, dur: 0.18, t: 0, col });
  burst(x, y, col, g.quality > 0 ? (big ? 24 : 12) : 5, R * 3.5, 0.4, 10);
  sfx.boom(big);
  g.shake = Math.max(g.shake, big ? 6 : 2.5);
}

export function updateShots(g, dt) {
  const p = g.player;
  const sh = g.shots;
  let j = 0;
  for (let i = 0; i < sh.length; i++) {
    const o = sh[i];
    let alive = true;
    switch (o.k) {
      case 'bolt': {
        o.x += o.vx * dt; o.y += o.vy * dt;
        o.life -= dt;
        if (o.life <= 0) { alive = false; break; }
        around(g, o.x, o.y, o.r, g.q);
        for (const e of g.q) {
          if (e.dead || o.hit.includes(e.id)) continue;
          const dx = e.x - o.x, dy = e.y - o.y, rr = e.r + o.r;
          if (dx * dx + dy * dy < rr * rr) {
            o.hit.push(e.id);
            g.damageEnemy(e, o.dmg, o.w, o.vx * 0.12, o.vy * 0.12);
            if (g.quality > 0) spawnPart(o.x, o.y, -o.vx * 0.2 + rand(-60, 60), -o.vy * 0.2 + rand(-60, 60), 0.2, 7, '#36f1ff');
            if (--o.pierce < 0) { alive = false; break; }
          }
        }
        break;
      }
      case 'missile': {
        if (o.delay > 0) { o.delay -= dt; o.x = p.x; o.y = p.y; break; }
        o.life -= dt;
        o.retarget -= dt;
        if ((!o.tgt || o.tgt.dead) && o.retarget <= 0) {
          o.retarget = 0.15;
          o.tgt = nearest(g, o.x, o.y, 500);
        }
        o.sp = Math.min(560, o.sp + 900 * dt);
        if (o.tgt && !o.tgt.dead) {
          const ta = Math.atan2(o.tgt.y - o.y, o.tgt.x - o.x);
          let d = ta - o.a;
          while (d > Math.PI) d -= TAU;
          while (d < -Math.PI) d += TAU;
          const turn = 7 * dt;
          o.a += d > turn ? turn : d < -turn ? -turn : d;
        }
        o.x += Math.cos(o.a) * o.sp * dt;
        o.y += Math.sin(o.a) * o.sp * dt;
        if (g.quality > 0 && Math.random() < 0.8) spawnPart(o.x, o.y, rand(-20, 20), rand(-20, 20), 0.3, 7, '#ff8a1f', 3);
        let hit = o.life <= 0;
        if (!hit) {
          around(g, o.x, o.y, 8, g.q);
          for (const e of g.q) {
            if (e.dead) continue;
            const dx = e.x - o.x, dy = e.y - o.y, rr = e.r + 7;
            if (dx * dx + dy * dy < rr * rr) { hit = true; break; }
          }
        }
        if (hit) {
          explode(g, o.x, o.y, o.blast, o.dmg, o.w, '#ff8a1f', o.w.evo);
          alive = false;
        }
        break;
      }
      case 'mine': {
        o.life -= dt;
        if (o.phase === 0) {
          o.arm -= dt;
          let trig = o.life <= 0;
          if (o.arm <= 0 && !trig) {
            around(g, o.x, o.y, 36, g.q);
            for (const e of g.q) {
              if (e.dead) continue;
              const dx = e.x - o.x, dy = e.y - o.y, rr = e.r + 30;
              if (dx * dx + dy * dy < rr * rr) { trig = true; break; }
            }
          }
          if (trig) {
            if (o.pull) { o.phase = 1; o.pt = 0.9; }
            else { explode(g, o.x, o.y, o.blast, o.dmg, o.w, '#ff3d5a', false); alive = false; }
          }
        } else {
          // гравиколодец
          o.pt -= dt;
          around(g, o.x, o.y, o.pull, g.q);
          for (const e of g.q) {
            if (e.dead || e.boss) continue;
            const dx = o.x - e.x, dy = o.y - e.y, d = Math.hypot(dx, dy) || 1;
            if (d < o.pull && d > 6) {
              const m = Math.min(d - 4, 380 * dt);
              e.x += dx / d * m; e.y += dy / d * m;
            }
          }
          if (g.quality > 0 && Math.random() < 0.6) {
            const a = Math.random() * TAU, rr = o.pull * rand(0.5, 1);
            spawnPart(o.x + Math.cos(a) * rr, o.y + Math.sin(a) * rr, -Math.cos(a) * rr * 2, -Math.sin(a) * rr * 2, 0.45, 7, '#ff6b85', 0);
          }
          if (o.pt <= 0) { explode(g, o.x, o.y, o.blast, o.dmg, o.w, '#ff3d5a', true); alive = false; }
        }
        break;
      }
      case 'disc': {
        o.life -= dt;
        o.spin += dt * 18;
        if (o.out) {
          const f = Math.max(0.25, 1 - o.trav / o.range * 0.75);
          o.x += o.vx * f * dt; o.y += o.vy * f * dt;
          o.trav += o.sp * f * dt;
          if (o.trav >= o.range) o.out = false;
        } else {
          const dx = p.x - o.x, dy = p.y - o.y, d = Math.hypot(dx, dy) || 1;
          o.sp = Math.min(o.sp + 1400 * dt, 900);
          o.x += dx / d * o.sp * dt; o.y += dy / d * o.sp * dt;
          if (d < 22) { alive = false; break; }
        }
        if (o.life <= 0) { alive = false; break; }
        around(g, o.x, o.y, o.size, g.q);
        for (const e of g.q) {
          if (e.dead) continue;
          const dx = e.x - o.x, dy = e.y - o.y, rr = e.r + o.size;
          if (dx * dx + dy * dy < rr * rr && g.t >= e.hcd[o.w.slot]) {
            e.hcd[o.w.slot] = g.t + 0.3;
            const d = Math.hypot(dx, dy) || 1;
            g.damageEnemy(e, o.dmg, o.w, dx / d * 160, dy / d * 160);
          }
        }
        break;
      }
    }
    if (alive) sh[j++] = o;
  }
  sh.length = j;

  // волны новы
  for (let i = g.waves.length - 1; i >= 0; i--) {
    const wv = g.waves[i];
    wv.r += wv.spd * dt;
    around(g, wv.x, wv.y, wv.r, g.q);
    for (const e of g.q) {
      if (e.dead || e.hcd[wv.w.slot] === wv.id) continue;
      const dx = e.x - wv.x, dy = e.y - wv.y, d = Math.hypot(dx, dy) || 1;
      if (d < wv.r + e.r) {
        e.hcd[wv.w.slot] = wv.id;
        g.damageEnemy(e, wv.dmg, wv.w, dx / d * wv.knock, dy / d * wv.knock);
        if (wv.slow) e.slowT = 2;
      }
    }
    if (wv.r >= wv.max) g.waves.splice(i, 1);
  }

  // лучи
  for (let i = g.beams.length - 1; i >= 0; i--) {
    const b = g.beams[i];
    b.t += dt;
    b.tick -= dt;
    if (b.tick <= 0) {
      b.tick = 0.1;
      beamHit(g, p.x, p.y, b.a, b.len, b.w, b.dmg, b.wp);
    }
    if (b.t >= b.dur) g.beams.splice(i, 1);
  }
}

export function weaponName(w) {
  const d = WEAPONS[w.id];
  return w.evo ? d.evo.name : d.name;
}
