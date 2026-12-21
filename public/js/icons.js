// Eigene Strich-Icons (24×24): eckige Enden, spitze Ecken, wenige Rundungen.
// Teile mit Klassen (a1, a2 …) werden für Animationen in motion.css angesprochen.
const P = {
  home: '<path class="a1" d="M2.5 11.5 12 3l9.5 8.5"/><path class="a2" d="M5 10v11h5v-6h4v6h5V10"/>',
  list: '<path class="a1" d="M9 6h12"/><path class="a2" d="M9 12h12"/><path class="a3" d="M9 18h12"/><path class="a4" d="M3 6h2M3 12h2M3 18h2"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  calendar: '<path class="a1" d="M3 6h18v15H3z"/><path class="a2" d="M3 11h18"/><path class="a3" d="M8 3v5M16 3v5"/><path class="a4" d="M7 15h2M11 15h2M15 15h2"/>',
  chart: '<path class="b1" d="M5 21v-8"/><path class="b2" d="M12 21V4"/><path class="b3" d="M19 21V9"/>',
  sliders: '<path class="a1" d="M3 7h11M18 7h3"/><path class="a2" d="M3 17h3M10 17h11"/><path class="a3" d="M14 4h4v6h-4z"/><path class="a4" d="M6 14h4v6H6z"/>',
  'chev-l': '<path d="m15 4-8 8 8 8"/>',
  'chev-r': '<path d="m9 4 8 8-8 8"/>',
  'chev-d': '<path d="m4 9 8 8 8-8"/>',
  x: '<path d="M5 5l14 14M19 5 5 19"/>',
  bell: '<path d="M5 17V10a7 7 0 0 1 14 0v7l2 2H3l2-2Z"/><path d="M9.500 22h5"/>',
  user: '<path d="M8 4h8v8H8z"/><path d="M3 21c0-4.500 4-6.500 9-6.500s9 2 9 6.500"/>',
  palette: '<path d="M3 3h10v10H3z"/><path d="M11 11h10v10H11z"/>',
  wallet: '<path d="M3 6h16v3"/><path d="M3 6v15h18V9H5"/><path d="M16 15h2"/>',
  tag: '<path d="M3 3h9l9 9-9 9-9-9V3Z"/><path d="M7.500 7.500h.01"/>',
  shield: '<path d="M12 2.500 4 5.500V12c0 4.800 3.200 8.200 8 9.500 4.800-1.300 8-4.700 8-9.500V5.500l-8-3Z"/><path d="m8.500 12 2.500 2.500 4.500-5"/>',
  download: '<path d="M12 3v13m0 0-5-5m5 5 5-5M4 21h16"/>',
  upload: '<path d="M12 17V4m0 0L7 9m5-5 5 5M4 21h16"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15"/><path d="M10 10v7M14 10v7"/>',
  edit: '<path d="M3 21h5L20 9l-5-5L3 16v5Z"/><path d="m13 6 5 5"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 12V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 12v3a3 3 0 0 1-3 3H3"/>',
  search: '<path d="M4 4h12v12H4z"/><path d="m16 16 5 5"/>',
  filter: '<path d="M3 5h18M6 12h12M10 19h4"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.500"/><path d="M12 12h.01"/>',
  check: '<path class="ck" d="m4 12.500 5.500 5.500L20 6.500"/>',
  'arrow-up': '<path d="M6 18 18 6M8 6h10v10"/>',
  'arrow-down': '<path d="M6 6l12 12M18 8v10H8"/>',
  info: '<path d="M3 3h18v18H3z"/><path d="M12 11v6M12 7.500v.01"/>',
  logout: '<path d="M10 3H4v18h6M15 7l5 5-5 5M20 12H9"/>',
  lock: '<path d="M4 11h16v10H4z"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  phone: '<path d="M6 2h12v20H6z"/><path d="M10.500 18.500h3"/>',
  coins: '<circle cx="12" cy="12" r="9"/><path d="M15.500 9c-.6-1-1.800-1.500-3.500-1.500-2 0-3.500 1-3.500 2.500 0 3.500 7 1.500 7 5 0 1.500-1.500 2.500-3.500 2.500-1.700 0-2.900-.5-3.500-1.500M12 5.500v2M12 16.500v2"/>',
  sparkle: '<path d="M12 2l2.500 7.500L22 12l-7.500 2.500L12 22l-2.500-7.500L2 12l7.500-2.500L12 2Z"/>',
  moon: '<path d="M21 14A9 9 0 1 1 10 3a7 7 0 0 0 11 11Z"/>',
  help: '<path d="M3 3h18v18H3z"/><path d="M9.500 9.500A2.500 2.500 0 1 1 13 12c-.8.500-1 1-1 2M12 17v.01"/>',
  eye: '<path d="M2 12Q12 3 22 12Q12 21 2 12Z"/><circle cx="12" cy="12" r="2.600"/>',
  'eye-off': '<path d="M2 12Q12 3 22 12Q12 21 2 12Z"/><path d="M4 4l16 16"/>',
  copy: '<path d="M8 8h13v13H8z"/><path d="M16 8V3H3v13h5"/>',
};

export function icon(name, { size = 22 } = {}) {
  const body = P[name];
  if (!body) return '';
  return `<svg class="ic ic-${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">${body}</svg>`;
}

export function injectIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    if (!el.firstElementChild) el.innerHTML = icon(el.dataset.icon, { size: Number(el.dataset.size) || 22 });
  });
}
