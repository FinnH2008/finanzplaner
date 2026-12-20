// Finanzplaner – Frontend (ohne Build-Schritt, reines ES-Modul)

// ---------- Hilfsfunktionen ----------
const $ = (sel, root = document) => root.querySelector(sel);
const RAW = Symbol('raw');
const raw = (s) => ({ [RAW]: String(s) });
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function htmlValue(v) {
  if (v == null || v === false) return '';
  if (Array.isArray(v)) return v.map(htmlValue).join('');
  if (typeof v === 'object' && RAW in v) return v[RAW];
  return esc(v);
}
/** Tagged Template: alle eingesetzten Werte werden escaped, außer raw()/html``. */
function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => { out += htmlValue(v) + strings[i + 1]; });
  return raw(out);
}
const render = (el, tpl) => { el.innerHTML = htmlValue(tpl); };

const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const fmt = (cents) => money.format((cents ?? 0) / 100);
const fmtSigned = (cents) => (cents > 0 ? '+' : '') + fmt(cents);
const moneyRound = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat('de-DE', { notation: 'compact', maximumFractionDigits: 1 });
const pct = (r) => new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 0 }).format(r);

function parseAmount(input) {
  let s = String(input ?? '').replace(/[\s€]/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^-?\d+(\.\d{0,2})?$/.test(s)) return NaN;
  return Math.round(parseFloat(s) * 100);
}
const amountInput = (cents) => (cents == null ? '' : (cents / 100).toFixed(2).replace('.', ','));

const pad = (n) => String(n).padStart(2, '0');
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmtDate = (s, opts = { day: '2-digit', month: '2-digit', year: 'numeric' }) => (s ? parseDate(s).toLocaleDateString('de-DE', opts) : '');
const fmtDay = (s) => {
  const t = localToday();
  const y = new Date(parseDate(t).getTime() - 86400000);
  if (s === t) return 'Heute';
  if (s === `${y.getFullYear()}-${pad(y.getMonth() + 1)}-${pad(y.getDate())}`) return 'Gestern';
  return parseDate(s).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
};
const monthName = (m, short = false) => parseDate(`${m}-01`).toLocaleDateString('de-DE', short ? { month: 'short' } : { month: 'long', year: 'numeric' });
const shiftMonth = (m, n) => { const d = parseDate(`${m}-01`); d.setMonth(d.getMonth() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

const INTERVALS = { weekly: 'wöchentlich', monthly: 'monatlich', quarterly: 'vierteljährlich', halfyearly: 'halbjährlich', yearly: 'jährlich' };
const KIND_LABEL = { expense: 'Ausgabe', income: 'Einnahme', transfer: 'Umbuchung' };
const ACCOUNT_TYPES = { giro: 'Girokonto', savings: 'Sparkonto', cash: 'Bargeld', credit: 'Kreditkarte', depot: 'Depot', other: 'Sonstiges' };
const ACCOUNT_ICONS = { giro: '🏦', savings: '🐷', cash: '💶', credit: '💳', depot: '📈', other: '👛' };
const monthlyEquivalent = (c, i) => ({ weekly: Math.round((c * 52) / 12), monthly: c, quarterly: Math.round(c / 3), halfyearly: Math.round(c / 6), yearly: Math.round(c / 12) }[i] ?? c);

// ---------- API ----------
class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'Keine Verbindung zum Server');
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json().catch(() => ({})) : {};
  if (res.status === 401 && path !== '/api/login') { showLogin(); throw new ApiError(401, 'Bitte anmelden'); }
  if (!res.ok) throw new ApiError(res.status, data.error || `Fehler ${res.status}`);
  return data;
}

// ---------- Zustand ----------
const state = {
  month: localToday().slice(0, 7),
  accounts: [],
  categories: [],
  auth: { authRequired: false },
  filters: { account: '', category: '', kind: '', q: '' },
};
async function loadRefs() {
  [state.accounts, state.categories] = await Promise.all([api('/api/accounts'), api('/api/categories')]);
}
const activeAccounts = () => state.accounts.filter((a) => !a.archived);
const catsOf = (kind) => state.categories.filter((c) => c.kind === kind && !c.archived);

// ---------- UI-Grundgerüst ----------
let toastTimer;
function toast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('err', isErr);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function showLogin() {
  $('#app').hidden = true;
  $('#login').hidden = false;
  if ($('#dialog').open) $('#dialog').close();
  $('#login-form input').focus();
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = e.target.password.value;
  $('#login-error').textContent = '';
  try {
    await api('/api/login', { method: 'POST', body: { password: pw } });
    e.target.reset();
    await start();
  } catch (err) {
    $('#login-error').textContent = err.message;
  }
});

