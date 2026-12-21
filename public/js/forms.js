// Formulare (Bottom-Sheets) für Buchungen, Daueraufträge, Konten, Kategorien und Sparziele.
import { api } from './api.js';
import { state, refresh, activeAccounts } from './state.js';
import {
  html, raw, render, $, fmt, parseAmount, amountInput, currencySymbol, localToday, addDaysStr, fmtDate,
  INTERVALS, KIND_LABEL, ACCOUNT_TYPES, ACCOUNT_ICONS, haptic,
} from './util.js';
import { openSheet, closeSheet, askConfirm, toast, chip, segmented } from './ui.js';
import { flyCoins, confetti, lastTap } from './motion.js';

/** Münzen fliegen zum Vermögen (oder zur Buchungsliste), wenn eine Buchung gespeichert wurde. */
function coinsFor(kind, cents) {
  if (kind === 'transfer') return;
  const target = () => document.querySelector('.hero .big') || document.querySelector('.nav a[data-route="transactions"] .ic');
  flyCoins({ from: { x: lastTap.x, y: lastTap.y }, target, count: Math.min(5, 1 + Math.floor(cents / 25000)), tone: kind, symbol: currencySymbol(), delay: 260 });
}

function requireAmount(form, name = 'amount', label = 'Betrag') {
  const c = parseAmount(form.elements[name].value);
  if (c == null || Number.isNaN(c)) throw new Error(`${label} ist ungültig`);
  if (c <= 0) throw new Error(`${label} muss größer als 0 sein`);
  return c;
}

const amountField = (cents, { autofocus = true, name = 'amount' } = {}) => html`
  <div class="amount-wrap"><span class="cur">${currencySymbol()}</span>
    <input name="${name}" class="amount-input" inputmode="decimal" placeholder="0,00" value="${amountInput(cents)}" autocomplete="off" ${autofocus ? 'data-autofocus' : ''} required aria-label="Betrag"></div>`;

function accountPicker(selected, name = 'account_id') {
  const accs = state.accounts.filter((a) => !a.archived || a.id === selected);
  if (accs.length <= 4) return html`<div class="chips">${accs.map((a) => chip(name, a.id, `${ACCOUNT_ICONS[a.type] || ''} ${a.name}`, a.id === selected))}</div>`;
  return html`<select name="${name}">${accs.map((a) => html`<option value="${a.id}" ${a.id === selected ? 'selected' : ''}>${ACCOUNT_ICONS[a.type] || ''} ${a.name}</option>`)}</select>`;
}
const accountSelect = (selected, name) => html`<select name="${name}">${state.accounts.filter((a) => !a.archived || a.id === selected)
  .map((a) => html`<option value="${a.id}" ${a.id === selected ? 'selected' : ''}>${ACCOUNT_ICONS[a.type] || ''} ${a.name}</option>`)}</select>`;

/** Kategorie-/Konto-Auswahl passend zur Art der Buchung. */
function bookingTargets(kind, item = {}) {
  const acc = item.account_id ?? activeAccounts()[0]?.id;
  if (kind === 'transfer') {
    const to = item.to_account_id ?? activeAccounts().find((a) => a.id !== acc)?.id;
    return html`<div class="field-row"><label class="field">Von Konto${accountSelect(acc, 'account_id')}</label>
      <label class="field">Auf Konto${accountSelect(to, 'to_account_id')}</label></div>`;
  }
  const cats = state.categories.filter((c) => c.kind === kind && (!c.archived || c.id === item.category_id));
  return html`<div><span class="label-sm">Kategorie</span><div class="chips scroll">
      ${chip('category_id', '', 'Ohne', item.category_id == null)}
      ${cats.map((c) => chip('category_id', c.id, `${c.icon} ${c.name}`, c.id === item.category_id))}</div></div>
    <div><span class="label-sm">Konto</span>${accountPicker(acc)}</div>`;
}

function quickSuggestions(kind) {
  const items = state.suggestions.filter((s) => s.kind === kind && (s.note || s.category_name)).slice(0, 6);
  if (!items.length) return '';
  return html`<div><span class="label-sm">Schnell auswählen</span><div class="chips">
    ${items.map((s, i) => html`<button type="button" class="qchip" data-quick="${state.suggestions.indexOf(s)}">${s.category_icon || '•'} ${s.note || s.category_name}</button>`)}</div></div>`;
}

