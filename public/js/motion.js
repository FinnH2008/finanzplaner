// Bewegung: Ansichtswechsel, Zahlen, Staffelung, Ripple, Sheets, Münzen, Konfetti.
import { mountMorphs, reducedMotion } from './morph.js';

const root = document.documentElement;
export const reduced = reducedMotion;

// ---------- Letzte Berührung (Ursprung für Sheets, Ripple, Theme-Wechsel) ----------
export const lastTap = { x: innerWidth / 2, y: innerHeight - 40, t: 0 };
document.addEventListener('pointerdown', (e) => { lastTap.x = e.clientX; lastTap.y = e.clientY; lastTap.t = performance.now(); }, true);
const recentTap = () => performance.now() - lastTap.t < 1500;

// ---------- Ansichtswechsel (View Transitions) ----------
const canVT = () => !!document.startViewTransition && !reduced();

/** Führt `swap` mit Übergang aus. kind: 'nav' (Seite gleitet), 'same' (benannte Zeilen wandern), 'theme' (Kreis-Enthüllung). */
export async function transition(kind, swap, { dir = 'fwd', origin = null } = {}) {
  if (!canVT()) { await swap(); return; }
  root.dataset.vt = kind;
  root.dataset.dir = dir;
  if (origin) { root.style.setProperty('--vx', `${origin.x}px`); root.style.setProperty('--vy', `${origin.y}px`); }
  const view = document.getElementById('view');
  if (kind === 'same') nameRows(view);
  try {
    const t = document.startViewTransition(async () => { await swap(); if (kind === 'same') nameRows(view); });
    await t.finished;
  } catch { /* Übergang übersprungen – der Inhalt ist trotzdem getauscht */ }
  finally {
    delete root.dataset.vt; delete root.dataset.dir;
    view?.querySelectorAll('[data-action="edit-tx"]').forEach((el) => { el.style.viewTransitionName = ''; });
  }
}
function nameRows(view) {
  const seen = new Set();
  view?.querySelectorAll('[data-action="edit-tx"]').forEach((el) => {
    const n = `tx${el.dataset.id}`;
    if (seen.has(n)) return;
    seen.add(n);
    el.style.viewTransitionName = n;
  });
}
/** Design-Wechsel als Kreis, der von der Berührungsstelle aus wächst. */
export function themeTransition(apply) {
  return transition('theme', async () => apply(), { origin: recentTap() ? lastTap : { x: innerWidth / 2, y: 80 } });
}