/** Öffnet den Dialog. onSubmit erhält das Formular und darf werfen (Fehler wird angezeigt). */
function openDialog({ title, body, submitLabel = 'Speichern', onSubmit, onDelete, deleteLabel = 'Löschen', extraButtons = [], onInput }) {
  const dlg = $('#dialog');
  const form = $('#dialog-form');
  $('#dialog-title').textContent = title;
  render($('#dialog-body'), body);
  $('#dialog-error').textContent = '';
  render($('#dialog-foot'), html`
    ${onDelete ? html`<button type="button" class="btn danger" data-delete>${deleteLabel}</button>` : ''}
    ${extraButtons.map((b, i) => html`<button type="button" class="btn" data-extra="${i}">${b.label}</button>`)}
    <span class="spacer"></span>
    <button type="button" class="btn" data-close>Abbrechen</button>
    ${onSubmit ? html`<button type="submit" class="btn primary">${submitLabel}</button>` : ''}`);

  const run = async (fn) => {
    $('#dialog-error').textContent = '';
    const buttons = form.querySelectorAll('button');
    buttons.forEach((b) => (b.disabled = true));
    try {
      const keepOpen = await fn(form);
      if (keepOpen !== true) dlg.close();
    } catch (err) {
      $('#dialog-error').textContent = err.message;
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  };
  form.onsubmit = (e) => { e.preventDefault(); if (onSubmit) run(onSubmit); };
  form.onclick = (e) => {
    if (e.target.closest('[data-close]')) dlg.close();
    else if (e.target.closest('[data-delete]')) run(onDelete);
    else if (e.target.closest('[data-extra]')) run(extraButtons[Number(e.target.closest('[data-extra]').dataset.extra)].onClick);
  };
  form.oninput = onInput ? (e) => onInput(e, form) : null;
  form.onchange = onInput ? (e) => onInput(e, form) : null;
  dlg.showModal();
  const first = form.querySelector('[autofocus]') || form.querySelector('.dialog-body input:not([type=radio]):not([type=hidden]), .dialog-body select');
  if (first && matchMedia('(pointer: fine)').matches) first.focus();
}
$('#dialog').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

function requireAmount(form, name = 'amount', label = 'Betrag') {
  const c = parseAmount(form.elements[name].value);
  if (c == null || Number.isNaN(c)) throw new Error(`${label} ist ungültig`);
  if (c <= 0) throw new Error(`${label} muss größer als 0 sein`);
  return c;
}
async function confirmDialog(title, text, label = 'Löschen') {
  return new Promise((resolve) => {
    let answered = false;
    openDialog({ title, body: html`<p>${text}</p>`, submitLabel: label, onSubmit: async () => { answered = true; resolve(true); } });
    $('#dialog').addEventListener('close', () => { if (!answered) resolve(false); }, { once: true });
  });
}

// Auswahllisten
const accountOptions = (selected, { includeArchived = false } = {}) =>
  (includeArchived ? state.accounts : state.accounts.filter((a) => !a.archived || a.id === selected))
    .map((a) => html`<option value="${a.id}" ${a.id === selected ? 'selected' : ''}>${ACCOUNT_ICONS[a.type] || ''} ${a.name}</option>`);
const categoryOptions = (kind, selected) => [
  html`<option value="">– ohne Kategorie –</option>`,
  ...state.categories.filter((c) => c.kind === kind && (!c.archived || c.id === selected))
    .map((c) => html`<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${c.icon} ${c.name}</option>`),
];
const kindSwitch = (kind, kinds = ['expense', 'income', 'transfer']) => html`
  <div class="segmented" role="radiogroup" aria-label="Art">
    ${kinds.map((k) => html`<label><input type="radio" name="kind" value="${k}" ${k === kind ? 'checked' : ''}><span>${KIND_LABEL[k]}</span></label>`)}
  </div>`;

/** Felder Konto/Kategorie/Zielkonto passend zur Art umschalten. */
function bookingTargetFields(kind, item = {}) {
  const acc = item.account_id ?? activeAccounts()[0]?.id;
  if (kind === 'transfer') {
    const to = item.to_account_id ?? activeAccounts().find((a) => a.id !== acc)?.id;
    return html`<div class="field-row">
      <label>Von Konto<select name="account_id">${accountOptions(acc)}</select></label>
      <label>Auf Konto<select name="to_account_id">${accountOptions(to)}</select></label></div>`;
  }
  return html`<div class="field-row">
    <label>Kategorie<select name="category_id">${categoryOptions(kind, item.category_id ?? null)}</select></label>
    <label>Konto<select name="account_id">${accountOptions(acc)}</select></label></div>`;
}
function onKindChange(e, form) {
  if (e.type !== 'change' || e.target.name !== 'kind') return;
  const current = { account_id: Number(form.elements.account_id?.value) || undefined };
  render($('#targets', form), bookingTargetFields(e.target.value, current));
}
function bookingPayload(form) {
  const kind = form.elements.kind.value;
  const p = { kind, amount_cents: requireAmount(form), account_id: Number(form.elements.account_id.value), note: form.elements.note.value };
  if (kind === 'transfer') p.to_account_id = Number(form.elements.to_account_id.value);
  else p.category_id = form.elements.category_id.value ? Number(form.elements.category_id.value) : null;
  return p;
}

// ---------- Formulare ----------
function transactionForm(tx = null, defaults = {}) {
  if (!activeAccounts().length) return toast('Bitte zuerst ein Konto anlegen', true);
  const item = tx || { kind: 'expense', date: defaultDate(), ...defaults };
  openDialog({
    title: tx ? 'Buchung bearbeiten' : 'Neue Buchung',
    body: html`
      ${kindSwitch(item.kind)}
      <label>Betrag<input name="amount" class="amount-input" inputmode="decimal" placeholder="0,00" value="${amountInput(item.amount_cents)}" autocomplete="off" autofocus required></label>
      <div id="targets">${bookingTargetFields(item.kind, item)}</div>
      <div class="field-row">
        <label>Datum<input type="date" name="date" value="${item.date}" required></label>
        <label>Notiz<input name="note" value="${item.note || ''}" maxlength="500" placeholder="z. B. Wocheneinkauf"></label>
      </div>
      ${tx ? (tx.recurring_id ? html`<p class="muted small">🔁 Aus einem Dauerauftrag erzeugt.</p>` : '') : html`
        <label class="check"><input type="checkbox" name="repeat"> Regelmäßig wiederholen (Dauerauftrag)</label>
        <label id="repeat-interval" hidden>Intervall<select name="interval">${Object.entries(INTERVALS).map(([k, v]) => html`<option value="${k}" ${k === 'monthly' ? 'selected' : ''}>${v}</option>`)}</select></label>`}`,
    onInput: (e, form) => {
      onKindChange(e, form);
      if (e.target.name === 'repeat') $('#repeat-interval', form).hidden = !e.target.checked;
    },
    onSubmit: async (form) => {
      const p = { ...bookingPayload(form), date: form.elements.date.value };
      if (!tx && form.elements.repeat.checked) {
        const cat = state.categories.find((c) => c.id === p.category_id);
        await api('/api/recurring', { method: 'POST', body: { ...p, name: p.note || cat?.name || KIND_LABEL[p.kind], interval: form.elements.interval.value, start_date: p.date, backfill: true } });
        toast('Dauerauftrag angelegt');
      } else if (tx) {
        await api(`/api/transactions/${tx.id}`, { method: 'PUT', body: p });
        toast('Buchung gespeichert');
      } else {
        await api('/api/transactions', { method: 'POST', body: p });
        toast('Buchung angelegt');
      }
      refresh();
    },
    onDelete: tx ? async () => {
      await api(`/api/transactions/${tx.id}`, { method: 'DELETE' });
      toast('Buchung gelöscht');
      refresh();
    } : null,
    extraButtons: tx ? [{ label: 'Duplizieren', onClick: async () => { setTimeout(() => transactionForm(null, { ...tx, id: undefined, date: localToday() }), 0); } }] : [],
  });
}
function defaultDate() {
  const t = localToday();
  return t.startsWith(state.month) ? t : `${state.month}-01`;
}

function recurringForm(r = null) {
  if (!activeAccounts().length) return toast('Bitte zuerst ein Konto anlegen', true);
  const item = r || { kind: 'expense', interval: 'monthly', start_date: localToday(), active: 1 };
  openDialog({
    title: r ? 'Dauerauftrag bearbeiten' : 'Neuer Dauerauftrag',
    body: html`
      ${kindSwitch(item.kind)}
      <label>Bezeichnung<input name="name" value="${item.name || ''}" maxlength="120" placeholder="z. B. Miete, Netflix, Gehalt" required></label>
      <div class="field-row">
        <label>Betrag<input name="amount" inputmode="decimal" placeholder="0,00" value="${amountInput(item.amount_cents)}" required></label>
        <label>Intervall<select name="interval">${Object.entries(INTERVALS).map(([k, v]) => html`<option value="${k}" ${k === item.interval ? 'selected' : ''}>${v}</option>`)}</select></label>
      </div>
      <div id="targets">${bookingTargetFields(item.kind, item)}</div>
      <div class="field-row">
        <label>Erster Termin<input type="date" name="start_date" value="${item.start_date}" required></label>
        <label>Letzter Termin (optional)<input type="date" name="end_date" value="${item.end_date || ''}"></label>
      </div>
      <label>Notiz für Buchungen<input name="note" value="${item.note || ''}" maxlength="500" placeholder="Standard: Bezeichnung"></label>
      ${r ? html`<label class="check"><input type="checkbox" name="active" ${item.active ? 'checked' : ''}> Aktiv</label>
              <p class="muted small">Nächster Termin: ${fmtDate(item.next_date)} · bisher ${item.occurrences}× gebucht</p>`
          : html`<label class="check"><input type="checkbox" name="backfill"> Vergangene Termine seit dem ersten Termin nachbuchen</label>`}
      <p class="muted small">Fällige Termine werden automatisch als Buchung angelegt.</p>`,
    onInput: onKindChange,
    onSubmit: async (form) => {
      const p = {
        ...bookingPayload(form),
        name: form.elements.name.value,
        interval: form.elements.interval.value,
        start_date: form.elements.start_date.value,
        end_date: form.elements.end_date.value || null,
      };
      if (r) {
        p.active = form.elements.active.checked;
        await api(`/api/recurring/${r.id}`, { method: 'PUT', body: p });
      } else {
        p.backfill = form.elements.backfill.checked;
        await api('/api/recurring', { method: 'POST', body: p });
      }
      toast('Dauerauftrag gespeichert');
      refresh();
    },
    onDelete: r ? async () => {
      const withTx = confirm('Sollen auch die bereits erzeugten Buchungen dieses Dauerauftrags gelöscht werden?\n\nOK = ja, mitlöschen · Abbrechen = Buchungen behalten');
      await api(`/api/recurring/${r.id}${withTx ? '?withTransactions=1' : ''}`, { method: 'DELETE' });
      toast('Dauerauftrag gelöscht');
      refresh();
    } : null,
  });
}

function accountForm(a = null) {
  const item = a || { type: 'giro', color: '#2563eb', initial_cents: 0 };
  openDialog({
    title: a ? 'Konto bearbeiten' : 'Neues Konto',
    body: html`
      <label>Name<input name="name" value="${item.name || ''}" maxlength="80" required></label>
      <div class="field-row">
        <label>Typ<select name="type">${Object.entries(ACCOUNT_TYPES).map(([k, v]) => html`<option value="${k}" ${k === item.type ? 'selected' : ''}>${ACCOUNT_ICONS[k]} ${v}</option>`)}</select></label>
        <label>Farbe<input type="color" name="color" value="${item.color}"></label>
      </div>
      <label>Anfangsbestand<input name="initial" inputmode="decimal" value="${amountInput(item.initial_cents)}" placeholder="0,00"></label>
      <p class="muted small">Der Anfangsbestand ist der Kontostand vor der ersten erfassten Buchung. Negative Werte (z. B. Kreditkarte) mit Minus eingeben.</p>
      ${a ? html`<label class="check"><input type="checkbox" name="archived" ${item.archived ? 'checked' : ''}> Archiviert (ausblenden)</label>` : ''}`,
    onSubmit: async (form) => {
      const initial = parseAmount(form.elements.initial.value) ?? 0;
      if (Number.isNaN(initial)) throw new Error('Anfangsbestand ist ungültig');
      const body = { name: form.elements.name.value, type: form.elements.type.value, color: form.elements.color.value, initial_cents: initial, archived: a ? form.elements.archived.checked : false };
      await api(a ? `/api/accounts/${a.id}` : '/api/accounts', { method: a ? 'PUT' : 'POST', body });
      toast('Konto gespeichert');
      refresh();
    },
    onDelete: a ? async () => {
      if (!confirm(`Konto „${a.name}“ wirklich löschen? Alle Buchungen und Daueraufträge dieses Kontos werden mitgelöscht.\n\nTipp: Stattdessen archivieren behält die Historie.`)) return true;
      await api(`/api/accounts/${a.id}`, { method: 'DELETE' });
      toast('Konto gelöscht');
      refresh();
    } : null,
  });
}

function categoryForm(c = null, kind = 'expense') {
  const item = c || { kind, color: '#64748b', icon: '📦' };
  openDialog({
    title: c ? 'Kategorie bearbeiten' : 'Neue Kategorie',
    body: html`
      ${kindSwitch(item.kind, ['expense', 'income'])}
      <div class="field-row" style="grid-template-columns: 80px 1fr">
        <label>Symbol<input name="icon" value="${item.icon}" maxlength="16" style="text-align:center"></label>
        <label>Name<input name="name" value="${item.name || ''}" maxlength="80" required></label>
      </div>
      <div class="field-row">
        <label>Farbe<input type="color" name="color" value="${item.color}"></label>
        <label id="budget-field" ${item.kind === 'income' ? 'hidden' : ''}>Monatsbudget (optional)<input name="budget" inputmode="decimal" value="${amountInput(item.budget_cents)}" placeholder="kein Budget"></label>
      </div>
      ${c ? html`<label class="check"><input type="checkbox" name="archived" ${item.archived ? 'checked' : ''}> Archiviert (nicht mehr zur Auswahl)</label>` : ''}`,
    onInput: (e, form) => { if (e.target.name === 'kind') $('#budget-field', form).hidden = e.target.value === 'income'; },
    onSubmit: async (form) => {
      const k = form.elements.kind.value;
      let budget = k === 'expense' ? parseAmount(form.elements.budget.value) : null;
      if (Number.isNaN(budget) || (budget != null && budget <= 0)) throw new Error('Budget ist ungültig');
      const body = { name: form.elements.name.value, kind: k, icon: form.elements.icon.value, color: form.elements.color.value, budget_cents: budget, archived: c ? form.elements.archived.checked : false };
      await api(c ? `/api/categories/${c.id}` : '/api/categories', { method: c ? 'PUT' : 'POST', body });
      toast('Kategorie gespeichert');
      refresh();
    },
    onDelete: c ? async () => {
      if (!confirm(`Kategorie „${c.name}“ löschen? Bestehende Buchungen bleiben erhalten, verlieren aber ihre Kategorie.`)) return true;
      await api(`/api/categories/${c.id}`, { method: 'DELETE' });
      toast('Kategorie gelöscht');
      refresh();
    } : null,
  });
}

function goalForm(g = null) {
  const item = g || { color: '#16a34a', icon: '🎯', saved_cents: 0 };
  openDialog({
    title: g ? 'Sparziel bearbeiten' : 'Neues Sparziel',
    body: html`
      <div class="field-row" style="grid-template-columns: 80px 1fr">
        <label>Symbol<input name="icon" value="${item.icon}" maxlength="16" style="text-align:center"></label>
        <label>Name<input name="name" value="${item.name || ''}" maxlength="120" placeholder="z. B. Urlaub, Notgroschen" required></label>
      </div>
      <div class="field-row">
        <label>Zielbetrag<input name="target" inputmode="decimal" value="${amountInput(item.target_cents)}" required></label>
        <label>Bereits gespart<input name="saved" inputmode="decimal" value="${amountInput(item.saved_cents)}"></label>
      </div>
      <div class="field-row">
        <label>Zieldatum (optional)<input type="date" name="deadline" value="${item.deadline || ''}"></label>
        <label>Farbe<input type="color" name="color" value="${item.color}"></label>
      </div>`,
    onSubmit: async (form) => {
      const saved = parseAmount(form.elements.saved.value) ?? 0;
      if (Number.isNaN(saved) || saved < 0) throw new Error('Gesparter Betrag ist ungültig');
      const body = { name: form.elements.name.value, icon: form.elements.icon.value, color: form.elements.color.value,
        target_cents: requireAmount(form, 'target', 'Zielbetrag'), saved_cents: saved, deadline: form.elements.deadline.value || null };
      await api(g ? `/api/goals/${g.id}` : '/api/goals', { method: g ? 'PUT' : 'POST', body });
      toast('Sparziel gespeichert');
      refresh();
    },
    onDelete: g ? async () => {
      await api(`/api/goals/${g.id}`, { method: 'DELETE' });
      toast('Sparziel gelöscht');
      refresh();
    } : null,
  });
}

function depositForm(g) {
  openDialog({
    title: `${g.icon} ${g.name}`,
    body: html`
      <div class="segmented" role="radiogroup">
        <label><input type="radio" name="dir" value="in" checked><span>Einzahlen</span></label>
        <label><input type="radio" name="dir" value="out"><span>Entnehmen</span></label>
      </div>
      <label>Betrag<input name="amount" class="amount-input" inputmode="decimal" placeholder="0,00" ${g.monthly_rate_cents ? raw(`value="${amountInput(g.monthly_rate_cents)}"`) : ''} autofocus></label>
      <p class="muted small">Aktuell gespart: ${fmt(g.saved_cents)} von ${fmt(g.target_cents)}</p>`,
    onSubmit: async (form) => {
      const c = requireAmount(form);
      await api(`/api/goals/${g.id}/deposit`, { method: 'POST', body: { amount_cents: form.elements.dir.value === 'out' ? -c : c } });
      toast('Sparziel aktualisiert');
      refresh();
    },
  });
}

// ---------- Diagramme ----------
function barChart(series, current) {
  // Breite an den Bildschirm anpassen, damit die Beschriftung auf dem Handy lesbar bleibt
  const W = Math.round(Math.max(340, Math.min(640, window.innerWidth - 64))), H = W < 500 ? 200 : 220, P = { l: 40, r: 6, t: 10, b: 26 };
  const max = Math.max(1, ...series.flatMap((s) => [s.income, s.expense]));
  const niceMax = niceCeil(max);
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const slot = iw / series.length, bw = Math.min(16, slot / 2 - 3);
  const y = (v) => P.t + ih - (v / niceMax) * ih;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => html`
    <line class="grid-line" x1="${P.l}" x2="${W - P.r}" y1="${y(niceMax * f)}" y2="${y(niceMax * f)}"/>
    <text x="${P.l - 6}" y="${y(niceMax * f) + 4}" text-anchor="end">${compact.format((niceMax * f) / 100)}</text>`);
  const bars = series.map((s, i) => {
    const cx = P.l + slot * i + slot / 2;
    return html`<g data-action="goto-month" data-month="${s.month}" style="cursor:pointer">
      <title>${monthName(s.month)}: Einnahmen ${fmt(s.income)}, Ausgaben ${fmt(s.expense)}</title>
      <rect x="${cx - slot / 2}" y="${P.t}" width="${slot}" height="${ih}" fill="transparent"/>
      <rect class="bar-in" x="${cx - bw - 1}" y="${y(s.income)}" width="${bw}" height="${Math.max(0, P.t + ih - y(s.income))}" rx="3"/>
      <rect class="bar-out" x="${cx + 1}" y="${y(s.expense)}" width="${bw}" height="${Math.max(0, P.t + ih - y(s.expense))}" rx="3"/>
      <text x="${cx}" y="${H - 8}" text-anchor="middle" class="${s.month === current ? 'current' : ''}">${monthName(s.month, true).replace('.', '')}</text>
    </g>`;
  });
  return html`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Einnahmen und Ausgaben der letzten 12 Monate">${grid}${bars}</svg>
    <div class="legend"><span><i class="dot" style="--c:var(--income)"></i>Einnahmen</span><span><i class="dot" style="--c:var(--expense)"></i>Ausgaben</span></div>`;
}
function niceCeil(v) {
  const exp = 10 ** Math.floor(Math.log10(v));
  const f = v / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp;
}