function applySuggestion(form, s) {
  if (!form.elements.amount.value && s.last_amount) form.elements.amount.value = amountInput(s.last_amount);
  const cat = form.querySelector(`input[name="category_id"][value="${s.category_id ?? ''}"]`);
  if (cat) cat.checked = true;
  const acc = form.querySelector(`select[name="account_id"], input[name="account_id"][value="${s.account_id}"]`);
  if (acc?.tagName === 'SELECT') acc.value = s.account_id; else if (acc) acc.checked = true;
  form.elements.note.value = s.note || '';
  form.dataset.catTouched = '1';
  haptic();
}

function bookingPayload(form) {
  const kind = form.elements.kind.value;
  const p = { kind, amount_cents: requireAmount(form), account_id: Number(form.elements.account_id.value), note: form.elements.note?.value ?? '' };
  if (kind === 'transfer') p.to_account_id = Number(form.elements.to_account_id.value);
  else p.category_id = form.elements.category_id.value ? Number(form.elements.category_id.value) : null;
  return p;
}
const txBody = (t) => ({ date: t.date, kind: t.kind, amount_cents: t.amount_cents, category_id: t.category_id, account_id: t.account_id, to_account_id: t.to_account_id, note: t.note });

function defaultDate() {
  const t = localToday();
  return t.startsWith(state.month) ? t : `${state.month}-01`;
}

// ---------- Buchung ----------
export function transactionForm(tx = null, defaults = {}) {
  if (!activeAccounts().length) return toast('Bitte zuerst ein Konto anlegen', { error: true });
  const item = tx || { kind: 'expense', date: defaultDate(), ...defaults };
  const today = localToday();
  const noteNames = [...new Set(state.suggestions.map((s) => s.note).filter(Boolean))];

  openSheet({
    title: tx ? 'Buchung bearbeiten' : 'Neue Buchung',
    body: html`
      ${segmented('kind', [['expense', 'Ausgabe'], ['income', 'Einnahme'], ['transfer', 'Umbuchung']], item.kind)}
      ${amountField(item.amount_cents)}
      <div id="quick">${tx ? '' : quickSuggestions(item.kind)}</div>
      <div id="targets" class="sheet-section">${bookingTargets(item.kind, item)}</div>
      <div>
        <span class="label-sm">Datum</span>
        <div class="chips" style="margin-bottom:8px">
          ${chip('datequick', today, 'Heute', item.date === today)}
          ${chip('datequick', addDaysStr(today, -1), 'Gestern', item.date === addDaysStr(today, -1))}
        </div>
        <input type="date" name="date" value="${item.date}" required aria-label="Datum">
      </div>
      <label class="field">Notiz
        <input name="note" value="${item.note || ''}" maxlength="500" placeholder="z. B. Wocheneinkauf" list="note-list" autocomplete="off">
      </label>
      <datalist id="note-list">${noteNames.map((n) => html`<option value="${n}"></option>`)}</datalist>
      ${tx ? (tx.recurring_id ? html`<p class="muted small">🔁 Aus einem Dauerauftrag erzeugt.</p>` : '') : html`
        <label class="check"><input type="checkbox" name="repeat"> Regelmäßig wiederholen (Dauerauftrag)</label>
        <label class="field" id="repeat-interval" hidden>Intervall
          <select name="interval">${Object.entries(INTERVALS).map(([k, v]) => html`<option value="${k}" ${k === 'monthly' ? 'selected' : ''}>${v}</option>`)}</select></label>`}`,
    onOpen: (form) => { const a = form.elements.amount; if (!tx || matchMedia('(pointer: fine)').matches) setTimeout(() => a.focus(), 60); },
    onInput: (e, form) => {
      const n = e.target.name;
      if (n === 'kind' && e.type === 'change') {
        render($('#targets', form), bookingTargets(e.target.value, { account_id: Number(form.elements.account_id?.value) || undefined }));
        if (!tx) render($('#quick', form), quickSuggestions(e.target.value));
        form.dataset.catTouched = '';
      } else if (n === 'category_id') {
        form.dataset.catTouched = '1';
      } else if (n === 'datequick' && e.type === 'change') {
        form.elements.date.value = e.target.value;
      } else if (n === 'date') {
        form.querySelectorAll('input[name="datequick"]').forEach((r) => { r.checked = r.value === e.target.value; });
      } else if (n === 'repeat') {
        $('#repeat-interval', form).hidden = !e.target.checked;
      } else if (n === 'note' && e.type === 'change' && !tx && !form.dataset.catTouched) {
        const kind = form.elements.kind.value;
        const s = state.suggestions.find((x) => x.kind === kind && x.note && x.note.toLowerCase() === e.target.value.trim().toLowerCase());
        if (s) applySuggestion(form, s);
      }
    },
    onClick: (e, form) => {
      const q = e.target.closest('[data-quick]');
      if (q) applySuggestion(form, state.suggestions[Number(q.dataset.quick)]);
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
        toast('Buchung gespeichert');
        coinsFor(p.kind, p.amount_cents);
      }
      haptic(15);
      refresh();
    },
    onDelete: tx ? async () => {
      await api(`/api/transactions/${tx.id}`, { method: 'DELETE' });
      refresh();
      toast('Buchung gelöscht', { action: { label: 'Rückgängig', onClick: async () => {
        try { await api('/api/transactions', { method: 'POST', body: txBody(tx) }); toast('Wiederhergestellt'); refresh(); } catch (err) { toast(err.message, { error: true }); }
      } } });
    } : null,
    extraButtons: tx ? [{ label: 'Duplizieren', onClick: async () => { setTimeout(() => transactionForm(null, { ...txBody(tx), date: localToday() }), 0); } }] : [],
  });
}

