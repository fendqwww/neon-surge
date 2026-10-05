// Все игровые определения: оружие, пассивки, враги, боссы, корабли, магазин, сценарий забега

export const RUN_LENGTH = 600; // 10 минут
export const MAX_WEAPONS = 6;
export const MAX_PASSIVES = 6;

export const WEAPONS = {
  pulse: {
    name: 'Импульсный бластер', color: '#36f1ff', usesAmt: true,
    desc: 'Стреляет зарядами в ближайшего врага.',
    lv: [
      { dmg: 11, cd: 0.62, amt: 1, pierce: 0, spd: 620, size: 5 },
      { dmg: 11, cd: 0.62, amt: 2, pierce: 0, spd: 620, size: 5 },
      { dmg: 16, cd: 0.58, amt: 2, pierce: 1, spd: 650, size: 6 },
      { dmg: 16, cd: 0.55, amt: 3, pierce: 1, spd: 650, size: 6 },
      { dmg: 24, cd: 0.48, amt: 3, pierce: 2, spd: 700, size: 7 },
    ],
    up: ['', '+1 заряд', '+45% урона, пробивание', '+1 заряд', '+50% урона, пробивание, скорострельность'],
    evo: { name: 'Гиперлуч', with: 'haste', desc: 'Непрерывный поток пробивающих зарядов.',
      st: { dmg: 19, cd: 0.085, amt: 1, pierce: 4, spd: 950, size: 7 } },
  },
  orbit: {
    name: 'Орбитальные клинки', color: '#ffd23d', usesAmt: true,
    desc: 'Клинки вращаются вокруг корабля.',
    lv: [
      { dmg: 9, amt: 2, r: 70, spd: 3.0, size: 11 },
      { dmg: 9, amt: 3, r: 72, spd: 3.0, size: 11 },
      { dmg: 14, amt: 3, r: 84, spd: 3.2, size: 12 },
      { dmg: 14, amt: 4, r: 86, spd: 3.3, size: 12 },
      { dmg: 21, amt: 5, r: 92, spd: 4.0, size: 13 },
    ],
    up: ['', '+1 клинок', '+55% урона, шире орбита', '+1 клинок', '+50% урона, +1 клинок, быстрее'],
    evo: { name: 'Кольцо Сатурна', with: 'area', desc: 'Два встречных кольца клинков, отбрасывающих врагов.',
      st: { dmg: 26, amt: 6, r: 100, spd: 3.6, size: 15, ring2: 1 } },
  },
  arc: {
    name: 'Дуговой разряд', color: '#9d8cff', usesAmt: true,
    desc: 'Молния бьёт врага и перескакивает на соседних.',
    lv: [
      { dmg: 16, cd: 1.3, amt: 1, chain: 2, range: 380 },
      { dmg: 16, cd: 1.3, amt: 1, chain: 3, range: 380 },
      { dmg: 17, cd: 1.2, amt: 2, chain: 3, range: 400 },
      { dmg: 25, cd: 1.05, amt: 2, chain: 4, range: 400 },
      { dmg: 29, cd: 0.95, amt: 3, chain: 5, range: 420 },
    ],
    up: ['', '+1 перескок', '+1 молния', '+50% урона, быстрее', '+1 молния, +1 перескок'],
    evo: { name: 'Громовержец', with: 'focus', desc: 'Шквал цепных молний с повышенным шансом крита.',
      st: { dmg: 34, cd: 0.55, amt: 3, chain: 7, range: 460, crit: 0.25 } },
  },
  nova: {
    name: 'Нова', color: '#ff5ad1', usesAmt: false,
    desc: 'Волна энергии бьёт и отбрасывает всех вокруг.',
    lv: [
      { dmg: 20, cd: 2.8, r: 150, knock: 260 },
      { dmg: 20, cd: 2.6, r: 175, knock: 270 },
      { dmg: 30, cd: 2.5, r: 180, knock: 280 },
      { dmg: 30, cd: 2.1, r: 195, knock: 290 },
      { dmg: 45, cd: 1.9, r: 220, knock: 320 },
    ],
    up: ['', 'Больше радиус', '+50% урона', 'Чаще', '+50% урона, больше радиус'],
    evo: { name: 'Сверхновая', with: 'armor', desc: 'Огромная волна, которая ещё и замедляет врагов.',
      st: { dmg: 55, cd: 1.5, r: 280, knock: 380, slow: 1 } },
  },
  missile: {
    name: 'Рой ракет', color: '#ff8a1f', usesAmt: true,
    desc: 'Самонаводящиеся ракеты со взрывом по площади.',
    lv: [
      { dmg: 14, cd: 1.7, amt: 2, blast: 48 },
      { dmg: 14, cd: 1.7, amt: 3, blast: 48 },
      { dmg: 20, cd: 1.6, amt: 3, blast: 58 },
      { dmg: 20, cd: 1.5, amt: 5, blast: 60 },
      { dmg: 28, cd: 1.2, amt: 5, blast: 66 },
    ],
    up: ['', '+1 ракета', '+40% урона, больше взрыв', '+2 ракеты', '+40% урона, чаще'],
    evo: { name: 'Апокалипсис', with: 'multi', desc: 'Залп из десятка ракет с огромными взрывами.',
      st: { dmg: 32, cd: 1.0, amt: 10, blast: 82 } },
  },
  laser: {
    name: 'Призма-луч', color: '#3dff9e', usesAmt: true,
    desc: 'Мощный луч прожигает всех на линии.',
    lv: [
      { dmg: 8, cd: 2.6, amt: 1, len: 480, w: 12, dur: 0.4 },
      { dmg: 8, cd: 2.4, amt: 1, len: 520, w: 16, dur: 0.5 },
      { dmg: 11, cd: 2.4, amt: 2, len: 520, w: 16, dur: 0.5 },
      { dmg: 15, cd: 2.2, amt: 2, len: 560, w: 18, dur: 0.6 },
      { dmg: 18, cd: 1.9, amt: 3, len: 600, w: 20, dur: 0.8 },
    ],
    up: ['', 'Длиннее и толще', '+1 луч', '+35% урона', '+1 луч, дольше'],
    evo: { name: 'Луч смерти', with: 'might', desc: 'Вращающиеся лучи, которые никогда не гаснут.',
      st: { dmg: 13, amt: 2, len: 470, w: 22, rot: 1.25 } },
  },
  mine: {
    name: 'Плазменные мины', color: '#ff3d5a', usesAmt: true,
    desc: 'Мины взрываются, когда враг подходит близко.',
    lv: [
      { dmg: 30, cd: 1.6, amt: 1, blast: 70 },
      { dmg: 30, cd: 1.5, amt: 2, blast: 70 },
      { dmg: 45, cd: 1.5, amt: 2, blast: 78 },
      { dmg: 45, cd: 1.3, amt: 3, blast: 90 },
      { dmg: 65, cd: 1.1, amt: 3, blast: 96 },
    ],
    up: ['', '+1 мина', '+50% урона', '+1 мина, больше взрыв', '+45% урона, чаще'],
    evo: { name: 'Сингулярность', with: 'magnet', desc: 'Мины-гравиколодцы стягивают толпу и схлопываются.',
      st: { dmg: 90, cd: 1.4, amt: 2, blast: 130, pull: 210 } },
  },
  disc: {
    name: 'Диск-бумеранг', color: '#4da6ff', usesAmt: true,
    desc: 'Пробивающий диск летит вперёд и возвращается.',
    lv: [
      { dmg: 14, cd: 1.6, amt: 1, range: 300, size: 12, spd: 520 },
      { dmg: 14, cd: 1.6, amt: 2, range: 300, size: 12, spd: 520 },
      { dmg: 21, cd: 1.5, amt: 2, range: 330, size: 15, spd: 540 },
      { dmg: 21, cd: 1.4, amt: 3, range: 340, size: 15, spd: 540 },
      { dmg: 30, cd: 1.2, amt: 3, range: 370, size: 17, spd: 600 },
    ],
    up: ['', '+1 диск', '+50% урона, крупнее', '+1 диск', '+40% урона, быстрее'],
    evo: { name: 'Вихрь', with: 'thrust', desc: 'Шесть дисков разлетаются во все стороны.',
      st: { dmg: 34, cd: 1.3, amt: 6, range: 360, size: 20, spd: 560, all: 1 } },
  },
};

