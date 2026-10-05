// SVG-иконки оружия и пассивок
const P = {
  pulse: '<circle cx="12" cy="12" r="3.2" fill="currentColor"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/><circle cx="12" cy="12" r="7"/>',
  orbit: '<circle cx="12" cy="12" r="2.6" fill="currentColor"/><circle cx="12" cy="12" r="8" stroke-dasharray="3 3"/><path d="M20 12l-3 -2v4z" fill="currentColor"/><path d="M4 12l3 2v-4z" fill="currentColor"/>',
  arc: '<path d="M13 2L5 13h6l-1 9 8-12h-6z" fill="currentColor" fill-opacity=".25"/>',
  nova: '<circle cx="12" cy="12" r="2.5" fill="currentColor"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="10" stroke-opacity=".5"/>',
  missile: '<path d="M14 3c3 0 7 4 7 7l-8 8-7-7z" fill="currentColor" fill-opacity=".2"/><path d="M6 11l-3 1 2 2M13 18l-1 3-2-2M4 20l3-3"/><circle cx="15" cy="9" r="1.6" fill="currentColor"/>',
  laser: '<path d="M3 21L21 3"/><path d="M3 21L21 3" stroke-width="5" stroke-opacity=".25"/><path d="M17 3h4v4"/>',
  mine: '<circle cx="12" cy="12" r="5.5" fill="currentColor" fill-opacity=".25"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.8 2.8M16.2 16.2L19 19M5 19l2.8-2.8M16.2 7.8L19 5"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/>',
  disc: '<circle cx="12" cy="12" r="8" fill="currentColor" fill-opacity=".18"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M12 12l6-3M12 12l-5.5-3.5M12 12v7"/>',
  might: '<path d="M12 2l2.6 6.4 6.9.5-5.3 4.4 1.7 6.7L12 16.3 6.1 20l1.7-6.7L2.5 8.9l6.9-.5z" fill="currentColor" fill-opacity=".25"/>',
  haste: '<circle cx="12" cy="13" r="8"/><path d="M12 13V8M12 13l3 2M9 2h6"/>',
  area: '<path d="M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6"/><circle cx="12" cy="12" r="3" fill="currentColor" fill-opacity=".3"/>',
  multi: '<path d="M5 18V8l2-3 2 3v10zM10 18V6l2-3 2 3v12zM15 18V8l2-3 2 3v10z" fill="currentColor" fill-opacity=".22"/>',
  thrust: '<path d="M4 12h9M2 7h8M4 17h9"/><path d="M13 5l8 7-8 7z" fill="currentColor" fill-opacity=".25"/>',
  magnet: '<path d="M5 3v9a7 7 0 0014 0V3h-4v9a3 3 0 01-6 0V3z" fill="currentColor" fill-opacity=".2"/><path d="M5 7h4M15 7h4"/>',
  armor: '<path d="M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z" fill="currentColor" fill-opacity=".2"/><path d="M12 7v10M7.5 11h9"/>',
  vital: '<path d="M12 20s-8-5-8-11a4.5 4.5 0 018-2.6A4.5 4.5 0 0120 9c0 6-8 11-8 11z" fill="currentColor" fill-opacity=".25"/><path d="M8 11h2l1-2 2 4 1-2h2"/>',
  focus: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><path d="M12 1v5M12 18v5M1 12h5M18 12h5"/>',
  growth: '<path d="M3 20l6-7 4 3 8-10"/><path d="M15 6h6v6"/>',
  regen: '<rect x="4" y="4" width="16" height="16" rx="4" fill="currentColor" fill-opacity=".2"/><path d="M12 8v8M8 12h8"/>',
  heal: '<path d="M12 20s-8-5-8-11a4.5 4.5 0 018-2.6A4.5 4.5 0 0120 9c0 6-8 11-8 11z" fill="currentColor" fill-opacity=".35"/>',
  gold: '<path d="M12 2l7 5v10l-7 5-7-5V7z" fill="currentColor" fill-opacity=".3"/><path d="M12 2v20M5 7l14 10M19 7L5 17" stroke-opacity=".5"/>',
  crystals: '<path d="M12 2l7 5v10l-7 5-7-5V7z" fill="currentColor" fill-opacity=".3"/><path d="M12 2v20M5 7l14 10M19 7L5 17" stroke-opacity=".5"/>',
};

export function icon(id, color, size = 24) {
  const body = P[id] || P.gold;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${color || 'currentColor'}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="color:${color || 'currentColor'}">${body}</svg>`;
}
