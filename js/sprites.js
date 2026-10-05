// Предрендер неоновых спрайтов в offscreen-канвасы (shadowBlur — один раз, а не каждый кадр)
import { ENEMIES, BOSSES, CHARS } from './data.js';
import { TAU } from './util.js';

export const SPR = { enemy: {}, flash: {}, ship: {}, dots: new Map(), boss: {} };
let RES = 2;

export function hexRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export function rgba(hex, a) {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}
export function mixWhite(hex, t) {
  const [r, g, b] = hexRgb(hex);
  const m = (v) => Math.round(v + (255 - v) * t);
  return `rgb(${m(r)},${m(g)},${m(b)})`;
}

function mk(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.ceil(w * RES));
  c.height = Math.max(2, Math.ceil(h * RES));
  const x = c.getContext('2d');
  x.scale(RES, RES);
  x.translate(w / 2, h / 2);
  x.lineJoin = 'round';
  x.lineCap = 'round';
  draw(x);
  c.w = w; c.h = h;
  return c;
}

function poly(x, n, r, rot = 0) {
  x.beginPath();
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * TAU;
    const px = Math.cos(a) * r, py = Math.sin(a) * r;
    i ? x.lineTo(px, py) : x.moveTo(px, py);
  }
  x.closePath();
}

function shapePath(x, shape, r) {
  x.beginPath();
  switch (shape) {
    case 'tri':
      x.moveTo(r, 0); x.lineTo(-r * 0.8, r * 0.78); x.lineTo(-r * 0.4, 0); x.lineTo(-r * 0.8, -r * 0.78); x.closePath(); break;
    case 'dia':
      x.moveTo(r, 0); x.lineTo(0, r * 0.7); x.lineTo(-r, 0); x.lineTo(0, -r * 0.7); x.closePath(); break;
    case 'sq': {
      const s = r * 0.82, c = r * 0.3;
      x.moveTo(-s + c, -s); x.lineTo(s - c, -s); x.lineTo(s, -s + c); x.lineTo(s, s - c);
      x.lineTo(s - c, s); x.lineTo(-s + c, s); x.lineTo(-s, s - c); x.lineTo(-s, -s + c); x.closePath(); break;
    }
    case 'pent': poly(x, 5, r, 0); break;
    case 'arrow':
      x.moveTo(r * 1.05, 0); x.lineTo(-r, r * 0.9); x.lineTo(-r * 0.35, 0); x.lineTo(-r, -r * 0.9); x.closePath(); break;
    case 'hex': poly(x, 6, r, 0); break;
    case 'circ': x.arc(0, 0, r, 0, TAU); break;
  }
}

function detail(x, shape, r, col) {
  x.fillStyle = col; x.strokeStyle = col;
  x.lineWidth = 1.6;
  switch (shape) {
    case 'tri': x.beginPath(); x.arc(r * 0.15, 0, r * 0.18, 0, TAU); x.fill(); break;
    case 'sq': x.beginPath(); x.rect(-r * 0.35, -r * 0.35, r * 0.7, r * 0.7); x.stroke(); break;
    case 'pent': x.beginPath(); x.arc(0, 0, r * 0.28, 0, TAU); x.fill(); break;
    case 'hex':
      x.beginPath();
      for (let i = 0; i < 3; i++) { const a = i * TAU / 3 + Math.PI / 6; x.moveTo(0, 0); x.lineTo(Math.cos(a) * r * 0.7, Math.sin(a) * r * 0.7); }
      x.stroke(); break;
    case 'circ': x.beginPath(); x.arc(0, 0, r * 0.42, 0, TAU); x.fill(); break;
    case 'arrow': x.beginPath(); x.moveTo(r * 0.5, 0); x.lineTo(-r * 0.1, 0); x.stroke(); break;
  }
}