export const PASSIVES = {
  might:  { name: 'Мощь', max: 5, color: '#ff4d6d', desc: '+10% урона' },
  haste:  { name: 'Разгон', max: 5, color: '#36f1ff', desc: '−7% перезарядки' },
  area:   { name: 'Охват', max: 5, color: '#ffd23d', desc: '+10% зоны поражения' },
  multi:  { name: 'Боезапас', max: 2, color: '#ff8a1f', desc: '+1 снаряд всем оружиям' },
  thrust: { name: 'Ускорение', max: 5, color: '#4da6ff', desc: '+8% скорости движения' },
  magnet: { name: 'Магнит', max: 5, color: '#5dffb0', desc: '+30% радиуса сбора' },
  armor:  { name: 'Броня', max: 5, color: '#c0c8ff', desc: '−7% получаемого урона' },
  vital:  { name: 'Живучесть', max: 5, color: '#ff5a8a', desc: '+20 к макс. здоровью' },
  focus:  { name: 'Фокус', max: 5, color: '#fff23d', desc: '+6% шанс крита, +20% крит. урона' },
  growth: { name: 'Резонанс', max: 5, color: '#c45dff', desc: '+10% получаемого опыта' },
  regen:  { name: 'Нанороботы', max: 5, color: '#3dff9e', desc: '+0.4 ОЗ/сек регенерации' },
};