function donut(items, total, centerLabel) {
  const R = 54, C = 2 * Math.PI * R;
  let offset = 0;
  const segs = items.map((it) => {
    const len = total ? (it.value / total) * C : 0;
    const s = html`<circle r="${R}" cx="75" cy="75" fill="none" stroke="${it.color}" stroke-width="20"
      stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-offset}" transform="rotate(-90 75 75)"><title>${it.label}: ${fmt(it.value)}</title></circle>`;
    offset += len;
    return s;
  });
  return html`<svg viewBox="0 0 150 150" role="img" aria-label="${centerLabel}">
    <circle r="${R}" cx="75" cy="75" fill="none" stroke="var(--surface-2)" stroke-width="20"/>
    ${segs}
    <text x="75" y="71" text-anchor="middle" class="donut-center">${centerLabel}</text>
    <text x="75" y="90" text-anchor="middle" class="donut-center-value">${moneyRound.format(total / 100)}</text>
  </svg>`;
}

// ---------- Ansichten ----------
const txRow = (t, { showDate = false } = {}) => {
  const sign = t.kind === 'income' ? 1 : t.kind === 'expense' ? -1 : 0;
  const icon = t.kind === 'transfer' ? '🔁' : t.category_icon || '❔';
  const color = t.kind === 'transfer' ? '#2563eb' : t.category_color || '#94a3b8';
  const title = t.note || (t.kind === 'transfer' ? 'Umbuchung' : t.category_name || 'Ohne Kategorie');
  const meta = t.kind === 'transfer' ? `${t.account_name} → ${t.to_account_name}` : [t.note ? t.category_name : null, t.account_name].filter(Boolean).join(' · ');
  return html`<li class="clickable" data-action="edit-tx" data-id="${t.id}">
    <span class="badge" style="--c:${color}">${icon}</span>
    <div class="grow"><div class="title">${title}${t.recurring_id ? ' 🔁' : ''}</div><div class="meta">${showDate ? fmtDate(t.date) + ' · ' : ''}${meta}</div></div>
    <span class="num ${t.kind}">${sign === 0 ? fmt(t.amount_cents) : fmtSigned(sign * t.amount_cents)}</span>
  </li>`;
};
const emptyState = (icon, text, action = '') => html`<div class="empty"><span class="big">${icon}</span>${text}${action ? html`<div style="margin-top:12px">${action}</div>` : ''}</div>`;

