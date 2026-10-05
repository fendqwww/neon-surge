// Частицы, всплывающие цифры урона и разовые визуальные эффекты (пулы без аллокаций)
import { TAU, rand } from './util.js';

const MAXP = 1600;
export const parts = {
  n: 0, max: MAXP,
  x: new Float32Array(MAXP), y: new Float32Array(MAXP),
  vx: new Float32Array(MAXP), vy: new Float32Array(MAXP),
  life: new Float32Array(MAXP), maxLife: new Float32Array(MAXP),
  size: new Float32Array(MAXP), drag: new Float32Array(MAXP),
  col: new Array(MAXP).fill('#fff'),
  limit: MAXP,
};

export function spawnPart(x, y, vx, vy, life, size, col, drag = 2.5) {
  const p = parts;
  if (p.n >= p.limit) return;
  const i = p.n++;
  p.x[i] = x; p.y[i] = y; p.vx[i] = vx; p.vy[i] = vy;
  p.life[i] = life; p.maxLife[i] = life; p.size[i] = size; p.col[i] = col; p.drag[i] = drag;
}

export function burst(x, y, col, n, speed = 200, life = 0.5, size = 9) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, s = speed * (0.3 + Math.random() * 0.9);
    spawnPart(x, y, Math.cos(a) * s, Math.sin(a) * s, life * (0.6 + Math.random() * 0.6), size * (0.6 + Math.random() * 0.7), col);
  }
}

export function updateParts(dt) {
  const p = parts;
  let i = 0;
  while (i < p.n) {
    p.life[i] -= dt;
    if (p.life[i] <= 0) {
      const j = --p.n;
      if (i !== j) {
        p.x[i] = p.x[j]; p.y[i] = p.y[j]; p.vx[i] = p.vx[j]; p.vy[i] = p.vy[j];
        p.life[i] = p.life[j]; p.maxLife[i] = p.maxLife[j]; p.size[i] = p.size[j];
        p.col[i] = p.col[j]; p.drag[i] = p.drag[j];
      }
      continue;
    }
    const f = Math.max(0, 1 - p.drag[i] * dt);
    p.vx[i] *= f; p.vy[i] *= f;
    p.x[i] += p.vx[i] * dt; p.y[i] += p.vy[i] * dt;
    i++;
  }
}

// цифры урона
export const nums = [];
const MAXN = 70;
export function spawnNum(x, y, v, crit, col) {
  if (nums.length >= MAXN) nums.shift();
  nums.push({ x: x + rand(-6, 6), y: y - 6, v: Math.round(v), crit, col: col || (crit ? '#ffe23b' : '#ffffff'), t: 0, vy: -60 - (crit ? 30 : 0) });
}
export function updateNums(dt) {
  for (let i = nums.length - 1; i >= 0; i--) {
    const n = nums[i];
    n.t += dt;
    n.y += n.vy * dt;
    n.vy *= 1 - 3 * dt;
    if (n.t > 0.75) nums.splice(i, 1);
  }
}

// эффекты: кольца, молнии, вспышки
export const fx = [];
export function addFx(o) { fx.push(o); return o; }
export function updateFx(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i];
    f.t += dt;
    if (f.t >= f.dur) fx.splice(i, 1);
  }
}

export function lightningPts(x1, y1, x2, y2) {
  const pts = [x1, y1];
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const segs = Math.max(3, Math.min(9, Math.floor(len / 22)));
  const nx = -dy / (len || 1), ny = dx / (len || 1);
  for (let i = 1; i < segs; i++) {
    const t = i / segs;
    const off = (Math.random() - 0.5) * Math.min(28, len * 0.25);
    pts.push(x1 + dx * t + nx * off, y1 + dy * t + ny * off);
  }
  pts.push(x2, y2);
  return pts;
}

export function clearFx() {
  parts.n = 0;
  nums.length = 0;
  fx.length = 0;
}