export function applyPassive(s, id, l) {
  switch (id) {
    case 'might': s.dmg += 0.10 * l; break;
    case 'haste': s.cd *= 1 - 0.07 * l; break;
    case 'area': s.area += 0.10 * l; break;
    case 'multi': s.amt += l; break;
    case 'thrust': s.speed += 0.08 * l; break;
    case 'magnet': s.magnet += 0.30 * l; break;
    case 'armor': s.armor += 0.07 * l; break;
    case 'vital': s.maxHp += 20 * l; break;
    case 'focus': s.crit += 0.06 * l; s.critMul += 0.2 * l; break;
    case 'growth': s.xp += 0.10 * l; break;
    case 'regen': s.regen += 0.4 * l; break;
  }
}

// Враги. shape определяет спрайт
export const ENEMIES = {
  drone:    { name: 'Дрон', hp: 8, spd: 86, r: 11, dmg: 7, xp: 1, color: '#ff2e88', shape: 'tri', mass: 1 },
  swarm:    { name: 'Рой', hp: 4, spd: 128, r: 7, dmg: 4, xp: 1, color: '#ffae2e', shape: 'dia', mass: 0.5 },
  shooter:  { name: 'Стрелок', hp: 22, spd: 70, r: 12, dmg: 6, xp: 2, color: '#7dff3a', shape: 'pent', mass: 1.2 },
  brute:    { name: 'Громила', hp: 70, spd: 54, r: 21, dmg: 11, xp: 5, color: '#a64dff', shape: 'sq', mass: 4 },
  dasher:   { name: 'Таран', hp: 20, spd: 74, r: 12, dmg: 11, xp: 2, color: '#ff4b3b', shape: 'arrow', mass: 1.2 },
  splitter: { name: 'Делитель', hp: 34, spd: 64, r: 16, dmg: 9, xp: 3, color: '#4d7cff', shape: 'hex', mass: 2 },
  bomber:   { name: 'Камикадзе', hp: 14, spd: 108, r: 12, dmg: 22, xp: 2, color: '#ffe23b', shape: 'circ', mass: 1 },
};

export const BOSSES = {
  colossus: { name: 'КОЛОСС', hp: 3200, r: 46, spd: 58, dmg: 20, color: '#ff8a1f' },
  weaver:   { name: 'ТКАЧ', hp: 16000, r: 38, spd: 120, dmg: 18, color: '#c45dff' },
  core:     { name: 'ЯДРО ПУСТОТЫ', hp: 48000, r: 62, spd: 45, dmg: 26, color: '#ff3b5c' },
};

export const CHARS = {
  spark: {
    name: 'Искра', cost: 0, weapon: 'pulse', color: '#36f1ff',
    desc: 'Сбалансированный штурмовик для любой тактики.',
    stats: {},
    statText: ['Стандартные характеристики'],
    ult: 'overdrive', ultName: 'Перегрузка', ultDesc: '6 сек: всё оружие перезаряжается втрое быстрее и бьёт на 30% сильнее.',
  },
  bastion: {
    name: 'Бастион', cost: 250, weapon: 'orbit', color: '#ffd23d',
    desc: 'Тяжёлый щитоносец. Медленный, но живучий.',
    stats: { maxHp: 40, speed: -0.08, armor: 0.1 },
    statText: ['+40 здоровья', '+10% брони', '−8% скорости'],
    ult: 'aegis', ultName: 'Эгида', ultDesc: '5 сек неуязвимости: силовой щит отбрасывает и жжёт врагов.',
  },
  phantom: {
    name: 'Фантом', cost: 500, weapon: 'arc', color: '#b36bff',
    desc: 'Скоростной охотник со стеклянной бронёй.',
    stats: { maxHp: -20, speed: 0.15, crit: 0.05 },
    statText: ['+15% скорости', '+5% шанс крита', '−20 здоровья'],
    ult: 'stasis', ultName: 'Стазис', ultDesc: '6 сек: враги и их снаряды почти замирают во времени.',
  },
  reaper: {
    name: 'Жнец', cost: 900, weapon: 'nova', color: '#ff4d6d',
    desc: 'Ближний бой и чистое разрушение.',
    stats: { dmg: 0.15, maxHp: -10 },
    statText: ['+15% урона', '−10 здоровья'],
    ult: 'blackhole', ultName: 'Сингулярность', ultDesc: 'Чёрная дыра затягивает врагов и взрывается.',
  },
};

