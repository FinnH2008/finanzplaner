// Finanzplaner – Einstieg: Anmeldung, Routing, Ereignisse, Service Worker.
import { api, setAuthLostHandler, withCachedReads } from './api.js';
import { state, hooks, refresh, loadRefs, loadSettings, loadSuggestions, storePrivacy, getRevealAsk } from './state.js';
import { $, $$, html, render, localToday, shiftMonth, monthName, isPrivacy, setPrivacy, haptic } from './util.js';
import { injectIcons } from './icons.js';
import { initSheets, toast, toastError, openSheet, closeSheet, chip } from './ui.js';
import { transactionForm, recurringForm, accountForm, categoryForm, goalForm, depositForm } from './forms.js';
import { overview } from './views/overview.js';
import { transactions } from './views/transactions.js';
import { planning } from './views/planning.js';
import { reports, setReportMonths } from './views/reports.js';
import { settings, settingsActions, settingsChange, restoreFile, installPrompt, SETTINGS_TITLES } from './views/settings.js';
import { runOnboarding } from './onboarding.js';
import { cache } from './cache.js';
import { enhance, enhancePasswords, transition, moveNavIndicator, nudgeNavIcon, themeTransition, mountEye, setEye, sparkStars, lastTap } from './motion.js';

const view = $('#view');

// ---------- Routen ----------
const ROUTES = {
  '': { view: overview, key: 'overview', title: 'Übersicht', month: true },
  buchungen: { view: transactions, key: 'transactions', title: 'Buchungen', month: true },
  planung: { view: planning, key: 'planning', title: 'Planung', month: false },
  auswertung: { view: reports, key: 'reports', title: 'Auswertung', month: true },
  einstellungen: { view: settings, key: 'settings', title: 'Einstellungen', month: false },
};
function currentRoute() {
  const [name = '', sub = ''] = location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
  const route = ROUTES[name] || ROUTES[''];
  return { ...route, name: ROUTES[name] ? name : '', sub };
}

