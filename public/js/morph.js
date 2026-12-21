// Form-Morphing: Formen werden als Radien um den Mittelpunkt beschrieben und weich ineinander überführt.
// Funktioniert in jedem Browser (reines JS + SVG-Pfad), ohne Bibliothek.
const N = 72;
const TAU = Math.PI * 2;
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Radius je Winkel für ein Polygon, das den Ursprung umschließt (Strahl-Schnitt). */
function radiiOf(vertices) {
  const out = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const a = -Math.PI / 2 + (TAU * k) / N;
    const dx = Math.cos(a), dy = Math.sin(a);
    let best = Infinity;
    for (let i = 0; i < vertices.length; i++) {
      const [x1, y1] = vertices[i];
      const [x2, y2] = vertices[(i + 1) % vertices.length];
      const ex = x2 - x1, ey = y2 - y1;
      const den = ex * dy - dx * ey;
      if (Math.abs(den) < 1e-9) continue;
      const t = (ex * y1 - ey * x1) / den;
      const u = (dx * y1 - dy * x1) / den;
      if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6 && t < best) best = t;
    }
    out[k] = best === Infinity ? 1 : best;
  }
  return out;
}
const regular = (n, r, rot = -Math.PI / 2) => Array.from({ length: n }, (_, i) => [r * Math.cos(rot + (TAU * i) / n), r * Math.sin(rot + (TAU * i) / n)]);
const starPoly = (n, outer, inner) => Array.from({ length: n * 2 }, (_, i) => {
  const r = i % 2 ? inner : outer, a = -Math.PI / 2 + (Math.PI * i) / n;
  return [r * Math.cos(a), r * Math.sin(a)];
});
const arm = 0.34;
const CROSS = [[-arm, -1], [arm, -1], [arm, -arm], [1, -arm], [1, arm], [arm, arm], [arm, 1], [-arm, 1], [-arm, arm], [-1, arm], [-1, -arm], [-arm, -arm]];

export const SHAPES = {
  circle: new Float32Array(N).fill(1),
  square: radiiOf([[-0.86, -0.86], [0.86, -0.86], [0.86, 0.86], [-0.86, 0.86]]),
  diamond: radiiOf(regular(4, 1.08)),
  triangle: radiiOf(regular(3, 1.1)),
  hex: radiiOf(regular(6, 1)),
  star: radiiOf(starPoly(5, 1.1, 0.5)),
  cross: radiiOf(CROSS.map(([x, y]) => [x * 1.02, y * 1.02])),
  blob: Float32Array.from({ length: N }, (_, k) => 0.9 + 0.1 * Math.sin((TAU * k * 3) / N) + 0.06 * Math.cos((TAU * k * 5) / N)),
  bar: radiiOf([[-0.5, -1], [0.5, -1], [0.5, 1], [-0.5, 1]]),
};
export const SHAPE_NAMES = ['circle', 'square', 'triangle', 'hex', 'star', 'diamond', 'cross', 'blob'];

const easeBack = (x) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2; };
const channels = new Map(); // zuletzt gezeigte Form je Kanal – so morpht auch ein neu gezeichnetes Element weiter
const active = new Set();
let raf = 0;

function pathOf(r, time, breathe, amp) {
  let d = '';
  for (let k = 0; k < N; k++) {
    const a = -Math.PI / 2 + (TAU * k) / N;
    const wob = breathe ? Math.sin(time / 700 + a * 3) * amp + Math.sin(time / 1100 - a * 2) * amp * 0.6 : 0;
    const rr = (r[k] + wob) * 44;
    d += `${k ? 'L' : 'M'}${(rr * Math.cos(a)).toFixed(2)} ${(rr * Math.sin(a)).toFixed(2)}`;
  }
  return d + 'Z';
}

function tick(now) {
  raf = 0;
  for (const m of active) {
    if (!m.path.isConnected) { active.delete(m); continue; }
    let r = m.cur;
    if (m.t0 != null) {
      const x = Math.min(1, (now - m.t0) / m.dur);
      const k = reducedMotion() ? 1 : easeBack(x);
      r = m.cur = Float32Array.from(m.from, (v, i) => v + (m.to[i] - v) * k);
      if (x >= 1) { m.t0 = null; m.cur = Float32Array.from(m.to); }
    }
    const rot = m.spin ? (now / 1000) * m.spin : 0;
    m.path.setAttribute('d', pathOf(r, now, m.breathe && !reducedMotion(), m.amp));
    if (m.spin) m.path.setAttribute('transform', `rotate(${rot.toFixed(1)})`);
    if (m.channel) channels.set(m.channel, Float32Array.from(m.t0 == null ? m.to : m.cur));
  }
  if (active.size && !document.hidden) raf = requestAnimationFrame(tick);
}
const wake = () => { if (!raf && active.size) raf = requestAnimationFrame(tick); };
document.addEventListener('visibilitychange', wake);

/** Hängt ein Morph-Objekt an ein <path>-Element. */
export function mountMorph(path, { shape = 'circle', channel = '', breathe = true, amp = 0.018, spin = 0 } = {}) {
  const to = SHAPES[shape] || SHAPES.circle;
  const start = (channel && channels.get(channel)) || to;
  const m = { path, cur: Float32Array.from(start), from: start, to, t0: null, dur: 800, channel, breathe, amp, spin };
  path._morph = m;
  active.add(m);
  if (start !== to) { m.from = Float32Array.from(start); m.t0 = performance.now(); }
  wake();
  return m;
}

/** Überführt die Form in eine andere. */
export function morphTo(path, shape, { dur = 800 } = {}) {
  const m = path._morph;
  const to = SHAPES[shape];
  if (!m || !to) return;
  m.from = Float32Array.from(m.cur);
  m.to = to;
  m.dur = dur;
  m.t0 = performance.now();
  m.shape = shape;
  wake();
}

/** Markup für ein Morph-Element. data-cycle: Formen, die sich nacheinander ablösen. */
export function morphSvg({ shape = 'circle', size = 64, cls = '', channel = '', cycle = '', every = 2600, spin = 0 } = {}) {
  return `<svg class="morph ${cls}" viewBox="-50 -50 100 100" width="${size}" height="${size}" aria-hidden="true" data-morph="${shape}" data-channel="${channel}" data-cycle="${cycle}" data-every="${every}" data-spin="${spin}"><path/></svg>`;
}

export function mountMorphs(root = document) {
  root.querySelectorAll('[data-morph]').forEach((svg) => {
    const path = svg.firstElementChild;
    if (!path || path._morph) return;
    const m = mountMorph(path, { shape: svg.dataset.morph, channel: svg.dataset.channel, spin: Number(svg.dataset.spin) || 0 });
    m.shape = svg.dataset.morph;
    const list = svg.dataset.cycle ? svg.dataset.cycle.split(',') : [];
    if (list.length) {
      let i = Math.max(0, list.indexOf(m.shape));
      const id = setInterval(() => {
        if (!svg.isConnected) return clearInterval(id);
        i = (i + 1) % list.length;
        morphTo(path, list[i]);
      }, Number(svg.dataset.every) || 2600);
    }
    // Antippen: nächste Form
    if (svg.dataset.tap !== undefined || svg.classList.contains('tappable')) {
      svg.addEventListener('click', () => {
        const names = SHAPE_NAMES;
        const next = names[(names.indexOf(path._morph.shape || 'circle') + 1) % names.length];
        morphTo(path, next, { dur: 700 });
      });
    }
  });
}