export const SHOP = [
  { id: 'might', name: 'Ядро мощи', desc: '+5% урона', max: 5, base: 40 },
  { id: 'hull', name: 'Усиленный корпус', desc: '+10 к здоровью', max: 5, base: 40 },
  { id: 'armor', name: 'Композитная броня', desc: '−3% получаемого урона', max: 5, base: 60 },
  { id: 'speed', name: 'Форсаж', desc: '+3% скорости', max: 3, base: 50 },
  { id: 'cooldown', name: 'Хладагент', desc: '−3% перезарядки', max: 3, base: 90 },
  { id: 'magnet', name: 'Гравизахват', desc: '+10% радиуса сбора', max: 3, base: 30 },
  { id: 'regen', name: 'Ремонтный модуль', desc: '+0.15 ОЗ/сек', max: 3, base: 60 },
  { id: 'growth', name: 'Нейросеть', desc: '+5% опыта', max: 5, base: 50 },
  { id: 'greed', name: 'Жадность', desc: '+10% кристаллов', max: 5, base: 50 },
  { id: 'surge', name: 'Конденсатор', desc: 'Ультимейт заряжается на 15% быстрее', max: 3, base: 70 },
  { id: 'reroll', name: 'Перебор', desc: '+1 перебор улучшений за забег', max: 3, base: 80 },
  { id: 'revive', name: 'Феникс', desc: 'Одно воскрешение за забег', max: 1, base: 400 },
];

export function shopCost(item, lvl) {
  return Math.round(item.base * (1 + lvl * 0.9 + lvl * lvl * 0.25));
}

export const THREAT = [
  { name: 'Норма', hp: 1, spd: 1, dmg: 1, rate: 1, reward: 1 },
  { name: 'Угроза I', hp: 1.25, spd: 1.04, dmg: 1.15, rate: 1.1, reward: 1.25 },
  { name: 'Угроза II', hp: 1.5, spd: 1.08, dmg: 1.3, rate: 1.2, reward: 1.5 },
  { name: 'Угроза III', hp: 1.8, spd: 1.12, dmg: 1.5, rate: 1.3, reward: 1.8 },
  { name: 'Угроза IV', hp: 2.2, spd: 1.16, dmg: 1.7, rate: 1.4, reward: 2.2 },
  { name: 'Угроза V', hp: 2.7, spd: 1.2, dmg: 2.0, rate: 1.5, reward: 2.7 },
];

// Сценарий забега: особые события
export const EVENTS = [
  { t: 40, k: 'ring', e: 'drone', n: 20 },
  { t: 75, k: 'rush', e: 'swarm', n: 30 },
  { t: 105, k: 'elite', e: 'drone' },
  { t: 130, k: 'ring', e: 'swarm', n: 36 },
  { t: 155, k: 'elite', e: 'brute' },
  { t: 180, k: 'boss', b: 'colossus' },
  { t: 225, k: 'rush', e: 'dasher', n: 14 },
  { t: 260, k: 'ring', e: 'brute', n: 12 },
  { t: 290, k: 'elite', e: 'shooter' },
  { t: 300, k: 'elite', e: 'splitter' },
  { t: 320, k: 'rush', e: 'bomber', n: 18 },
  { t: 350, k: 'elite', e: 'dasher' },
  { t: 390, k: 'boss', b: 'weaver' },
  { t: 430, k: 'ring', e: 'splitter', n: 18 },
  { t: 470, k: 'elite', e: 'brute' },
  { t: 500, k: 'rush', e: 'swarm', n: 70 },
  { t: 530, k: 'ring', e: 'bomber', n: 26 },
  { t: 560, k: 'elite', e: 'shooter' },
  { t: 565, k: 'elite', e: 'brute' },
  { t: 580, k: 'ring', e: 'drone', n: 40 },
  { t: 600, k: 'boss', b: 'core' },
];

// Состав волн в зависимости от времени
export function spawnMix(t) {
  const m = [['drone', 1]];
  if (t > 25) m.push(['swarm', 0.55]);
  if (t > 60) m.push(['shooter', t > 150 ? 0.22 : 0.14]);
  if (t > 95) m.push(['brute', 0.14]);
  if (t > 135) m.push(['dasher', 0.22]);
  if (t > 200) m.push(['splitter', 0.2]);
  if (t > 250) m.push(['bomber', 0.18]);
  if (t > 300) { m[0][1] = 0.7; }
  if (t > 420) { m[0][1] = 0.5; m.push(['brute', 0.12]); }
  return m;
}

export function xpNeed(level) {
  const l = level - 1;
  return Math.floor(5 + l * 5 + l * l * 0.42);
}