const ORDER = ['overview', 'transactions', 'planning', 'reports', 'settings'];
const SUBS = { planning: ['', 'budgets', 'ziele'] };
const rank = (r) => ORDER.indexOf(r.key) * 10 + (r.key === 'settings' ? (r.sub ? 1 : 0) : Math.max(0, (SUBS[r.key] || []).indexOf(r.sub)));
let renderSeq = 0;
let lastKey = '';
let lastRank = 0;
let plainRefresh = false; // ohne eigenen Übergang (läuft schon in einem)
let pendingDir = null; // gesetzt beim Monatswechsel: Seite gleitet in diese Richtung
async function doRefresh() {
  const r = currentRoute();
  const key = `${r.name}/${r.sub}`;
  const seq = ++renderSeq;
  const sameView = key === lastKey;

  $('#app').dataset.page = r.key;
  const prevActive = $('.nav a.active');
  $$('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === r.key));
  const nowActive = $('.nav a.active');
  if (nowActive && nowActive !== prevActive && lastKey) nudgeNavIcon(nowActive);
  moveNavIndicator(!!lastKey);
  const monthDir = pendingDir;
  pendingDir = null;
  const title = r.key === 'settings' ? SETTINGS_TITLES[r.sub] ?? 'Einstellungen' : r.title;
  $('#title').textContent = title;
  document.title = `${title} · Finanzplaner`;
  $('#month-switch').hidden = !r.month;
  $('#back').hidden = !(r.key === 'settings' && r.sub);
  $('.top-settings').hidden = r.key === 'settings';

  const skeleton = () => { if (seq === renderSeq) render(view, html`<div class="stack"><div class="skel" style="height:150px"></div><div class="skel" style="height:110px"></div><div class="skel" style="height:200px"></div></div>`); };
  let skelTimer = 0;
  if (!lastKey) skeleton();
  else if (!sameView) skelTimer = setTimeout(skeleton, 400); // erst bei langsamer Antwort; sonst bleibt die alte Seite stehen
  try {
    await loadRefs();
    if (seq !== renderSeq) return;
    const tmp = document.createElement('div');
    await r.view(tmp, r.sub);
    clearTimeout(skelTimer);
    if (seq !== renderSeq) return;
    const y = sameView ? window.scrollY : 0;
    const first = !lastKey;
    const fresh = !sameView;
    const swap = () => {
      view.replaceChildren(...tmp.childNodes);
      view.classList.toggle('settled', sameView && !monthDir);
      window.scrollTo(0, y);
      enhance(view, { fresh, key, rise: fresh || !!monthDir });
    };
    const dir = rank(r) >= lastRank ? 'fwd' : 'back';
    lastKey = key;
    lastRank = rank(r);
    if (first) { view.style.animation = 'none'; void view.offsetHeight; view.style.animation = ''; swap(); }
    else if (plainRefresh) swap();
    else if (!sameView) await transition('nav', swap, { dir });
    else if (monthDir) await transition('nav', swap, { dir: monthDir });
    else await transition('same', swap);
  } catch (e) {
    clearTimeout(skelTimer);
    if (e.status === 401) return;
    render(view, html`<div class="card"><div class="empty"><span class="big">⚠️</span>${e.message}<div><button class="btn small" data-reload>Neu laden</button></div></div></div>`);
  }
}
hooks.refresh = doRefresh;

// ---------- Anonym-Modus ----------
function paintPrivacy() {
  const b = $('#privacy');
  b.setAttribute('aria-pressed', String(isPrivacy()));
  b.classList.toggle('on', isPrivacy());
}
/** Beenden des Anonym-Modus verlangt das Passwort (wenn eines gesetzt ist). Liefert true, wenn bestätigt. */
function confirmReveal() {
  if (!state.auth.authRequired || !getRevealAsk()) return Promise.resolve(true);
  return new Promise((resolve) => {
    let ok = false;
    const form = openSheet({
      title: 'Beträge anzeigen',
      body: html`<p class="muted">Gib dein Passwort ein, um die Zahlen wieder einzublenden.</p>
        <label class="field">Passwort<input type="password" name="password" autocomplete="current-password" required></label>`,
      submitLabel: 'Anzeigen',
      onSubmit: async (f) => {
        const pw = f.elements.password.value;
        if (!pw) throw new Error('Bitte Passwort eingeben');
        try { await api('/api/verify', { method: 'POST', body: { password: pw } }); } catch (e) { f.elements.password.select(); throw e; }
        ok = true;
      },
      onOpen: (f) => setTimeout(() => f.elements.password.focus(), 80),
    });
    $('#dialog').addEventListener('close', () => resolve(ok), { once: true });
  });
}

async function togglePrivacy() {
  const on = !isPrivacy();
  if (!on && !(await confirmReveal())) return; // Passwort nicht bestätigt: bleibt anonym
  storePrivacy(on);
  setEye($('#privacy'), !on);
  if (on) sparkStars(lastTap);
  haptic(12);
  await themeTransition(async () => {
    setPrivacy(on);
    plainRefresh = true;
    try { await withCachedReads(() => doRefresh()); } finally { plainRefresh = false; }
  });
  paintPrivacy();
}
mountEye($('#privacy'), !isPrivacy());
paintPrivacy();
$('#privacy').addEventListener('click', togglePrivacy);
window.addEventListener('hashchange', () => { doRefresh(); view.focus({ preventScroll: true }); });

function updateMonthLabel() {
  const narrow = window.innerWidth < 430; // schmale Handys: „Dez. 2026“ statt „Dezember 2026“
  $('#month-label').textContent = narrow ? `${monthName(state.month, true).replace(/\.$/, '')}. ${state.month.slice(0, 4)}` : monthName(state.month);
}
window.addEventListener('resize', () => updateMonthLabel());
const setMonth = (m) => {
  const dir = m > state.month ? 'fwd' : 'back';
  if (m === state.month) return;
  pendingDir = dir;
  state.month = m;
  updateMonthLabel();
  const l = $('#month-label');
  l.classList.remove('slide-fwd', 'slide-back'); void l.offsetWidth; l.classList.add(`slide-${dir}`);
  doRefresh();
};

// ---------- Aktionen ----------
function filterSheet() {
  const f = state.filters;
  openSheet({
    title: 'Filter',
    body: html`
      <label class="field">Konto<select name="account"><option value="">Alle Konten</option>${state.accounts.map((a) => html`<option value="${a.id}" ${String(a.id) === f.account ? 'selected' : ''}>${a.name}</option>`)}</select></label>
      <label class="field">Kategorie<select name="category"><option value="">Alle Kategorien</option><option value="none" ${f.category === 'none' ? 'selected' : ''}>– ohne Kategorie –</option>
        ${state.categories.map((c) => html`<option value="${c.id}" ${String(c.id) === f.category ? 'selected' : ''}>${c.icon} ${c.name}</option>`)}</select></label>`,
    submitLabel: 'Anwenden',
    extraButtons: [{ label: 'Zurücksetzen', onClick: async () => { state.filters = { account: '', category: '', kind: '', q: '' }; doRefresh(); } }],
    onSubmit: async (form) => { f.account = form.elements.account.value; f.category = form.elements.category.value; doRefresh(); },
  });
}

const actions = {
  'new-tx': () => transactionForm(),
  'edit-tx': (ds) => { const t = cache.tx.get(Number(ds.id)); if (t) transactionForm(t); },
  quick: (ds) => {
    const s = state.suggestions.filter((x) => x.kind === 'expense' || x.kind === 'income').slice(0, 7)[Number(ds.i)];
    if (s) transactionForm(null, { kind: s.kind, category_id: s.category_id, account_id: s.account_id, note: s.note, amount_cents: s.last_amount, date: localToday() });
  },
  'new-rec': () => recurringForm(),
  'edit-rec': async (ds) => {
    let r = cache.rec.get(Number(ds.id));
    if (!r) { const all = await api('/api/recurring'); cache.rec = new Map(all.map((x) => [x.id, x])); r = cache.rec.get(Number(ds.id)); }
    if (r) recurringForm(r);
  },
  'new-goal': () => goalForm(),
  'edit-goal': (ds) => goalForm(cache.goals.get(Number(ds.id))),
  deposit: async (ds) => {
    let g = cache.goals.get(Number(ds.id));
    if (!g) { const all = await api('/api/goals'); cache.goals = new Map(all.map((x) => [x.id, x])); g = cache.goals.get(Number(ds.id)); }
    if (g) depositForm(g);
  },
  'new-account': () => accountForm(),
  'edit-account': (ds) => accountForm(state.accounts.find((a) => a.id === Number(ds.id))),
  'new-cat': (ds) => categoryForm(null, ds.kind || 'expense'),
  'edit-cat': (ds) => categoryForm(state.categories.find((c) => c.id === Number(ds.id))),
  'filter-account': (ds) => { state.filters = { account: ds.id, category: '', kind: '', q: '' }; location.hash = '#/buchungen'; },
  'open-filters': filterSheet,
  'set-kind': (ds) => { state.filters.kind = ds.kind; doRefresh(); },
  'clear-filters': () => { state.filters = { account: '', category: '', kind: '', q: '' }; doRefresh(); },
  'goto-month': (ds) => setMonth(ds.month),
  'report-period': (ds) => { setReportMonths(Number(ds.n)); doRefresh(); },
  'toggle-privacy': togglePrivacy,
  logout: async () => { await api('/api/logout', { method: 'POST' }); showLogin(); },
  ...settingsActions,
};

view.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || !view.contains(el)) return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  e.preventDefault();
  Promise.resolve(fn(el.dataset)).catch(toastError);
});