// ---------- Dauerauftrag ----------
export function recurringForm(r = null) {
  if (!activeAccounts().length) return toast('Bitte zuerst ein Konto anlegen', { error: true });
  const item = r || { kind: 'expense', interval: 'monthly', start_date: localToday(), active: 1 };
  openSheet({
    title: r ? 'Dauerauftrag bearbeiten' : 'Neuer Dauerauftrag',
    body: html`
      ${segmented('kind', [['expense', 'Ausgabe'], ['income', 'Einnahme'], ['transfer', 'Umbuchung']], item.kind)}
      <label class="field">Bezeichnung<input name="name" value="${item.name || ''}" maxlength="120" placeholder="z. B. Miete, Netflix, Gehalt" required></label>
      <div class="field-row">
        <label class="field">Betrag<input name="amount" inputmode="decimal" placeholder="0,00" value="${amountInput(item.amount_cents)}" required></label>
        <label class="field">Intervall<select name="interval">${Object.entries(INTERVALS).map(([k, v]) => html`<option value="${k}" ${k === item.interval ? 'selected' : ''}>${v}</option>`)}</select></label>
      </div>
      <div id="targets">${bookingTargets(item.kind, item)}</div>
      <div class="field-row">
        <label class="field">Erster Termin<input type="date" name="start_date" value="${item.start_date}" required></label>
        <label class="field">Letzter Termin<input type="date" name="end_date" value="${item.end_date || ''}"></label>
      </div>
      <label class="field">Notiz für Buchungen<input name="note" value="${item.note || ''}" maxlength="500" placeholder="Standard: Bezeichnung"></label>
      ${r ? html`<label class="check"><input type="checkbox" name="active" ${item.active ? 'checked' : ''}> Aktiv</label>
              <p class="muted small">Nächster Termin: ${fmtDate(item.next_date)} · bisher ${item.occurrences}× gebucht</p>`
          : html`<label class="check"><input type="checkbox" name="backfill"> Vergangene Termine seit dem ersten Termin nachbuchen</label>`}
      <p class="muted small">Fällige Termine werden automatisch als Buchung angelegt.</p>`,
    onInput: (e, form) => {
      if (e.target.name === 'kind' && e.type === 'change') render($('#targets', form), bookingTargets(e.target.value, { account_id: Number(form.elements.account_id?.value) || undefined }));
    },
    onSubmit: async (form) => {
      const p = { ...bookingPayload(form), name: form.elements.name.value, interval: form.elements.interval.value, start_date: form.elements.start_date.value, end_date: form.elements.end_date.value || null };
      if (r) { p.active = form.elements.active.checked; await api(`/api/recurring/${r.id}`, { method: 'PUT', body: p }); }
      else { p.backfill = form.elements.backfill.checked; await api('/api/recurring', { method: 'POST', body: p }); }
      toast('Dauerauftrag gespeichert');
      refresh();
    },
    onDelete: r ? async () => {
      openSheet({
        title: 'Dauerauftrag löschen?',
        body: html`<p>„${r.name}“ wird nicht mehr automatisch gebucht. Was soll mit den bereits erzeugten Buchungen passieren?</p>`,
        extraButtons: [
          { label: 'Buchungen behalten', onClick: async () => { await api(`/api/recurring/${r.id}`, { method: 'DELETE' }); toast('Dauerauftrag gelöscht'); refresh(); } },
          { label: 'Auch Buchungen löschen', onClick: async () => { await api(`/api/recurring/${r.id}?withTransactions=1`, { method: 'DELETE' }); toast('Dauerauftrag und Buchungen gelöscht'); refresh(); } },
        ],
      });
      return true;
    } : null,
  });
}

