// Постоянный прогресс (localStorage, с защитой от недоступного хранилища)
const KEY = 'neon_surge_save_v1';

const DEFAULT = () => ({
  crystals: 0,
  shop: {},
  chars: { spark: true },
  char: 'spark',
  threat: 0,
  maxThreat: 0,
  best: { time: 0, kills: 0, level: 0 },
  wins: 0,
  runs: 0,
  totalKills: 0,
  seenTutorial: false,
  settings: { music: 0.55, sfx: 0.75, shake: true, dmgNums: true, quality: 'auto' },
});

export const save = DEFAULT();

export function loadSave() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    if (!s || typeof s !== 'object') return;
    const d = DEFAULT();
    Object.assign(save, d, s);
    save.settings = Object.assign(d.settings, s.settings || {});
    save.best = Object.assign(d.best, s.best || {});
    save.shop = Object.assign({}, s.shop || {});
    save.chars = Object.assign({ spark: true }, s.chars || {});
  } catch (e) { /* хранилище недоступно — играем без сохранений */ }
}

export function storeSave() {
  try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) { /* ignore */ }
}

export function resetSave() {
  const d = DEFAULT();
  d.settings = save.settings;
  for (const k of Object.keys(save)) delete save[k];
  Object.assign(save, d);
  storeSave();
}

export const shopLvl = (id) => save.shop[id] || 0;