let txCache = new Map();
let recCache = new Map();
let goalCache = new Map();

const views = {
  async overview(el) {
    const d = await api(`/api/dashboard?month=${state.month}`);
    d.recent.forEach((t) => txCache.set(t.id, t));
    d.goals.forEach((g) => goalCache.set(g.id, g));
    const savingsRate = d.income > 0 ? d.saldo / d.income : null;
    const topCats = d.expenseCategories.slice(0, 6).map((c) => ({ label: `${c.icon} ${c.name}`, value: c.spent_cents, color: c.color }));
    const rest = d.expenseCategories.slice(6).reduce((s, c) => s + c.spent_cents, 0);
    if (rest) topCats.push({ label: 'Weitere', value: rest, color: '#94a3b8' });

    render(el, html`
      <div class="grid kpis">
        <div class="card kpi"><div class="label">Vermögen heute</div><div class="value num">${fmt(d.totalBalance)}</div>
          ${d.forecast != null ? html`<div class="sub">Prognose Monatsende: <b class="num">${fmt(d.forecast)}</b></div>` : ''}</div>
        <div class="card kpi"><div class="label">Einnahmen</div><div class="value num income">${fmt(d.income)}</div><div class="sub">${monthName(state.month)}</div></div>
        <div class="card kpi"><div class="label">Ausgaben</div><div class="value num expense">${fmt(d.expense)}</div><div class="sub">${monthName(state.month)}</div></div>
        <div class="card kpi"><div class="label">Saldo</div><div class="value num ${d.saldo >= 0 ? 'income' : 'expense'}">${fmtSigned(d.saldo)}</div>
          <div class="sub">${savingsRate != null ? `Sparquote ${pct(savingsRate)}` : '—'}</div></div>
      </div>
      <div class="grid">
        <section class="card span-2"><h2>Verlauf (12 Monate)</h2>${barChart(d.series, state.month)}</section>

        <section class="card"><h2>Ausgaben nach Kategorie</h2>
          ${topCats.length ? html`<div class="donut-wrap">${donut(topCats, d.expense, 'Ausgaben')}
            <ul class="list">${topCats.map((c) => html`<li><i class="dot" style="--c:${c.color}"></i><span class="grow">${c.label}</span>
              <span class="num">${fmt(c.value)}</span><span class="muted small num">${pct(c.value / (d.expense || 1))}</span></li>`)}</ul></div>`
            : emptyState('🧘', 'Keine Ausgaben in diesem Monat.')}
        </section>

        <section class="card"><div class="card-head"><h2>Budgets</h2><a href="#/planung" class="small">Bearbeiten</a></div>
          ${d.budgets.length ? d.budgets.map((b) => html`<div class="budget-row">
              <div class="top"><span>${b.icon} ${b.name}</span><span class="num ${b.ratio > 1 ? 'expense' : ''}">${fmt(b.spent_cents)} / ${fmt(b.budget_cents)}</span></div>
              <div class="bar ${b.ratio > 1 ? 'over' : b.ratio > 0.85 ? 'warn' : ''}" style="--c:${b.color}"><span style="width:${Math.min(100, b.ratio * 100)}%"></span></div>
              <div class="muted small" style="margin-top:4px">${b.ratio > 1 ? `${fmt(b.spent_cents - b.budget_cents)} überzogen` : `${fmt(b.budget_cents - b.spent_cents)} übrig`}</div></div>`)
            : emptyState('🎚️', 'Noch keine Budgets festgelegt.', html`<a class="btn small" href="#/planung">Budget festlegen</a>`)}
        </section>

        <section class="card"><div class="card-head"><h2>Anstehende Zahlungen</h2><a href="#/planung" class="small">Alle</a></div>
          ${d.upcoming.length ? html`<ul class="list">${d.upcoming.map((u) => html`<li class="clickable" data-action="edit-rec" data-id="${u.recurring_id}">
              <span class="badge" style="--c:${u.kind === 'transfer' ? '#2563eb' : u.category_color || '#94a3b8'}">${u.kind === 'transfer' ? '🔁' : u.category_icon || '❔'}</span>
              <div class="grow"><div class="title">${u.name}</div><div class="meta">${fmtDay(u.date)}</div></div>
              <span class="num ${u.kind}">${u.kind === 'income' ? '+' : u.kind === 'expense' ? '−' : ''}${fmt(u.amount_cents)}</span></li>`)}</ul>`
            : emptyState('📭', 'Keine Daueraufträge in den nächsten 30 Tagen.', html`<button class="btn small" data-action="new-rec">Dauerauftrag anlegen</button>`)}
        </section>

        <section class="card"><div class="card-head"><h2>Konten</h2><a href="#/mehr" class="small">Verwalten</a></div>
          <ul class="list">${d.accounts.filter((a) => !a.archived).map((a) => html`<li class="clickable" data-action="filter-account" data-id="${a.id}">
            <span class="badge" style="--c:${a.color}">${ACCOUNT_ICONS[a.type]}</span>
            <div class="grow"><div class="title">${a.name}</div><div class="meta">${ACCOUNT_TYPES[a.type]}</div></div>
            <span class="num ${a.balance_cents < 0 ? 'expense' : ''}">${fmt(a.balance_cents)}</span></li>`)}</ul>
          <div class="muted small" style="margin-top:8px">Fixkosten/Monat: <b class="num">${fmt(d.fixed.expense)}</b> · feste Einnahmen: <b class="num">${fmt(d.fixed.income)}</b></div>
        </section>

        <section class="card"><div class="card-head"><h2>Sparziele</h2><a href="#/ziele" class="small">Alle</a></div>
          ${d.goals.length ? d.goals.slice(0, 4).map((g) => html`<div class="budget-row" data-action="deposit" data-id="${g.id}" style="cursor:pointer">
              <div class="top"><span>${g.icon} ${g.name}</span><span class="num">${pct(g.progress)}</span></div>
              <div class="bar" style="--c:${g.color}"><span style="width:${g.progress * 100}%"></span></div></div>`)
            : emptyState('🎯', 'Noch keine Sparziele.', html`<button class="btn small" data-action="new-goal">Sparziel anlegen</button>`)}
        </section>

        <section class="card"><div class="card-head"><h2>Letzte Buchungen</h2><a href="#/buchungen" class="small">Alle</a></div>
          ${d.recent.length ? html`<ul class="list">${d.recent.map((t) => txRow(t, { showDate: true }))}</ul>`
            : emptyState('🧾', 'Noch keine Buchungen.', html`<button class="btn primary small" data-action="new-tx">Erste Buchung erfassen</button>`)}
        </section>
      </div>`);
  },

  async transactions(el) {
    const f = state.filters;
    const qs = new URLSearchParams({ month: state.month });
    for (const k of ['account', 'category', 'kind', 'q']) if (f[k]) qs.set(k, f[k]);
    const list = await api(`/api/transactions?${qs}`);
    txCache = new Map(list.map((t) => [t.id, t]));
    const inc = list.filter((t) => t.kind === 'income').reduce((s, t) => s + t.amount_cents, 0);
    const exp = list.filter((t) => t.kind === 'expense').reduce((s, t) => s + t.amount_cents, 0);
    const groups = [];
    for (const t of list) {
      if (groups.at(-1)?.date !== t.date) groups.push({ date: t.date, items: [] });
      groups.at(-1).items.push(t);
    }
    const hasFilter = ['account', 'category', 'kind', 'q'].some((k) => f[k]);

    render(el, html`
      <div class="filters">
        <input type="search" name="q" placeholder="Suchen…" value="${f.q}" data-filter="q">
        <select data-filter="account"><option value="">Alle Konten</option>${state.accounts.map((a) => html`<option value="${a.id}" ${String(a.id) === f.account ? 'selected' : ''}>${a.name}</option>`)}</select>
        <select data-filter="category"><option value="">Alle Kategorien</option><option value="none" ${f.category === 'none' ? 'selected' : ''}>– ohne Kategorie –</option>
          ${state.categories.map((c) => html`<option value="${c.id}" ${String(c.id) === f.category ? 'selected' : ''}>${c.icon} ${c.name}</option>`)}</select>
        <select data-filter="kind"><option value="">Alle Arten</option>${Object.entries(KIND_LABEL).map(([k, v]) => html`<option value="${k}" ${k === f.kind ? 'selected' : ''}>${v}</option>`)}</select>
      </div>
      <div class="summary-strip">
        <span>Einnahmen <b class="num income">${fmt(inc)}</b></span>
        <span>Ausgaben <b class="num expense">${fmt(exp)}</b></span>
        <span>Saldo <b class="num ${inc - exp >= 0 ? 'income' : 'expense'}">${fmtSigned(inc - exp)}</b></span>
        <span class="muted">${list.length} Buchung${list.length === 1 ? '' : 'en'}</span>
        ${hasFilter ? html`<a href="#" data-action="clear-filters">Filter zurücksetzen</a>` : ''}
      </div>
      ${groups.length ? groups.map((g) => {
        const daySum = g.items.reduce((s, t) => s + (t.kind === 'income' ? t.amount_cents : t.kind === 'expense' ? -t.amount_cents : 0), 0);
        return html`<div class="day-head"><span>${fmtDay(g.date)}</span><span class="num">${daySum ? fmtSigned(daySum) : ''}</span></div>
          <div class="card" style="padding:4px 12px"><ul class="list">${g.items.map((t) => txRow(t))}</ul></div>`;
      }) : html`<div class="card">${emptyState('🧾', hasFilter ? 'Keine Buchungen für diese Filter.' : `Keine Buchungen im ${monthName(state.month)}.`, html`<button class="btn primary small" data-action="new-tx">Buchung erfassen</button>`)}</div>`}`);
  },

  async planning(el) {
    const today = localToday();
    const in60 = (() => { const d = parseDate(today); d.setDate(d.getDate() + 60); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; })();
    const [recs, upcoming, dash] = await Promise.all([api('/api/recurring'), api(`/api/upcoming?from=${today}&to=${in60}`), api(`/api/dashboard?month=${today.slice(0, 7)}`)]);
    recCache = new Map(recs.map((r) => [r.id, r]));
    const active = recs.filter((r) => r.active);
    const sum = (k) => active.filter((r) => r.kind === k).reduce((s, r) => s + monthlyEquivalent(r.amount_cents, r.interval), 0);
    const fixIn = sum('income'), fixOut = sum('expense');
    const budgetCats = catsOf('expense');
    const spent = new Map(dash.expenseCategories.map((c) => [c.id, c.spent_cents]));
    const totalBudget = budgetCats.reduce((s, c) => s + (c.budget_cents || 0), 0);

    const recList = (kind, title) => {
      const items = recs.filter((r) => r.kind === kind);
      if (!items.length) return '';
      return html`<div class="section-title">${title}</div><div class="card" style="padding:4px 12px"><ul class="list">${items.map((r) => html`
        <li class="clickable" data-action="edit-rec" data-id="${r.id}" style="${r.active ? '' : 'opacity:.55'}">
          <span class="badge" style="--c:${kind === 'transfer' ? '#2563eb' : r.category_color || '#94a3b8'}">${kind === 'transfer' ? '🔁' : r.category_icon || '❔'}</span>
          <div class="grow"><div class="title">${r.name}</div>
            <div class="meta">${INTERVALS[r.interval]} · ${r.active ? `nächster Termin ${fmtDate(r.next_date)}` : 'pausiert/beendet'} · ${kind === 'transfer' ? `${r.account_name} → ${r.to_account_name}` : r.account_name}</div></div>
          <div style="text-align:right"><div class="num ${kind}">${fmt(r.amount_cents)}</div>
            ${r.interval !== 'monthly' ? html`<div class="muted small num">≈ ${fmt(monthlyEquivalent(r.amount_cents, r.interval))}/Monat</div>` : ''}</div>
        </li>`)}</ul></div>`;
    };

    render(el, html`
      <div class="grid kpis">
        <div class="card kpi"><div class="label">Feste Einnahmen / Monat</div><div class="value num income">${fmt(fixIn)}</div></div>
        <div class="card kpi"><div class="label">Fixkosten / Monat</div><div class="value num expense">${fmt(fixOut)}</div></div>
        <div class="card kpi"><div class="label">Frei verfügbar</div><div class="value num ${fixIn - fixOut >= 0 ? 'income' : 'expense'}">${fmt(fixIn - fixOut)}</div>
          <div class="sub">${totalBudget ? `davon budgetiert: ${fmt(totalBudget)}` : 'nach Fixkosten'}</div></div>
      </div>
      <div class="grid">
        <section>
          <div class="card-head" style="margin:0 4px"><h2 style="font-size:17px">Daueraufträge</h2><button class="btn primary small" data-action="new-rec">＋ Neu</button></div>
          ${recs.length ? [recList('income', 'Einnahmen'), recList('expense', 'Ausgaben'), recList('transfer', 'Umbuchungen / Sparen')]
            : html`<div class="card" style="margin-top:10px">${emptyState('🗓️', 'Lege Miete, Gehalt, Abos & Co. als Dauerauftrag an – sie werden dann automatisch gebucht.')}</div>`}
        </section>
        <section>
          <div class="card"><div class="card-head"><h2>Budgets (${monthName(today.slice(0, 7))})</h2><button class="btn small" data-action="new-cat">＋ Kategorie</button></div>
            <p class="muted small" style="margin-top:-6px">Tippe auf eine Kategorie, um ein monatliches Budget festzulegen.</p>
            ${budgetCats.map((c) => {
              const s = spent.get(c.id) || 0;
              const r = c.budget_cents ? s / c.budget_cents : 0;
              return html`<div class="budget-row" data-action="edit-cat" data-id="${c.id}" style="cursor:pointer">
                <div class="top"><span>${c.icon} ${c.name}</span><span class="num muted">${fmt(s)}${c.budget_cents ? html` / <b class="${r > 1 ? 'expense' : ''}">${fmt(c.budget_cents)}</b>` : ''}</span></div>
                ${c.budget_cents ? html`<div class="bar ${r > 1 ? 'over' : r > 0.85 ? 'warn' : ''}" style="--c:${c.color}"><span style="width:${Math.min(100, r * 100)}%"></span></div>` : ''}
              </div>`;
            })}
          </div>
          <div class="card" style="margin-top:14px"><h2>Nächste 60 Tage</h2>
            ${upcoming.length ? html`<ul class="list">${upcoming.map((u) => html`<li class="clickable" data-action="edit-rec" data-id="${u.recurring_id}">
              <div class="grow"><div class="title">${u.name}</div><div class="meta">${fmtDate(u.date, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}</div></div>
              <span class="num ${u.kind}">${u.kind === 'income' ? '+' : u.kind === 'expense' ? '−' : ''}${fmt(u.amount_cents)}</span></li>`)}</ul>`
              : emptyState('📭', 'Nichts geplant.')}
          </div>
        </section>
      </div>`);
  },

  async goals(el) {
    const goals = await api('/api/goals');
    goalCache = new Map(goals.map((g) => [g.id, g]));
    const totalSaved = goals.reduce((s, g) => s + g.saved_cents, 0);
    const totalTarget = goals.reduce((s, g) => s + g.target_cents, 0);
    const monthly = goals.reduce((s, g) => s + (g.monthly_rate_cents || 0), 0);
    render(el, html`
      <div class="grid kpis">
        <div class="card kpi"><div class="label">Gesamt gespart</div><div class="value num">${fmt(totalSaved)}</div><div class="sub">von ${fmt(totalTarget)}</div></div>
        <div class="card kpi"><div class="label">Nötige Sparrate / Monat</div><div class="value num">${fmt(monthly)}</div><div class="sub">für alle Ziele mit Datum</div></div>
      </div>
      <div class="card-head" style="margin:0 4px 10px"><h2 style="font-size:17px">Sparziele</h2><button class="btn primary small" data-action="new-goal">＋ Neu</button></div>
      ${goals.length ? html`<div class="grid">${goals.map((g) => html`<div class="card goal-card">
        <div class="head"><span class="badge" style="--c:${g.color}">${g.icon}</span>
          <div class="grow"><h3 style="font-size:16px">${g.name}</h3><div class="muted small">${g.deadline ? `bis ${fmtDate(g.deadline)}` : 'ohne Zieldatum'}</div></div>
          <button class="icon-btn" data-action="edit-goal" data-id="${g.id}" aria-label="Bearbeiten">✎</button></div>
        <div class="bar" style="--c:${g.color}; height:12px"><span style="width:${g.progress * 100}%"></span></div>
        <div class="amounts"><span class="num"><b>${fmt(g.saved_cents)}</b> gespart</span><span class="num muted">Ziel ${fmt(g.target_cents)}</span></div>
        <div class="plan">${g.remaining_cents === 0 ? '🎉 Ziel erreicht!'
          : g.monthly_rate_cents != null ? (g.months_left === 0 ? `Zieldatum überschritten – es fehlen noch ${fmt(g.remaining_cents)}.`
            : `Noch ${fmt(g.remaining_cents)} – das sind ${fmt(g.monthly_rate_cents)} pro Monat für ${g.months_left} Monat${g.months_left === 1 ? '' : 'e'}.`)
          : `Noch ${fmt(g.remaining_cents)} bis zum Ziel.`}</div>
        <div class="btn-row"><button class="btn small primary" data-action="deposit" data-id="${g.id}">Ein-/Auszahlen</button></div>
      </div>`)}</div>`
        : html`<div class="card">${emptyState('🎯', 'Setze dir Sparziele – z. B. Notgroschen, Urlaub oder ein neues Fahrrad.', html`<button class="btn primary small" data-action="new-goal">Erstes Sparziel anlegen</button>`)}</div>`}`);
  },

  async settings(el) {
    await loadRefs();
    const years = [...new Set([new Date().getFullYear(), new Date().getFullYear() - 1])];
    const catList = (kind) => html`<ul class="list">${state.categories.filter((c) => c.kind === kind).map((c) => html`
      <li class="clickable" data-action="edit-cat" data-id="${c.id}" style="${c.archived ? 'opacity:.5' : ''}">
        <span class="badge" style="--c:${c.color}">${c.icon}</span><div class="grow"><div class="title">${c.name}</div>
        ${c.budget_cents ? html`<div class="meta">Budget ${fmt(c.budget_cents)} / Monat</div>` : ''}</div>
        ${c.archived ? html`<span class="pill">archiviert</span>` : ''}</li>`)}</ul>`;
    render(el, html`
      <div class="grid">
        <section class="card"><div class="card-head"><h2>Konten</h2><button class="btn small primary" data-action="new-account">＋ Konto</button></div>
          <ul class="list">${state.accounts.map((a) => html`<li class="clickable" data-action="edit-account" data-id="${a.id}" style="${a.archived ? 'opacity:.5' : ''}">
            <span class="badge" style="--c:${a.color}">${ACCOUNT_ICONS[a.type]}</span>
            <div class="grow"><div class="title">${a.name}</div><div class="meta">${ACCOUNT_TYPES[a.type]}${a.archived ? ' · archiviert' : ''}</div></div>
            <span class="num">${fmt(a.balance_cents)}</span></li>`)}</ul>
        </section>
        <section class="card"><div class="card-head"><h2>Ausgaben-Kategorien</h2><button class="btn small" data-action="new-cat" data-kind="expense">＋</button></div>${catList('expense')}</section>
        <section class="card"><div class="card-head"><h2>Einnahmen-Kategorien</h2><button class="btn small" data-action="new-cat" data-kind="income">＋</button></div>${catList('income')}</section>
        <section class="card"><h2>Daten</h2>
          <p class="muted small" style="margin-top:-6px">Alle Daten liegen in der SQLite-Datei im Docker-Volume. Lade regelmäßig eine Sicherung herunter.</p>
          <div class="btn-row" style="margin-bottom:10px">
            <a class="btn" href="/api/backup" download>💾 Sicherung (JSON)</a>
            <button class="btn" data-action="restore">♻️ Sicherung einspielen</button>
          </div>
          <div class="btn-row">
            <a class="btn" href="/api/export.csv" download>📄 CSV (alle)</a>
            ${years.map((y) => html`<a class="btn" href="/api/export.csv?year=${y}" download>CSV ${y}</a>`)}
          </div>
          <input type="file" id="restore-file" accept="application/json,.json" hidden>
        </section>
        <section class="card"><h2>App</h2>
          <div class="btn-row">
            <button class="btn" data-action="install" id="install-btn" ${deferredInstall ? '' : 'hidden'}>📲 App installieren</button>
            ${state.auth.authRequired ? html`<button class="btn danger" data-action="logout">Abmelden</button>` : ''}
          </div>
          <p class="muted small">${state.auth.authRequired ? '' : 'Kein Passwort gesetzt – setze APP_PASSWORD in der docker-compose.yml, um die App zu schützen. '}
            Auf dem iPhone: Teilen → „Zum Home-Bildschirm“. Auf Android/Chrome: Menü → „App installieren“.</p>
        </section>
      </div>`);
  },
};

