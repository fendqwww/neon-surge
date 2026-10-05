// Отрисовка мира на Canvas 2D
import { TAU, clamp } from './util.js';
import { SPR, buildSprites, dot, rgba } from './sprites.js';
import { parts, nums, fx } from './fx.js';
import { ENEMIES } from './data.js';

export class Renderer {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.dpr = 1;
    this.scale = 1;
    this.res = 0;
    this.cam = { x: 0, y: 0 };
    this.quality = 1;
    this.time = 0;
    this.stars = null;
    this.menuDrift = { x: 0, y: 0 };
  }

  resize(quality) {
    this.quality = quality;
    const vw = window.innerWidth, vh = window.innerHeight;
    const maxDpr = quality > 0 ? 2 : 1.25;
    this.dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.c.width = Math.round(vw * this.dpr);
    this.c.height = Math.round(vh * this.dpr);
    this.vw = vw; this.vh = vh;
    this.scale = clamp(Math.min(vw, vh) / 540, 0.62, 1.45);
    this.viewW = vw / this.scale;
    this.viewH = vh / this.scale;
    const res = Math.ceil(this.scale * this.dpr * 2) / 2;
    if (res !== this.res) {
      this.res = res;
      buildSprites(res);
    }
    if (!this.stars) this.makeStars();
  }

  makeStars() {
    const mk = (n, alphaMax, sizeMax, tint) => {
      const c = document.createElement('canvas');
      c.width = c.height = 512;
      const x = c.getContext('2d');
      for (let i = 0; i < n; i++) {
        const a = Math.random() * alphaMax;
        const s = Math.random() * sizeMax + 0.4;
        x.fillStyle = Math.random() < 0.2 ? `rgba(${tint},${a})` : `rgba(220,230,255,${a})`;
        x.fillRect(Math.random() * 512, Math.random() * 512, s, s);
      }
      return c;
    };
    this.stars = [mk(90, 0.45, 1.4, '54,241,255'), mk(40, 0.8, 2.2, '255,46,136')];
  }

  // мир → экран (в CSS-пикселях)
  sx(x) { return (x - this.cam.x) * this.scale + this.vw / 2; }
  sy(y) { return (y - this.cam.y) * this.scale + this.vh / 2; }

  drawBackground(ctx, camX, camY) {
    const W = this.c.width, H = this.c.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#06050d';
    ctx.fillRect(0, 0, W, H);
    // звёзды с параллаксом
    const fac = [0.12, 0.3];
    for (let l = 0; l < 2; l++) {
      const tile = this.stars[l];
      const ts = 512;
      const ox = -((camX * this.scale * this.dpr * fac[l]) % ts + ts) % ts;
      const oy = -((camY * this.scale * this.dpr * fac[l]) % ts + ts) % ts;
      for (let x = ox; x < W; x += ts) for (let y = oy; y < H; y += ts) ctx.drawImage(tile, x, y);
    }
    // сетка
    const k = this.scale * this.dpr;
    ctx.setTransform(k, 0, 0, k, W / 2 - camX * k, H / 2 - camY * k);
    const hw = this.viewW / 2 + 100, hh = this.viewH / 2 + 100;
    const x0 = camX - hw, x1 = camX + hw, y0 = camY - hh, y1 = camY + hh;
    const step = 80;
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(120,90,255,0.09)';
    ctx.beginPath();
    for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) { ctx.moveTo(x, y0); ctx.lineTo(x, y1); }
    for (let y = Math.floor(y0 / step) * step; y <= y1; y += step) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
    ctx.stroke();
    const big = 400;
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(54,241,255,0.08)';
    ctx.beginPath();
    for (let x = Math.floor(x0 / big) * big; x <= x1; x += big) { ctx.moveTo(x, y0); ctx.lineTo(x, y1); }
    for (let y = Math.floor(y0 / big) * big; y <= y1; y += big) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
    ctx.stroke();
  }

  drawMenu(dt) {
    this.time += dt;
    this.menuDrift.x += dt * 30;
    this.menuDrift.y += dt * -18;
    this.drawBackground(this.ctx, this.menuDrift.x, this.menuDrift.y);
  }

  draw(g, dt, settings) {
    this.time += dt;
    const ctx = this.ctx;
    const p = g.player;
    // камера
    const kcam = 1 - Math.exp(-12 * dt);
    this.cam.x += (p.x - this.cam.x) * kcam;
    this.cam.y += (p.y - this.cam.y) * kcam;
    let cx = this.cam.x, cy = this.cam.y;
    if (settings.shake && g.shake > 0) {
      cx += (Math.random() - 0.5) * g.shake * 1.4;
      cy += (Math.random() - 0.5) * g.shake * 1.4;
    }
    this.drawBackground(ctx, cx, cy);
    const W = this.c.width, H = this.c.height;
    const k = this.scale * this.dpr;
    const tx = W / 2 - cx * k, ty = H / 2 - cy * k;
    ctx.setTransform(k, 0, 0, k, tx, ty);
    const hw = this.viewW / 2 + 60, hh = this.viewH / 2 + 60;
    const vis = (x, y, m = 0) => x > cx - hw - m && x < cx + hw + m && y > cy - hh - m && y < cy + hh + m;

    const draw = (spr, x, y, a = 0, s = 1, alpha = 1) => {
      const c = Math.cos(a) * k * s, si = Math.sin(a) * k * s;
      ctx.setTransform(c, si, -si, c, tx + x * k, ty + y * k);
      if (alpha !== 1) ctx.globalAlpha = alpha;
      ctx.drawImage(spr, -spr.w / 2, -spr.h / 2, spr.w, spr.h);
      if (alpha !== 1) ctx.globalAlpha = 1;
    };
    const drawS = (spr, x, y, s = 1, alpha = 1) => {
      ctx.setTransform(k * s, 0, 0, k * s, tx + x * k, ty + y * k);
      if (alpha !== 1) ctx.globalAlpha = alpha;
      ctx.drawImage(spr, -spr.w / 2, -spr.h / 2, spr.w, spr.h);
      if (alpha !== 1) ctx.globalAlpha = 1;
    };

    // свет вокруг игрока
    ctx.globalCompositeOperation = 'lighter';
    drawS(SPR.light, p.x, p.y, 3.2);
    ctx.globalCompositeOperation = 'source-over';

    // кристаллы и предметы
    const bob = Math.sin(this.time * 4);
    for (const o of g.gems) {
      if (!vis(o.x, o.y)) continue;
      drawS(SPR.gem[o.tier], o.x, o.y + (o.fly ? 0 : bob * 1.5));
    }
    for (const o of g.pickups) {
      if (!vis(o.x, o.y, 20)) continue;
      const spr = SPR[o.type];
      if (o.type === 'chest') {
        ctx.globalCompositeOperation = 'lighter';
        drawS(SPR.glow, o.x, o.y, 0.9 + bob * 0.08, 0.35);
        ctx.globalCompositeOperation = 'source-over';
        drawS(spr, o.x, o.y + bob * 3, 1.15);
      } else drawS(spr, o.x, o.y + bob * 2, 1 + (o.type === 'crystal' ? 0 : 0.1 * bob));
    }

    // мины
    for (const o of g.shots) {
      if (o.k !== 'mine' || !vis(o.x, o.y)) continue;
      const blink = o.arm > 0 ? 0.5 : (Math.sin(this.time * 12) > 0 ? 1 : 0.7);
      if (o.phase === 1) {
        ctx.setTransform(k, 0, 0, k, tx, ty);
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = 'rgba(255,61,90,0.35)';
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(o.x, o.y, o.pull * (o.pt / 0.9), 0, TAU); ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
        draw(SPR.mine, o.x, o.y, this.time * 8, 1.6);
      } else draw(SPR.mine, o.x, o.y, this.time * 2, 1, blink);
    }

    // телеграфы атак
    ctx.setTransform(k, 0, 0, k, tx, ty);
    for (const e of g.enemies) {
      if (e.dead) continue;
      if (e.type === 'dasher' && e.state === 1) {
        if (!vis(e.x, e.y, 240)) continue;
        const f = 1 - e.st / 0.55;
        const L = 60 + 170 * f;
        ctx.strokeStyle = `rgba(255,75,59,${0.2 + 0.45 * f})`;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([8, 7]);
        ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x + e.tx * L, e.y + e.ty * L); ctx.stroke();
        ctx.setLineDash([]);
        const hx = e.x + e.tx * L, hy = e.y + e.ty * L;
        ctx.fillStyle = `rgba(255,75,59,${0.3 + 0.5 * f})`;
        ctx.beginPath();
        ctx.moveTo(hx + e.tx * 10, hy + e.ty * 10);
        ctx.lineTo(hx - e.ty * 6, hy + e.tx * 6);
        ctx.lineTo(hx + e.ty * 6, hy - e.tx * 6);
        ctx.closePath(); ctx.fill();
      } else if (e.boss && e.type === 'colossus' && e.pat === 1) {
        ctx.strokeStyle = `rgba(255,138,31,${0.12 + 0.28 * Math.abs(Math.sin(this.time * 20))})`;
        ctx.lineWidth = e.r * 1.3;
        ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x + e.tx * 520, e.y + e.ty * 520); ctx.stroke();
      }
    }

    // волны новы — кольца
    // враги
    for (const e of g.enemies) {
      if (e.dead || e.boss) continue;
      if (!vis(e.x, e.y, e.r)) continue;
      const def = ENEMIES[e.type];
      const spr = e.flash > 0 ? SPR.flash[e.type] : SPR.enemy[e.type];
      const s = e.r / def.r;
      const rotating = def.shape === 'sq' || def.shape === 'hex' || def.shape === 'pent';
      const a = rotating ? e.rot : e.ang;
      let sc = s;
      if (e.type === 'bomber' && e.state === 1) sc *= 1 + (0.55 - e.st) * 0.8;
      if (e.elite) {
        ctx.setTransform(k, 0, 0, k, tx, ty);
        ctx.strokeStyle = rgba('#ffd23d', 0.5 + 0.3 * Math.sin(this.time * 6));
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(e.x, e.y, e.r + 7, 0, TAU); ctx.stroke();
      }
      draw(spr, e.x, e.y, a, sc);
      if (e.elite) {
        // полоска здоровья элиты
        ctx.setTransform(k, 0, 0, k, tx, ty);
        const bw = e.r * 2;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(e.x - bw / 2, e.y - e.r - 14, bw, 4);
        ctx.fillStyle = '#ffd23d';
        ctx.fillRect(e.x - bw / 2, e.y - e.r - 14, bw * Math.max(0, e.hp / e.maxHp), 4);
      }
    }

    // босс
    if (g.boss && !g.boss.dead) this.drawBoss(ctx, g.boss, k, tx, ty, draw);

    // игрок
    const ship = SPR.ship[g.charId];
    if (!g.over || g.result === 'win') {
      for (let i = 0; i < p.trail.length; i += 3) {
        const al = (i / p.trail.length) * 0.4;
        draw(ship, p.trail[i], p.trail[i + 1], p.trail[i + 2], 1, al);
      }
      const blink = p.invuln > 0 && p.dashT <= 0 && g.ult.aegis <= 0 ? (Math.sin(this.time * 40) > 0 ? 0.35 : 1) : 1;
      draw(p.flash > 0 ? SPR.shipFlash : ship, p.x, p.y, p.face, 1, blink);
      // ультимейты на игроке
      ctx.setTransform(k, 0, 0, k, tx, ty);
      ctx.globalCompositeOperation = 'lighter';
      if (g.ult.aegis > 0) {
        const R = 140 * g.S.area;
        ctx.strokeStyle = rgba('#ffd23d', 0.55 + 0.25 * Math.sin(this.time * 10));
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(p.x, p.y, R, 0, TAU); ctx.stroke();
        ctx.fillStyle = rgba('#ffd23d', 0.07);
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = this.time * 1.5 + (i / 6) * TAU;
          ctx.moveTo(p.x + Math.cos(a) * (R - 10), p.y + Math.sin(a) * (R - 10));
          ctx.arc(p.x, p.y, R - 10, a, a + 0.6);
        }
        ctx.stroke();
      }
      if (g.ult.overdrive > 0) {
        ctx.strokeStyle = rgba('#36f1ff', 0.5 + 0.4 * Math.sin(this.time * 18));
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(p.x, p.y, 24 + Math.sin(this.time * 12) * 3, 0, TAU); ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    // чёрные дыры
    for (const h of g.holes) {
      ctx.setTransform(k, 0, 0, k, tx, ty);
      const grow = Math.min(1, h.t / 0.3);
      ctx.fillStyle = 'rgba(0,0,0,0.85)';
      ctx.beginPath(); ctx.arc(h.x, h.y, 46 * grow, 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineWidth = 4;
      for (let i = 0; i < 3; i++) {
        ctx.strokeStyle = rgba(i === 1 ? '#ff4d6d' : '#b36bff', 0.6);
        ctx.beginPath();
        const a = this.time * (4 + i) + i * 2;
        ctx.arc(h.x, h.y, (52 + i * 14) * grow, a, a + 3.6);
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    // снаряды игрока (аддитивно)
    ctx.globalCompositeOperation = 'lighter';
    for (const o of g.shots) {
      if (o.k === 'mine') continue;
      if (!vis(o.x, o.y)) continue;
      if (o.k === 'bolt') draw(SPR[o.spr], o.x, o.y, o.a, o.r / 5);
      else if (o.k === 'missile') draw(SPR.missile, o.x, o.y, o.a, o.w.evo ? 1.3 : 1);
      else if (o.k === 'disc') draw(SPR.disc, o.x, o.y, o.spin, o.size / 12);
    }
    // клинки
    for (const w of g.weapons) {
      if (w.id !== 'orbit') continue;
      const s = w.s.size / 11;
      for (let i = 0; i < w.blades.length; i += 3) draw(SPR.blade, w.blades[i], w.blades[i + 1], w.blades[i + 2], s);
    }
    // лучи
    ctx.setTransform(k, 0, 0, k, tx, ty);
    const beam = (a, len, width, alpha, col) => {
      const ex = p.x + Math.cos(a) * len, ey = p.y + Math.sin(a) * len;
      ctx.strokeStyle = rgba(col, 0.35 * alpha);
      ctx.lineWidth = width * 1.8;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.strokeStyle = rgba(col, 0.9 * alpha);
      ctx.lineWidth = width * 0.8;
      ctx.stroke();
      ctx.strokeStyle = `rgba(255,255,255,${0.9 * alpha})`;
      ctx.lineWidth = width * 0.3;
      ctx.stroke();
    };
    for (const b of g.beams) {
      const f = b.t / b.dur;
      const al = f < 0.15 ? f / 0.15 : f > 0.75 ? (1 - f) / 0.25 : 1;
      beam(b.a, b.len, b.w * (0.7 + 0.3 * al), al, '#3dff9e');
    }
    for (const w of g.weapons) {
      if (w.id === 'laser' && w.evo && w.rays) for (const a of w.rays) beam(a, w.s.len, w.s.w * (0.9 + 0.1 * Math.sin(this.time * 30)), 0.9, '#3dff9e');
    }

    // частицы
    const P = parts;
    for (let i = 0; i < P.n; i++) {
      const x = P.x[i], y = P.y[i];
      if (x < cx - hw || x > cx + hw || y < cy - hh || y > cy + hh) continue;
      const f = P.life[i] / P.maxLife[i];
      const s = P.size[i] * (0.4 + 0.6 * f) / 16;
      const spr = dot(P.col[i]);
      ctx.globalAlpha = f;
      ctx.setTransform(k * s, 0, 0, k * s, tx + x * k, ty + y * k);
      ctx.drawImage(spr, -16, -16, 32, 32);
    }
    ctx.globalAlpha = 1;

    // эффекты
    ctx.setTransform(k, 0, 0, k, tx, ty);
    for (const f of fx) {
      const t = f.t / f.dur;
      if (f.k === 'ring') {
        const x = f.follow ? p.x : f.x, y = f.follow ? p.y : f.y;
        const r = f.r0 + (f.r1 - f.r0) * (1 - (1 - t) * (1 - t));
        ctx.strokeStyle = rgba(f.col, (1 - t) * 0.9);
        ctx.lineWidth = f.w * (1 - t * 0.6);
        ctx.beginPath(); ctx.arc(x, y, Math.max(1, r), 0, TAU); ctx.stroke();
      } else if (f.k === 'flash') {
        drawS(SPR.glow, f.x, f.y, f.r / 50 * (0.6 + t * 0.6), (1 - t) * 0.8);
        ctx.setTransform(k, 0, 0, k, tx, ty);
      } else if (f.k === 'bolt') {
        const pts = f.pts;
        const al = 1 - t;
        ctx.beginPath();
        ctx.moveTo(pts[0], pts[1]);
        for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
        ctx.strokeStyle = rgba(f.col, 0.45 * al);
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.strokeStyle = `rgba(255,255,255,${al})`;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';

    // пули врагов
    for (const o of g.bullets) {
      if (!vis(o.x, o.y)) continue;
      drawS(SPR[o.spr], o.x, o.y, o.r / (o.spr === 'ebullet' ? 6 : 7.5));
    }

    // цифры урона (экранные координаты)
    if (settings.dmgNums && nums.length) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const n of nums) {
        const sx = this.sx(n.x), sy = this.sy(n.y);
        const al = n.t < 0.55 ? 1 : 1 - (n.t - 0.55) / 0.2;
        const pop = n.t < 0.08 ? 1 + (0.08 - n.t) * 6 : 1;
        const fs = Math.round((n.crit ? 19 : 13) * pop);
        ctx.font = `800 ${fs}px "Exo 2", system-ui, sans-serif`;
        ctx.globalAlpha = Math.max(0, al);
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillText(n.v, sx + 1.2, sy + 1.5);
        ctx.fillStyle = n.col;
        ctx.fillText(n.v, sx, sy);
      }
      ctx.globalAlpha = 1;
    }

    // указатели за краем экрана
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const pointer = (x, y, col, size) => {
      const sx = this.sx(x), sy = this.sy(y);
      const m = 26;
      if (sx > m && sx < this.vw - m && sy > m && sy < this.vh - m) return;
      const cxs = this.vw / 2, cys = this.vh / 2;
      const a = Math.atan2(sy - cys, sx - cxs);
      const px = clamp(sx, m, this.vw - m), py = clamp(sy, m + 40, this.vh - m);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(a);
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.65 + 0.35 * Math.sin(this.time * 8);
      ctx.beginPath(); ctx.moveTo(size, 0); ctx.lineTo(-size * 0.7, size * 0.7); ctx.lineTo(-size * 0.3, 0); ctx.lineTo(-size * 0.7, -size * 0.7); ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    if (g.boss && !g.boss.dead) pointer(g.boss.x, g.boss.y, g.boss.color, 16);
    for (const o of g.pickups) if (o.type === 'chest') pointer(o.x, o.y, '#ffd23d', 12);
    ctx.globalAlpha = 1;
  }

  drawBoss(ctx, e, k, tx, ty, draw) {
    const spr = SPR.boss[e.type];
    const alpha = e.alpha == null ? 1 : e.alpha;
    ctx.setTransform(k, 0, 0, k, tx, ty);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 3;
    if (e.type === 'colossus') {
      ctx.strokeStyle = rgba(e.color, 0.8);
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = -e.rot * 2 + (i / 3) * TAU;
        const x = e.x + Math.cos(a) * 22, y = e.y + Math.sin(a) * 22;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath(); ctx.stroke();
    } else if (e.type === 'weaver') {
      for (let i = 0; i < 4; i++) {
        const a = e.rot * 2.5 + (i / 4) * TAU;
        const x = e.x + Math.cos(a) * 58, y = e.y + Math.sin(a) * 58;
        ctx.fillStyle = rgba(e.color, 0.9);
        ctx.beginPath(); ctx.arc(x, y, 6, 0, TAU); ctx.fill();
        ctx.strokeStyle = rgba(e.color, 0.3);
        ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(x, y); ctx.stroke();
      }
    } else {
      for (let i = 0; i < 3; i++) {
        ctx.strokeStyle = rgba(i === 1 ? '#ffffff' : e.color, 0.6);
        ctx.lineWidth = 4;
        ctx.beginPath();
        const a = e.rot * (i % 2 ? -1.5 : 1) + i;
        ctx.arc(e.x, e.y, 78 + i * 12, a, a + 2.2);
        ctx.stroke();
      }
      const pulse = 14 + Math.sin(this.time * 6) * 4 + (e.phase - 1) * 4;
      ctx.fillStyle = rgba('#ffffff', 0.9);
      ctx.beginPath(); ctx.arc(e.x, e.y, pulse * 0.5, 0, TAU); ctx.fill();
      ctx.fillStyle = rgba(e.color, 0.5);
      ctx.beginPath(); ctx.arc(e.x, e.y, pulse, 0, TAU); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    draw(spr, e.x, e.y, e.type === 'weaver' ? e.rot * 1.5 : e.rot * 0.5, 1, alpha);
    if (e.flash > 0) {
      ctx.globalCompositeOperation = 'lighter';
      draw(SPR.bossFlash, e.x, e.y, 0, e.r / 60, 0.6);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.globalAlpha = 1;
  }
}