// ---------- Konto ----------
export function accountForm(a = null) {
  const item = a || { type: 'giro', color: '#2563eb', initial_cents: 0 };
  openSheet({
    title: a ? 'Konto bearbeiten' : 'Neues Konto',
    body: html`
      <label class="field">Name<input name="name" value="${item.name || ''}" maxlength="80" placeholder="z. B. Sparkasse, Tagesgeld" required></label>
      <div class="field-row">
        <label class="field">Typ<select name="type">${Object.entries(ACCOUNT_TYPES).map(([k, v]) => html`<option value="${k}" ${k === item.type ? 'selected' : ''}>${ACCOUNT_ICONS[k]} ${v}</option>`)}</select></label>
        <label class="field">Farbe<input type="color" name="color" value="${item.color}"></label>
      </div>
      <label class="field">${a ? 'Anfangsbestand' : 'Aktueller Kontostand'}<input name="initial" inputmode="decimal" value="${amountInput(item.initial_cents)}" placeholder="0,00">
        <span class="hint">${a ? 'Kontostand vor der ersten erfassten Buchung. Zum Angleichen an den echten Stand nutze „Kontostand abgleichen“.' : 'Der Stand heute – ab jetzt zählen deine Buchungen. Negative Werte mit Minus eingeben.'}</span></label>
      ${a ? html`<label class="check"><input type="checkbox" name="archived" ${item.archived ? 'checked' : ''}> Archiviert (ausblenden, Historie bleibt)</label>` : ''}`,
    onSubmit: async (form) => {
      const initial = parseAmount(form.elements.initial.value) ?? 0;
      if (Number.isNaN(initial)) throw new Error('Kontostand ist ungültig');
      const body = { name: form.elements.name.value, type: form.elements.type.value, color: form.elements.color.value, initial_cents: initial, archived: a ? form.elements.archived.checked : false };
      await api(a ? `/api/accounts/${a.id}` : '/api/accounts', { method: a ? 'PUT' : 'POST', body });
      toast('Konto gespeichert');
      refresh();
    },
    extraButtons: a ? [{ label: 'Kontostand abgleichen', onClick: async () => { balanceForm(a); return true; } }] : [],
    onDelete: a ? async () => {
      if (!(await askConfirm({ title: `„${a.name}“ löschen?`, text: 'Alle Buchungen und Daueraufträge dieses Kontos werden mitgelöscht. Tipp: Archivieren behält die Historie.', label: 'Endgültig löschen' }))) return true;
      await api(`/api/accounts/${a.id}`, { method: 'DELETE' });
      toast('Konto gelöscht');
      refresh();
    } : null,
  });
}

/** Gleicht den berechneten Kontostand an den echten an, indem der Anfangsbestand angepasst wird (keine Scheinbuchung). */
export function balanceForm(a) {
  openSheet({
    title: 'Kontostand abgleichen',
    body: html`<p class="muted">Gib den echten Kontostand von „${a.name}“ ein. Die App rechnet ${fmt(a.balance_cents)} auf diesen Wert um, ohne eine Buchung zu erzeugen.</p>
      ${amountField(a.balance_cents, { name: 'actual' })}`,
    submitLabel: 'Abgleichen',
    onSubmit: async (form) => {
      const actual = parseAmount(form.elements.actual.value);
      if (actual == null || Number.isNaN(actual)) throw new Error('Kontostand ist ungültig');
      const delta = actual - a.balance_cents;
      await api(`/api/accounts/${a.id}`, { method: 'PUT', body: { name: a.name, type: a.type, color: a.color, archived: !!a.archived, initial_cents: a.initial_cents + delta } });
      toast(delta === 0 ? 'Stand stimmte bereits' : 'Kontostand abgeglichen');
      refresh();
    },
  });
}