// ---------- Aktionen (Event-Delegation) ----------
const actions = {
  'new-tx': () => transactionForm(),
  'edit-tx': (ds) => { const t = txCache.get(Number(ds.id)); if (t) transactionForm(t); },
  'new-rec': () => recurringForm(),
  'edit-rec': async (ds) => {
    let r = recCache.get(Number(ds.id));
    if (!r) { const all = await api('/api/recurring'); recCache = new Map(all.map((x) => [x.id, x])); r = recCache.get(Number(ds.id)); }
    if (r) recurringForm(r);
  },
  'new-goal': () => goalForm(),
  'edit-goal': (ds) => goalForm(goalCache.get(Number(ds.id))),
  deposit: (ds) => { const g = goalCache.get(Number(ds.id)); if (g) depositForm(g); },
  'new-account': () => accountForm(),
  'edit-account': (ds) => accountForm(state.accounts.find((a) => a.id === Number(ds.id))),
  'new-cat': (ds) => categoryForm(null, ds.kind || 'expense'),
  'edit-cat': (ds) => categoryForm(state.categories.find((c) => c.id === Number(ds.id))),
  'filter-account': (ds) => { state.filters = { account: ds.id, category: '', kind: '', q: '' }; location.hash = '#/buchungen'; },
  'clear-filters': () => { state.filters = { account: '', category: '', kind: '', q: '' }; refresh(); },
  'goto-month': (ds) => { state.month = ds.month; updateMonthLabel(); refresh(); },
  restore: () => $('#restore-file').click(),
  install: async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $('#install-btn')?.setAttribute('hidden', ''); },
  logout: async () => { await api('/api/logout', { method: 'POST' }); showLogin(); },
};