// ---------- Zahlen hochzählen ----------
const NUM_SELECTORS = ['.hero .big', '.stat3 .value', '.kpi .value', '.acc-card .bal', '.donut-center-value', '.count'];
const prevNums = new Map();
const NUM_RE = /(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?/;
function parseNum(text) {
  const m = text.match(NUM_RE);
  if (!m) return null;
  return { value: Number(m[1].replace(/\./g, '') + (m[2] ? `.${m[2]}` : '')), dec: m[2]?.length || 0, pre: text.slice(0, m.index), post: text.slice(m.index + m[0].length) };
}
function countUp(el, key, fresh) {
  const p = parseNum(el.textContent);
  if (!p) return;
  const from = prevNums.has(key) ? prevNums.get(key) : (fresh ? 0 : p.value);
  prevNums.set(key, p.value);
  if (reduced() || from === p.value) return;
  const fmtN = (v) => v.toLocaleString('de-DE', { minimumFractionDigits: p.dec, maximumFractionDigits: p.dec });
  const dur = from === 0 ? 1100 : 700;
  const t0 = performance.now();
  el.classList.add('counting');
  const step = (now) => {
    const x = Math.min(1, (now - t0) / dur);
    const k = x === 1 ? 1 : 1 - 2 ** (-10 * x);
    el.textContent = p.pre + fmtN(from + (p.value - from) * k) + p.post;
    if (x < 1 && el.isConnected) requestAnimationFrame(step);
    else { el.textContent = p.pre + fmtN(p.value) + p.post; el.classList.remove('counting'); }
  };
  requestAnimationFrame(step);
}

// ---------- Segment-Schalter mit gleitendem Griff ----------
function placeThumb(seg, instant) {
  const thumb = seg.querySelector(':scope > .seg-thumb');
  const on = [...seg.querySelectorAll(':scope > label')].find((l) => l.querySelector('input')?.checked);
  if (!thumb || !on || !on.offsetWidth) return;
  if (instant) thumb.style.transition = 'none';
  thumb.style.width = `${on.offsetWidth}px`;
  thumb.style.height = `${on.offsetHeight}px`;
  thumb.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
  if (instant) { void thumb.offsetWidth; thumb.style.transition = ''; }
}
function enhanceSegments(rootEl) {
  rootEl.querySelectorAll('.segmented').forEach((seg) => {
    if (!seg.querySelector(':scope > .seg-thumb')) {
      const i = document.createElement('i');
      i.className = 'seg-thumb';
      seg.prepend(i);
      seg.classList.add('has-thumb');
    }
    requestAnimationFrame(() => placeThumb(seg, true));
  });
}
document.addEventListener('change', (e) => {
  const seg = e.target.closest?.('.segmented');
  if (seg) placeThumb(seg, false);
});
window.addEventListener('resize', () => document.querySelectorAll('.segmented.has-thumb').forEach((s) => placeThumb(s, true)));

// ---------- Aufbereitung nach dem Rendern ----------
const seenRows = new Map();
export function enhance(el, { fresh = true, key = '', rise = fresh } = {}) {
  mountMorphs(el);
  enhanceSegments(el);
  enhancePasswords(el);
  if (rise && !reduced()) {
    el.querySelectorAll('.stack > *, .grid > *, .col-stack > *, .group > *, .kpis > *, .tabs, .searchbar, .summary-strip, .day-head').forEach((n, i) => {
      n.style.setProperty('--i', Math.min(i, 14));
      n.classList.add('rise');
    });
    el.querySelectorAll('.list').forEach((ul) => [...ul.children].forEach((li, i) => { li.style.setProperty('--i', Math.min(i, 12)); li.classList.add('rise-li'); }));
    el.querySelectorAll('.bar').forEach((b, i) => b.style.setProperty('--i', i));
  }
  // neue Buchungszeilen erscheinen mit einem „Plop“
  const ids = new Set([...el.querySelectorAll('[data-action="edit-tx"]')].map((n) => n.dataset.id));
  if (!fresh && !rise && seenRows.has(key)) {
    el.querySelectorAll('[data-action="edit-tx"]').forEach((n) => { if (!seenRows.get(key).has(n.dataset.id)) n.classList.add('pop-in'); });
  }
  seenRows.set(key, ids);
  NUM_SELECTORS.forEach((sel) => el.querySelectorAll(sel).forEach((n, i) => countUp(n, `${key}|${sel}|${i}`, fresh)));
}

// ---------- Ripple ----------
const RIPPLE = '.btn:not(.filter-btn), .qchip, button.row, a.row, label.row, .list > li.tap, .acc-card, .nav a, .chip span, .icon-btn, .budget-row, .link-btn, .swatch, .segmented label, .tabs a';
document.addEventListener('pointerdown', (e) => {
  if (reduced() || e.button) return;
  const host = e.target.closest?.(RIPPLE);
  if (!host) return;
  const r = host.getBoundingClientRect();
  const size = Math.max(r.width, r.height) * 2.2;
  const s = document.createElement('span');
  s.className = 'ripple';
  s.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
  host.classList.add('rip-host');
  host.appendChild(s);
  s.addEventListener('animationend', () => s.remove(), { once: true });
}, { passive: true });

// ---------- Sheets: wachsen aus der Berührungsstelle, schließen weich ----------
const origClose = HTMLDialogElement.prototype.close;
HTMLDialogElement.prototype.close = function (rv) {
  if (!this.open || this.classList.contains('closing') || reduced() || !this.classList.contains('sheet')) return origClose.call(this, rv);
  this.classList.add('closing');
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    if (this.classList.contains('closing')) { this.classList.remove('closing'); origClose.call(this, rv); }
  };
  this._cancelClose = () => { finished = true; this.classList.remove('closing'); };
  this.addEventListener('animationend', (e) => { if (e.target === this) done(); }, { once: true });
  setTimeout(done, 380);
};