function neonShape(shape, r, color, white) {
  const pad = 9;
  return mk((r + pad) * 2, (r + pad) * 2, (x) => {
    x.shadowColor = white ? '#ffffff' : color;
    x.shadowBlur = 10 * RES;
    shapePath(x, shape, r);
    x.fillStyle = white ? 'rgba(255,255,255,0.95)' : rgba(color, 0.22);
    x.fill();
    x.lineWidth = 2.6;
    x.strokeStyle = white ? '#ffffff' : color;
    x.stroke();
    x.shadowBlur = 0;
    x.lineWidth = 1;
    x.strokeStyle = white ? '#ffffff' : mixWhite(color, 0.55);
    shapePath(x, shape, r);
    x.stroke();
    if (!white) detail(x, shape, r, mixWhite(color, 0.4));
  });
}

function shipSprite(color) {
  return mk(54, 54, (x) => {
    x.shadowColor = color; x.shadowBlur = 12 * RES;
    x.beginPath();
    x.moveTo(17, 0); x.lineTo(-10, 12); x.lineTo(-5, 0); x.lineTo(-10, -12); x.closePath();
    x.fillStyle = rgba(color, 0.28); x.fill();
    x.lineWidth = 2.6; x.strokeStyle = color; x.stroke();
    x.shadowBlur = 0;
    x.lineWidth = 1.1; x.strokeStyle = mixWhite(color, 0.7); x.stroke();
    // кабина
    x.beginPath(); x.moveTo(8, 0); x.lineTo(0, 3.5); x.lineTo(0, -3.5); x.closePath();
    x.fillStyle = '#ffffff'; x.fill();
    // крылья-фонари
    x.fillStyle = mixWhite(color, 0.5);
    x.fillRect(-9, 9.5, 3, 2); x.fillRect(-9, -11.5, 3, 2);
  });
}

function dotSprite(color) {
  return mk(32, 32, (x) => {
    const g = x.createRadialGradient(0, 0, 0, 0, 0, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, rgba(color, 1));
    g.addColorStop(0.5, rgba(color, 0.35));
    g.addColorStop(1, rgba(color, 0));
    x.fillStyle = g;
    x.fillRect(-16, -16, 32, 32);
  });
}

export function dot(color) {
  let s = SPR.dots.get(color);
  if (!s) { s = dotSprite(color); SPR.dots.set(color, s); }
  return s;
}

function gemSprite(color, r) {
  return mk(r * 2 + 14, r * 2 + 14, (x) => {
    x.shadowColor = color; x.shadowBlur = 8 * RES;
    x.beginPath(); x.moveTo(0, -r * 1.25); x.lineTo(r * 0.85, 0); x.lineTo(0, r * 1.25); x.lineTo(-r * 0.85, 0); x.closePath();
    x.fillStyle = rgba(color, 0.55); x.fill();
    x.lineWidth = 1.8; x.strokeStyle = color; x.stroke();
    x.shadowBlur = 0;
    x.beginPath(); x.moveTo(0, -r * 1.25); x.lineTo(r * 0.3, 0); x.lineTo(0, r * 1.25);
    x.strokeStyle = 'rgba(255,255,255,0.85)'; x.lineWidth = 1; x.stroke();
  });
}

