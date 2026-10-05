// Общие утилиты: математика, случайность, пространственный хеш
export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const rand = (a, b) => a + Math.random() * (b - a);
export const randi = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
export const pick = (arr) => arr[(Math.random() * arr.length) | 0];
export const chance = (p) => Math.random() < p;

export function angDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

export function weightedPick(items, weightOf) {
  let sum = 0;
  for (const it of items) sum += weightOf(it);
  let r = Math.random() * sum;
  for (const it of items) {
    r -= weightOf(it);
    if (r <= 0) return it;
  }
  return items[items.length - 1];
}

// расстояние от точки до отрезка (квадрат)
export function segDist2(px, py, ax, ay, bx, by) {
  const abx = bx - ax, aby = by - ay;
  const len2 = abx * abx + aby * aby || 1;
  let t = ((px - ax) * abx + (py - ay) * aby) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = ax + abx * t - px, dy = ay + aby * t - py;
  return dx * dx + dy * dy;
}

export function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

export function fmtNum(n) {
  n = Math.round(n);
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e4) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

// Пространственный хеш с фиксированной таблицей бакетов (без аллокаций в кадре)
export class SpatialHash {
  constructor(cell = 64, size = 4096) {
    this.cs = cell;
    this.size = size;
    this.mask = size - 1;
    this.b = [];
    for (let i = 0; i < size; i++) this.b.push([]);
    this.used = [];
    this.stamp = 1;
  }
  key(ix, iy) {
    return (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663)) & this.mask;
  }
  clear() {
    for (let i = 0; i < this.used.length; i++) this.b[this.used[i]].length = 0;
    this.used.length = 0;
  }
  insert(o) {
    const k = this.key(Math.floor(o.x / this.cs), Math.floor(o.y / this.cs));
    const arr = this.b[k];
    if (arr.length === 0) this.used.push(k);
    arr.push(o);
  }
  // собирает уникальные объекты в радиусе (грубо, по клеткам) в out
  query(x, y, r, out) {
    out.length = 0;
    const cs = this.cs;
    const x0 = Math.floor((x - r) / cs), x1 = Math.floor((x + r) / cs);
    const y0 = Math.floor((y - r) / cs), y1 = Math.floor((y + r) / cs);
    const st = ++this.stamp;
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        const arr = this.b[this.key(ix, iy)];
        for (let i = 0; i < arr.length; i++) {
          const o = arr[i];
          if (o.qs !== st) { o.qs = st; out.push(o); }
        }
      }
    }
    return out;
  }
}