// ---------- Kategorie ----------
export function categoryForm(c = null, kind = 'expense') {
  const item = c || { kind, color: '#64748b', icon: '📦' };
  openSheet({
    title: c ? 'Kategorie bearbeiten' : 'Neue Kategorie',
    body: html`
      ${segmented('kind', [['expense', 'Ausgabe'], ['income', 'Einnahme']], item.kind)}
      <div class="field-row" style="grid-template-columns: 90px 1fr">
        <label class="field">Symbol<input name="icon" value="${item.icon}" maxlength="16" style="text-align:center;font-size:22px"></label>
        <label class="field">Name<input name="name" value="${item.name || ''}" maxlength="80" required></label>
      </div>
      <div class="field-row">
        <label class="field">Farbe<input type="color" name="color" value="${item.color}"></label>
        <label class="field" id="budget-field" ${item.kind === 'income' ? 'hidden' : ''}>Monatsbudget<input name="budget" inputmode="decimal" value="${amountInput(item.budget_cents)}" placeholder="kein Budget"></label>
      </div>
      ${c ? html`<label class="check"><input type="checkbox" name="archived" ${item.archived ? 'checked' : ''}> Archiviert (nicht mehr zur Auswahl)</label>` : ''}`,
    onInput: (e, form) => { if (e.target.name === 'kind') $('#budget-field', form).hidden = e.target.value === 'income'; },
    onSubmit: async (form) => {
      const k = form.elements.kind.value;
      const budget = k === 'expense' ? parseAmount(form.elements.budget.value) : null;
      if (Number.isNaN(budget) || (budget != null && budget <= 0)) throw new Error('Budget ist ungültig');
      const body = { name: form.elements.name.value, kind: k, icon: form.elements.icon.value, color: form.elements.color.value, budget_cents: budget, archived: c ? form.elements.archived.checked : false };
      await api(c ? `/api/categories/${c.id}` : '/api/categories', { method: c ? 'PUT' : 'POST', body });
      toast('Kategorie gespeichert');
      refresh();
    },
    onDelete: c ? async () => {
      if (!(await askConfirm({ title: `„${c.name}“ löschen?`, text: 'Bestehende Buchungen bleiben erhalten, verlieren aber ihre Kategorie.' }))) return true;
      await api(`/api/categories/${c.id}`, { method: 'DELETE' });
      toast('Kategorie gelöscht');
      refresh();
    } : null,
  });
}

// ---------- Sparziele ----------
export function goalForm(g = null) {
  const item = g || { color: '#16a34a', icon: '🎯', saved_cents: 0 };
  openSheet({
    title: g ? 'Sparziel bearbeiten' : 'Neues Sparziel',
    body: html`
      <div class="field-row" style="grid-template-columns: 90px 1fr">
        <label class="field">Symbol<input name="icon" value="${item.icon}" maxlength="16" style="text-align:center;font-size:22px"></label>
        <label class="field">Name<input name="name" value="${item.name || ''}" maxlength="120" placeholder="z. B. Urlaub, Notgroschen" required></label>
      </div>
      <div class="field-row">
        <label class="field">Zielbetrag<input name="target" inputmode="decimal" value="${amountInput(item.target_cents)}" placeholder="0,00" required></label>
        <label class="field">Bereits gespart<input name="saved" inputmode="decimal" value="${amountInput(item.saved_cents)}" placeholder="0,00"></label>
      </div>
      <div class="field-row">
        <label class="field">Zieldatum<input type="date" name="deadline" value="${item.deadline || ''}"></label>
        <label class="field">Farbe<input type="color" name="color" value="${item.color}"></label>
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
      if (!(await askConfirm({ title: `„${g.name}“ löschen?`, text: 'Das Sparziel wird entfernt.' }))) return true;
      await api(`/api/goals/${g.id}`, { method: 'DELETE' });
      toast('Sparziel gelöscht');
      refresh();
    } : null,
  });
}

export function depositForm(g) {
  openSheet({
    title: `${g.icon} ${g.name}`,
    body: html`
      ${segmented('dir', [['in', 'Einzahlen'], ['out', 'Entnehmen']], 'in')}
      ${amountField(g.monthly_rate_cents || null)}
      <p class="muted small">Aktuell gespart: ${fmt(g.saved_cents)} von ${fmt(g.target_cents)}${g.monthly_rate_cents ? ` · empfohlene Rate: ${fmt(g.monthly_rate_cents)}/Monat` : ''}</p>`,
    submitLabel: 'Buchen',
    onSubmit: async (form) => {
      const c = requireAmount(form);
      const delta = form.elements.dir.value === 'out' ? -c : c;
      await api(`/api/goals/${g.id}/deposit`, { method: 'POST', body: { amount_cents: delta } });
      const reached = g.saved_cents < g.target_cents && g.saved_cents + delta >= g.target_cents;
      toast(reached ? 'Ziel erreicht!' : 'Sparziel aktualisiert');
      if (reached) setTimeout(() => confetti({ x: innerWidth / 2, y: innerHeight * 0.45 }, 70), 350);
      haptic(15);
      refresh();
    },
    onOpen: (form) => setTimeout(() => form.elements.amount.focus(), 60),
  });
}

export { closeSheet, raw };