/** Nach showModal(): Ursprung des Aufklappens setzen und Animation neu starten. */
export function sheetOrigin(dlg) {
  dlg._cancelClose?.();
  if (reduced()) return;
  const r = dlg.getBoundingClientRect();
  const fab = document.getElementById('fab')?.getBoundingClientRect();
  const from = recentTap() ? lastTap : fab ? { x: fab.left + fab.width / 2, y: fab.top + fab.height / 2 } : { x: r.left + r.width / 2, y: r.bottom };
  const ox = from.x - r.left, oy = from.y - r.top;
  const far = Math.hypot(Math.max(ox, r.width - ox), Math.max(oy, r.height - oy));
  dlg.style.setProperty('--ox', `${ox}px`);
  dlg.style.setProperty('--oy', `${oy}px`);
  dlg.style.setProperty('--or', `${Math.ceil(far)}px`);
  dlg.style.animation = 'none';
  void dlg.offsetWidth;
  dlg.style.animation = '';
}

// ---------- Navigation: gleitender Balken, animierte Icons ----------
let navX = null, navW = 0;
export function moveNavIndicator(animate = true) {
  const ind = document.querySelector('.nav-ind');
  const active = document.querySelector('.nav a.active');
  if (!ind || !active || !active.offsetWidth || getComputedStyle(ind).display === 'none') return;
  const w = 28;
  const x = active.offsetLeft + (active.offsetWidth - w) / 2;
  if (navX == null || !animate || reduced()) {
    ind.style.transform = `translateX(${x}px)`; ind.style.width = `${w}px`;
  } else if (x !== navX) {
    const lo = Math.min(x, navX);
    const span = Math.abs(x - navX) + w;
    ind.animate([
      { transform: `translateX(${navX}px)`, width: `${w}px` },
      { transform: `translateX(${lo}px)`, width: `${span}px`, offset: 0.45 },
      { transform: `translateX(${x}px)`, width: `${w}px` },
    ], { duration: 460, easing: 'cubic-bezier(.3,.8,.3,1)' });
    ind.style.transform = `translateX(${x}px)`; ind.style.width = `${w}px`;
  }
  navX = x; navW = w;
}
export function nudgeNavIcon(a) {
  if (!a) return;
  a.classList.remove('go');
  void a.offsetWidth;
  a.classList.add('go');
  setTimeout(() => a.classList.remove('go'), 900);
}
window.addEventListener('resize', () => moveNavIndicator(false));

// ---------- Münzen & Konfetti ----------
const css = (name) => getComputedStyle(root).getPropertyValue(name).trim();
const bez = (p0, p1, p2, t) => ({ x: (1 - t) ** 2 * p0.x + 2 * (1 - t) * t * p1.x + t * t * p2.x, y: (1 - t) ** 2 * p0.y + 2 * (1 - t) * t * p1.y + t * t * p2.y });
const center = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };

/** Münzen fliegen von `from` zu `target` und lassen es kurz pulsieren. */
export function flyCoins({ from, target, count = 1, symbol = '€', tone = 'income', delay = 0 }) {
  if (reduced() || !target) return;
  const getT = typeof target === 'function' ? target : () => target;
  const t0 = getT();
  if (!t0) return;
  const to = center(t0);
  const start = from || lastTap;
  for (let i = 0; i < count; i++) {
    const coin = document.createElement('div');
    coin.className = `coin ${tone}`;
    coin.textContent = symbol;
    document.body.appendChild(coin);
    const mid = { x: (start.x + to.x) / 2 + (Math.random() - 0.5) * 120, y: Math.min(start.y, to.y) - 70 - Math.random() * 60 };
    const frames = [];
    for (let s = 0; s <= 20; s++) {
      const t = s / 20;
      const p = bez(start, mid, to, t);
      frames.push({ transform: `translate(${p.x - 14}px, ${p.y - 14}px) rotateY(${t * 900}deg) scale(${1 - 0.35 * t * t})`, opacity: t > 0.9 ? 1 - (t - 0.9) * 8 : 1, offset: t });
    }
    const anim = coin.animate(frames, { duration: 820 + i * 70, delay: delay + i * 90, easing: 'cubic-bezier(.45,.05,.55,.95)', fill: 'backwards' });
    anim.onfinish = () => {
      coin.remove();
      if (i === 0) getT()?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 380, easing: 'cubic-bezier(.3,1.6,.5,1)' });
    };
  }
}