export function buildSprites(res) {
  RES = Math.max(1, Math.min(3, res));
  SPR.dots.clear();
  for (const [id, d] of Object.entries(ENEMIES)) {
    SPR.enemy[id] = neonShape(d.shape, d.r, d.color, false);
    SPR.flash[id] = neonShape(d.shape, d.r, d.color, true);
  }
  for (const [id, c] of Object.entries(CHARS)) SPR.ship[id] = shipSprite(c.color);
  SPR.shipFlash = mk(54, 54, (x) => {
    x.beginPath(); x.moveTo(17, 0); x.lineTo(-10, 12); x.lineTo(-5, 0); x.lineTo(-10, -12); x.closePath();
    x.fillStyle = '#fff'; x.fill();
  });

  // снаряды игрока
  const bolt = (col, len, w) => mk(len + 16, w + 16, (x) => {
    x.shadowColor = col; x.shadowBlur = 10 * RES;
    x.beginPath(); x.moveTo(-len / 2, 0); x.lineTo(len / 2, 0);
    x.lineWidth = w; x.strokeStyle = col; x.stroke();
    x.shadowBlur = 0;
    x.lineWidth = w * 0.45; x.strokeStyle = '#fff'; x.stroke();
  });
  SPR.bolt = bolt('#36f1ff', 16, 5);
  SPR.hyper = bolt('#9ffcff', 26, 7);
  SPR.ebullet = mk(28, 28, (x) => {
    x.shadowColor = '#ff2e88'; x.shadowBlur = 10 * RES;
    x.beginPath(); x.arc(0, 0, 6, 0, TAU); x.fillStyle = '#ff2e88'; x.fill();
    x.shadowBlur = 0;
    x.beginPath(); x.arc(0, 0, 3.2, 0, TAU); x.fillStyle = '#fff'; x.fill();
  });
  SPR.ebulletO = mk(32, 32, (x) => {
    x.shadowColor = '#ff8a1f'; x.shadowBlur = 12 * RES;
    x.beginPath(); x.arc(0, 0, 8, 0, TAU); x.fillStyle = '#ff8a1f'; x.fill();
    x.shadowBlur = 0;
    x.beginPath(); x.arc(0, 0, 4, 0, TAU); x.fillStyle = '#fff6d0'; x.fill();
  });
  SPR.ebulletP = mk(32, 32, (x) => {
    x.shadowColor = '#c45dff'; x.shadowBlur = 12 * RES;
    x.beginPath(); x.arc(0, 0, 7, 0, TAU); x.fillStyle = '#c45dff'; x.fill();
    x.shadowBlur = 0;
    x.beginPath(); x.arc(0, 0, 3.5, 0, TAU); x.fillStyle = '#fff'; x.fill();
  });
  SPR.missile = mk(30, 20, (x) => {
    x.shadowColor = '#ff8a1f'; x.shadowBlur = 8 * RES;
    x.beginPath(); x.moveTo(8, 0); x.lineTo(-6, 4.5); x.lineTo(-3, 0); x.lineTo(-6, -4.5); x.closePath();
    x.fillStyle = '#ffb36b'; x.fill();
    x.shadowBlur = 0; x.fillStyle = '#fff'; x.beginPath(); x.arc(3, 0, 1.6, 0, TAU); x.fill();
  });
  SPR.disc = mk(40, 40, (x) => {
    x.shadowColor = '#4da6ff'; x.shadowBlur = 10 * RES;
    x.beginPath(); x.arc(0, 0, 12, 0, TAU); x.lineWidth = 3; x.strokeStyle = '#4da6ff'; x.stroke();
    x.fillStyle = rgba('#4da6ff', 0.25); x.fill();
    x.shadowBlur = 0;
    x.beginPath();
    for (let i = 0; i < 3; i++) { const a = i * TAU / 3; x.moveTo(0, 0); x.lineTo(Math.cos(a) * 11, Math.sin(a) * 11); }
    x.lineWidth = 2; x.strokeStyle = '#cfe6ff'; x.stroke();
    x.beginPath(); x.arc(0, 0, 3, 0, TAU); x.fillStyle = '#fff'; x.fill();
  });
  SPR.mine = mk(34, 34, (x) => {
    x.shadowColor = '#ff3d5a'; x.shadowBlur = 10 * RES;
    x.beginPath(); x.arc(0, 0, 8, 0, TAU); x.lineWidth = 2.4; x.strokeStyle = '#ff3d5a'; x.stroke();
    x.fillStyle = rgba('#ff3d5a', 0.3); x.fill();
    x.shadowBlur = 0;
    x.beginPath();
    for (let i = 0; i < 4; i++) { const a = i * TAU / 4 + Math.PI / 4; x.moveTo(Math.cos(a) * 8, Math.sin(a) * 8); x.lineTo(Math.cos(a) * 12, Math.sin(a) * 12); }
    x.strokeStyle = '#ff3d5a'; x.lineWidth = 2; x.stroke();
    x.beginPath(); x.arc(0, 0, 3, 0, TAU); x.fillStyle = '#fff'; x.fill();
  });
  SPR.blade = mk(40, 24, (x) => {
    x.shadowColor = '#ffd23d'; x.shadowBlur = 10 * RES;
    x.beginPath(); x.moveTo(13, 0); x.lineTo(0, 5); x.lineTo(-13, 0); x.lineTo(0, -5); x.closePath();
    x.fillStyle = rgba('#ffd23d', 0.5); x.fill();
    x.lineWidth = 2; x.strokeStyle = '#ffd23d'; x.stroke();
    x.shadowBlur = 0;
    x.beginPath(); x.moveTo(11, 0); x.lineTo(-11, 0); x.lineWidth = 1.2; x.strokeStyle = '#fff'; x.stroke();
  });

  // подбираемое
  SPR.gem = [gemSprite('#5dffb0', 4.5), gemSprite('#4da6ff', 5.5), gemSprite('#c45dff', 7), gemSprite('#ff4d6d', 9)];
  SPR.crystal = mk(30, 30, (x) => {
    x.shadowColor = '#9ffcff'; x.shadowBlur = 10 * RES;
    poly(x, 6, 8, Math.PI / 6);
    x.fillStyle = rgba('#9ffcff', 0.45); x.fill();
    x.lineWidth = 2; x.strokeStyle = '#d6feff'; x.stroke();
    x.shadowBlur = 0;
    x.beginPath(); x.moveTo(0, -8); x.lineTo(0, 8); x.moveTo(-7, -4); x.lineTo(7, 4);
    x.strokeStyle = 'rgba(255,255,255,0.7)'; x.lineWidth = 1; x.stroke();
  });
  SPR.heart = mk(34, 34, (x) => {
    x.shadowColor = '#ff3d5a'; x.shadowBlur = 12 * RES;
    x.beginPath();
    x.moveTo(0, 9);
    x.bezierCurveTo(-14, -1, -8, -13, 0, -5);
    x.bezierCurveTo(8, -13, 14, -1, 0, 9);
    x.fillStyle = '#ff3d5a'; x.fill();
    x.shadowBlur = 0; x.lineWidth = 1.4; x.strokeStyle = '#ffd0d8'; x.stroke();
  });
  SPR.magnet = mk(34, 34, (x) => {
    x.shadowColor = '#5dffb0'; x.shadowBlur = 12 * RES;
    x.beginPath(); x.arc(0, 0, 7, Math.PI, 0, true);
    x.lineWidth = 5; x.strokeStyle = '#5dffb0'; x.stroke();
    x.beginPath(); x.moveTo(-7, 0); x.lineTo(-7, -7); x.moveTo(7, 0); x.lineTo(7, -7); x.stroke();
    x.shadowBlur = 0;
    x.lineWidth = 5; x.strokeStyle = '#ffffff';
    x.beginPath(); x.moveTo(-7, -5); x.lineTo(-7, -8); x.moveTo(7, -5); x.lineTo(7, -8); x.stroke();
  });
  SPR.bomb = mk(34, 34, (x) => {
    x.shadowColor = '#ffe23b'; x.shadowBlur = 12 * RES;
    x.beginPath(); x.arc(0, 0, 9, 0, TAU); x.fillStyle = rgba('#ffe23b', 0.3); x.fill();
    x.lineWidth = 2.2; x.strokeStyle = '#ffe23b'; x.stroke();
    x.shadowBlur = 0; x.fillStyle = '#ffe23b';
    for (let i = 0; i < 3; i++) {
      const a = i * TAU / 3 - Math.PI / 2;
      x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, 7, a - 0.5, a + 0.5); x.closePath(); x.fill();
    }
    x.beginPath(); x.arc(0, 0, 2.2, 0, TAU); x.fillStyle = '#fff'; x.fill();
  });
  SPR.chest = mk(48, 44, (x) => {
    x.shadowColor = '#ffd23d'; x.shadowBlur = 16 * RES;
    x.beginPath(); x.rect(-14, -8, 28, 18); x.fillStyle = rgba('#ffd23d', 0.3); x.fill();
    x.lineWidth = 2.5; x.strokeStyle = '#ffd23d'; x.stroke();
    x.beginPath(); x.moveTo(-14, -8); x.quadraticCurveTo(0, -20, 14, -8); x.stroke();
    x.shadowBlur = 0;
    x.beginPath(); x.moveTo(-14, -1); x.lineTo(14, -1); x.strokeStyle = '#fff2b0'; x.lineWidth = 1.2; x.stroke();
    x.beginPath(); x.rect(-3, -4, 6, 7); x.fillStyle = '#fff'; x.fill();
  });

  // мягкое свечение
  SPR.glow = mk(128, 128, (x) => {
    const g = x.createRadialGradient(0, 0, 0, 0, 0, 64);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(-64, -64, 128, 128);
  });
  SPR.light = mk(256, 256, (x) => {
    const g = x.createRadialGradient(0, 0, 0, 0, 0, 128);
    g.addColorStop(0, 'rgba(54,241,255,0.16)');
    g.addColorStop(0.5, 'rgba(90,60,255,0.06)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(-128, -128, 256, 256);
  });

  // боссы
  SPR.boss.colossus = mk(130, 130, (x) => {
    const c = BOSSES.colossus.color;
    x.shadowColor = c; x.shadowBlur = 18 * RES;
    poly(x, 6, 46, 0); x.fillStyle = rgba(c, 0.22); x.fill();
    x.lineWidth = 4; x.strokeStyle = c; x.stroke();
    x.shadowBlur = 0;
    poly(x, 6, 34, Math.PI / 6); x.lineWidth = 2; x.strokeStyle = mixWhite(c, 0.4); x.stroke();
    poly(x, 6, 46, 0); x.lineWidth = 1.2; x.strokeStyle = mixWhite(c, 0.7); x.stroke();
  });
  SPR.boss.weaver = mk(120, 120, (x) => {
    const c = BOSSES.weaver.color;
    x.shadowColor = c; x.shadowBlur = 18 * RES;
    x.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = i * TAU / 8, rr = i % 2 ? 18 : 40;
      i ? x.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : x.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    x.closePath(); x.fillStyle = rgba(c, 0.25); x.fill();
    x.lineWidth = 3.5; x.strokeStyle = c; x.stroke();
    x.shadowBlur = 0;
    x.beginPath(); x.arc(0, 0, 10, 0, TAU); x.fillStyle = mixWhite(c, 0.6); x.fill();
  });
  SPR.boss.core = mk(170, 170, (x) => {
    const c = BOSSES.core.color;
    x.shadowColor = c; x.shadowBlur = 22 * RES;
    x.beginPath();
    for (let i = 0; i < 24; i++) {
      const a = i * TAU / 24, rr = i % 2 ? 54 : 66;
      i ? x.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : x.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    x.closePath(); x.fillStyle = rgba(c, 0.2); x.fill();
    x.lineWidth = 3.5; x.strokeStyle = c; x.stroke();
    x.shadowBlur = 0;
    x.beginPath(); x.arc(0, 0, 40, 0, TAU); x.lineWidth = 2; x.strokeStyle = mixWhite(c, 0.5); x.stroke();
  });
  SPR.bossFlash = mk(170, 170, (x) => {
    x.beginPath(); x.arc(0, 0, 60, 0, TAU); x.fillStyle = 'rgba(255,255,255,0.5)'; x.fill();
  });
}

// Иконка корабля для меню (на отдельном канвасе нужного размера)
export function drawShipIcon(canvas, charId) {
  const c = CHARS[charId];
  const ctx = canvas.getContext('2d');
  const s = canvas.width;
  ctx.clearRect(0, 0, s, canvas.height);
  ctx.save();
  ctx.translate(s / 2, canvas.height / 2);
  ctx.rotate(-Math.PI / 2);
  const k = s / 54;
  ctx.scale(k, k);
  ctx.lineJoin = 'round';
  ctx.shadowColor = c.color; ctx.shadowBlur = 14 * k;
  ctx.beginPath(); ctx.moveTo(17, 0); ctx.lineTo(-10, 12); ctx.lineTo(-5, 0); ctx.lineTo(-10, -12); ctx.closePath();
  ctx.fillStyle = rgba(c.color, 0.28); ctx.fill();
  ctx.lineWidth = 2.4; ctx.strokeStyle = c.color; ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(0, 3.5); ctx.lineTo(0, -3.5); ctx.closePath();
  ctx.fillStyle = '#fff'; ctx.fill();
  ctx.restore();
}