const view = $('#view');
view.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || !view.contains(el)) return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  e.preventDefault();
  Promise.resolve(fn(el.dataset)).catch((err) => toast(err.message, true));
});
let searchTimer;
view.addEventListener('input', (e) => {
  const k = e.target.dataset.filter;
  if (!k) return;
  state.filters[k] = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    const pos = e.target.selectionStart;
    await refresh();
    const again = view.querySelector(`[data-filter="${k}"]`);
    if (again && k === 'q') { again.focus(); again.setSelectionRange(pos, pos); }
  }, k === 'q' ? 300 : 0);
});
view.addEventListener('change', async (e) => {
  if (e.target.id !== 'restore-file' || !e.target.files[0]) return;
  try {
    const data = JSON.parse(await e.target.files[0].text());
    if (!(await confirmDialog('Sicherung einspielen?', 'Alle aktuellen Daten werden durch den Inhalt der Sicherung ersetzt. Das kann nicht rückgängig gemacht werden.', 'Ersetzen'))) return;
    const r = await api('/api/restore', { method: 'POST', body: data });
    toast(`Wiederhergestellt: ${r.counts.transactions} Buchungen`);
    refresh();
  } catch (err) {
    toast(err instanceof SyntaxError ? 'Datei ist keine gültige JSON-Sicherung' : err.message, true);
  } finally {
    e.target.value = '';
  }
});