let searchTimer;
view.addEventListener('input', (e) => {
  const k = e.target.dataset.filter;
  if (!k) return;
  state.filters[k] = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    const pos = e.target.selectionStart;
    await doRefresh();
    const again = view.querySelector(`[data-filter="${k}"]`);
    if (again) { again.focus(); again.setSelectionRange(pos, pos); }
  }, 300);
});
view.addEventListener('change', async (e) => {
  if (e.target.id === 'restore-file') { const f = e.target.files[0]; e.target.value = ''; if (f) restoreFile(f); return; }
  await settingsChange(e);
});

$('#fab').addEventListener('click', () => transactionForm());
$('#back').addEventListener('click', () => { location.hash = '#/einstellungen'; });
$('#month-switch').addEventListener('click', (e) => {
  const b = e.target.closest('[data-month]');
  if (!b) return;
  const n = Number(b.dataset.month);
  setMonth(n === 0 ? localToday().slice(0, 7) : shiftMonth(state.month, n));
});

// Tastatur: n = neue Buchung, Pfeiltasten = Monat wechseln
document.addEventListener('keydown', (e) => {
  if ($('#dialog').open || $('#confirm').open || e.target.matches('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey || $('#app').hidden) return;
  if (e.key === 'n') { e.preventDefault(); transactionForm(); }
  if (e.key === 'p') { e.preventDefault(); togglePrivacy(); }
  if (!$('#month-switch').hidden && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) setMonth(shiftMonth(state.month, e.key === 'ArrowLeft' ? -1 : 1));
});

// Wischen: Monat wechseln (nur auf Monatsansichten, nicht in scrollbaren Bereichen)
let touch = null;
view.addEventListener('touchstart', (e) => {
  touch = e.touches.length === 1 && !e.target.closest('.hscroll, .chips, input, select, textarea, .chart, .swatches') ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
}, { passive: true });
view.addEventListener('touchend', (e) => {
  if (!touch || $('#month-switch').hidden) return;
  const dx = e.changedTouches[0].clientX - touch.x;
  const dy = e.changedTouches[0].clientY - touch.y;
  touch = null;
  if (Math.abs(dx) > 90 && Math.abs(dy) < 45) setMonth(shiftMonth(state.month, dx < 0 ? 1 : -1));
}, { passive: true });

document.addEventListener('click', (e) => { if (e.target.closest('[data-reload]')) location.reload(); });

// ---------- Anmeldung ----------
function showLogin() {
  $('#app').hidden = true;
  $('#onboarding').hidden = true;
  $('#login').hidden = false;
  closeSheet();
  setTimeout(() => $('#login-form input').focus(), 50);
}
setAuthLostHandler(showLogin);
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').textContent = '';
  try {
    await api('/api/login', { method: 'POST', body: { password: e.target.password.value } });
    e.target.reset();
    await start();
  } catch (err) {
    $('#login-error').textContent = err.message;
    const c = $('.login-card'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
  }
});

// ---------- PWA ----------
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt.event = e; if (currentRoute().key === 'settings') doRefresh(); });
window.addEventListener('appinstalled', () => { installPrompt.event = null; });
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  // Neue App-Version: einmal automatisch neu laden
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) location.reload(); });
}
function updateOnline() {
  let b = $('#offline');
  if (!navigator.onLine && !b) { b = document.createElement('div'); b.id = 'offline'; b.className = 'offline-banner'; b.textContent = 'Offline – angezeigte Daten sind evtl. nicht aktuell.'; document.body.prepend(b); }
  if (navigator.onLine && b) { b.remove(); if (!$('#app').hidden) doRefresh(); }
}
window.addEventListener('online', updateOnline);
window.addEventListener('offline', updateOnline);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !$('#app').hidden && !$('#dialog').open) doRefresh();
});

// ---------- Start ----------
async function start() {
  try {
    state.auth = await api('/api/session');
  } catch (err) {
    render(document.body, html`<div class="login"><div class="login-card"><h1>Finanzplaner</h1><p>${err.message}</p><button class="btn primary" data-reload>Erneut versuchen</button></div></div>`);
    return;
  }
  if (state.auth.authRequired && !state.auth.authenticated) return showLogin();
  $('#login').hidden = true;
  try {
    await Promise.all([loadSettings(), loadRefs(), loadSuggestions()]);
  } catch (err) { if (err.status !== 401) toastError(err); return; }
  updateMonthLabel();
  updateOnline();

  if (!state.settings.onboarded) {
    runOnboarding({ onDone: async () => { await Promise.all([loadSettings(), loadRefs(), loadSuggestions()]); await doRefresh(); } });
    return;
  }
  $('#app').hidden = false;
  await doRefresh();
  const params = new URLSearchParams(location.search);
  if (params.get('action') === 'new') { history.replaceState(null, '', location.pathname + location.hash); transactionForm(); }
}

injectIcons();
enhancePasswords();
initSheets();
start();