/** Konfetti aus Quadraten und Streifen. */
export function confetti(at = lastTap, n = 46) {
  if (reduced()) return;
  const colors = [css('--accent'), css('--income'), css('--warn'), css('--text'), '#e5484d', '#3b82f6'];
  for (let i = 0; i < n; i++) {
    const p = document.createElement('i');
    p.className = 'confetto';
    const w = 5 + Math.random() * 7;
    p.style.cssText = `width:${w}px;height:${Math.random() < 0.4 ? w * 2.4 : w}px;background:${colors[i % colors.length]}`;
    document.body.appendChild(p);
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.1;
    const v = 140 + Math.random() * 260;
    const dx = Math.cos(a) * v, dy = Math.sin(a) * v;
    p.animate([
      { transform: `translate(${at.x}px, ${at.y}px) rotate(0)`, opacity: 1 },
      { transform: `translate(${at.x + dx}px, ${at.y + dy}px) rotate(${Math.random() * 360}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${at.x + dx * 1.25}px, ${at.y + dy + 260 + Math.random() * 160}px) rotate(${Math.random() * 720}deg)`, opacity: 0 },
    ], { duration: 1300 + Math.random() * 700, easing: 'cubic-bezier(.2,.7,.3,1)' }).onfinish = () => p.remove();
  }
}

// ---------- Passwortfelder mit animiertem Auge ----------
export const EYE = '<svg class="eye" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path class="lid-bot" d="M2 12Q12 21 22 12"/><path class="lid-top" d="M2 12Q12 21 22 12"/><circle class="pupil" cx="12" cy="12" r="3.2" fill="currentColor" stroke="none"/><path class="lash" d="M6.500 16.500 5 19M12 18v3M17.500 16.500 19 19"/></svg>';
const easeBack = (x) => 1 + 2.9 * (x - 1) ** 3 + 1.9 * (x - 1) ** 2;

/** Oberes Lid biegt sich zur Zielhöhe (3 = offen, 21 = zu). */
function moveLid(path, to, dur = 460) {
  cancelAnimationFrame(path._raf);
  const from = path._y ?? 21;
  path._y = to;
  const set = (y) => path.setAttribute('d', `M2 12Q12 ${y.toFixed(2)} 22 12`);
  if (reduced()) return set(to);
  const t0 = performance.now();
  const step = (now) => {
    const x = Math.min(1, (now - t0) / dur);
    set(from + (to - from) * easeBack(x));
    if (x < 1) path._raf = requestAnimationFrame(step);
  };
  path._raf = requestAnimationFrame(step);
}

export function enhancePasswords(scope = document) {
  scope.querySelectorAll('input[type="password"]:not([data-pw])').forEach((inp) => {
    inp.dataset.pw = '1';
    inp.setAttribute('autocapitalize', 'off');
    inp.setAttribute('spellcheck', 'false');
    const wrap = document.createElement('div');
    wrap.className = 'pw-wrap';
    inp.parentNode.insertBefore(wrap, inp);
    wrap.appendChild(inp);
    wrap.insertAdjacentHTML('beforeend', `<button type="button" class="pw-eye closed" aria-label="Passwort anzeigen" aria-pressed="false">${EYE}</button>`);
    const lid = wrap.querySelector('.lid-top');
    lid._y = 21;
  });
}