$('#fab').addEventListener('click', () => transactionForm());
$('#month-switch').addEventListener('click', (e) => {
  const b = e.target.closest('[data-month]');
  if (!b) return;
  const n = Number(b.dataset.month);
  state.month = n === 0 ? localToday().slice(0, 7) : shiftMonth(state.month, n);
  updateMonthLabel();
  refresh();
});
function updateMonthLabel() { $('#month-label').textContent = monthName(state.month); }

// Tastenkürzel: "n" = neue Buchung, Pfeile = Monat wechseln
document.addEventListener('keydown', (e) => {
  if ($('#dialog').open || e.target.matches('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey || $('#app').hidden) return;
  if (e.key === 'n') { e.preventDefault(); transactionForm(); }
  if (!$('#month-switch').hidden && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    state.month = shiftMonth(state.month, e.key === 'ArrowLeft' ? -1 : 1); updateMonthLabel(); refresh();
  }
});

// ---------- Routing ----------
const ROUTES = {
  '': { view: 'overview', title: 'Übersicht', month: true },
  buchungen: { view: 'transactions', title: 'Buchungen', month: true },
  planung: { view: 'planning', title: 'Planung', month: false },
  ziele: { view: 'goals', title: 'Sparziele', month: false },
  mehr: { view: 'settings', title: 'Einstellungen', month: false },
};
const currentRoute = () => ROUTES[location.hash.replace(/^#\/?/, '').split('?')[0]] || ROUTES[''];

let renderSeq = 0;
async function refresh() {
  const r = currentRoute();
  const seq = ++renderSeq;
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === r.view));
  $('#title').textContent = r.title;
  document.title = `${r.title} · Finanzplaner`;
  $('#month-switch').hidden = !r.month;
  try {
    if (r.view !== 'settings') await loadRefs();
    if (seq !== renderSeq) return;
    const tmp = document.createElement('div');
    await views[r.view](tmp);
    if (seq !== renderSeq) return;
    view.replaceChildren(...tmp.childNodes);
  } catch (err) {
    if (err.status === 401) return;
    render(view, html`<div class="card">${emptyState('⚠️', err.message, html`<button class="btn small" data-reload>Neu laden</button>`)}</div>`);
  }
}
window.addEventListener('hashchange', () => { refresh(); view.focus({ preventScroll: true }); window.scrollTo(0, 0); });

// ---------- PWA ----------
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; $('#install-btn')?.removeAttribute('hidden'); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
function updateOnline() {
  let b = $('#offline');
  if (!navigator.onLine && !b) { b = document.createElement('div'); b.id = 'offline'; b.className = 'offline-banner'; b.textContent = 'Offline – angezeigte Daten sind evtl. nicht aktuell.'; document.body.prepend(b); }
  if (navigator.onLine && b) { b.remove(); refresh(); }
}
window.addEventListener('online', updateOnline);
window.addEventListener('offline', updateOnline);
// Beim Zurückkehren in die App (z. B. am nächsten Tag) aktualisieren
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !$('#app').hidden && !$('#dialog').open) refresh(); });

document.addEventListener('click', (e) => { if (e.target.closest('[data-reload]')) location.reload(); });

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
  $('#app').hidden = false;
  updateMonthLabel();
  updateOnline();
  await refresh();
  if (new URLSearchParams(location.search).get('action') === 'new') { history.replaceState(null, '', location.pathname + location.hash); transactionForm(); }
}
start();