document.addEventListener('pointerdown', (e) => { if (e.target.closest('.pw-eye')) e.preventDefault(); }); // Fokus und Cursor im Feld behalten
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.pw-eye');
  if (!btn) return;
  const inp = btn.parentElement.querySelector('input');
  const show = inp.type === 'password';
  const [a, b] = [inp.selectionStart, inp.selectionEnd];
  inp.type = show ? 'text' : 'password';
  try { inp.setSelectionRange(a, b); } catch { /* ignorieren */ }
  inp.focus({ preventScroll: true });
  btn.classList.toggle('closed', !show);
  btn.setAttribute('aria-pressed', String(show));
  btn.setAttribute('aria-label', show ? 'Passwort verbergen' : 'Passwort anzeigen');
  moveLid(btn.querySelector('.lid-top'), show ? 3 : 21);
  if (!reduced()) { inp.classList.remove('reveal'); void inp.offsetWidth; inp.classList.add('reveal'); }
  try { navigator.vibrate?.(8); } catch { /* ignorieren */ }
});
// Auf dem Desktop: geschlossenes Auge blinzelt beim Überfahren einen Spalt auf
document.addEventListener('pointerover', (e) => {
  const btn = e.target.closest?.('.pw-eye.closed');
  if (btn && e.pointerType === 'mouse' && !btn.contains(e.relatedTarget)) moveLid(btn.querySelector('.lid-top'), 15, 320);
});
document.addEventListener('pointerout', (e) => {
  const btn = e.target.closest?.('.pw-eye.closed');
  if (btn && e.pointerType === 'mouse' && !btn.contains(e.relatedTarget)) moveLid(btn.querySelector('.lid-top'), 21, 380);
});
// Offene Augen folgen dem Zeiger
let eyeRaf = 0;
document.addEventListener('pointermove', (e) => {
  if (eyeRaf || reduced()) return;
  eyeRaf = requestAnimationFrame(() => {
    eyeRaf = 0;
    document.querySelectorAll('.pw-eye:not(.closed), .eye-btn:not(.closed)').forEach((b) => {
      const r = b.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1, k = Math.min(2.4, d / 40);
      b.style.setProperty('--px', `${((dx / d) * k).toFixed(2)}px`);
      b.style.setProperty('--py', `${((dy / d) * k * 0.7).toFixed(2)}px`);
    });
  });
}, { passive: true });

/** Auge als Schalter-Symbol (z. B. Anonym-Modus). open = Beträge sichtbar. */
export function mountEye(btn, open) {
  if (!btn.querySelector('.eye')) btn.innerHTML = EYE;
  btn.classList.toggle('closed', !open);
  const lid = btn.querySelector('.lid-top');
  lid._y = open ? 3 : 21;
  lid.setAttribute('d', `M2 12Q12 ${lid._y} 22 12`);
}
export function setEye(btn, open) {
  btn.classList.toggle('closed', !open);
  moveLid(btn.querySelector('.lid-top'), open ? 3 : 21, 520);
}

/** Sterne stieben aus einem Punkt. */
export function sparkStars(at = lastTap, n = 14) {
  if (reduced()) return;
  for (let i = 0; i < n; i++) {
    const s = document.createElement('b');
    s.className = 'spark';
    s.textContent = '∗';
    document.body.appendChild(s);
    const a = Math.random() * Math.PI * 2, d = 40 + Math.random() * 90;
    s.animate([
      { transform: `translate(${at.x - 8}px, ${at.y - 12}px) scale(.3) rotate(0)`, opacity: 1 },
      { transform: `translate(${at.x - 8 + Math.cos(a) * d}px, ${at.y - 12 + Math.sin(a) * d - 20}px) scale(${1 + Math.random()}) rotate(${(Math.random() - 0.5) * 240}deg)`, opacity: 1, offset: 0.6 },
      { transform: `translate(${at.x - 8 + Math.cos(a) * d * 1.2}px, ${at.y - 12 + Math.sin(a) * d - 50}px) scale(.4) rotate(${(Math.random() - 0.5) * 360}deg)`, opacity: 0 },
    ], { duration: 800 + Math.random() * 500, easing: 'cubic-bezier(.2,.7,.3,1)', delay: i * 12 }).onfinish = () => s.remove();
  }
}
