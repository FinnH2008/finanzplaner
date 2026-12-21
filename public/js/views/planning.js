import { api } from '../api.js';
import { state } from '../state.js';
import {
  html, raw, render, fmt, fmtRound, pct, fmtDate, localToday, addDaysStr, monthName, INTERVALS, monthlyEquivalent,
} from '../util.js';
import { icon } from '../icons.js';
import { emptyState } from './common.js';
import { cache } from '../cache.js';

const TABS = [['', 'Daueraufträge'], ['budgets', 'Budgets'], ['ziele', 'Sparziele']];

const tabs = (sub) => html`<div class="tabs" role="tablist">${TABS.map(([k, label]) => html`<a href="#/planung${k ? '/' + k : ''}" role="tab" class="${sub === k ? 'active' : ''}">${label}</a>`)}</div>`;

export async function planning(el, sub = '') {
  const view = { '': recurringTab, budgets: budgetsTab, ziele: goalsTab }[sub] || recurringTab;
  const body = await view();
  render(el, html`${tabs(sub in { budgets: 1, ziele: 1 } ? sub : '')}${body}`);
}

async function recurringTab() {
  const today = localToday();
  const [recs, upcoming] = await Promise.all([api('/api/recurring'), api(`/api/upcoming?from=${today}&to=${addDaysStr(today, 60)}`)]);
  cache.rec = new Map(recs.map((r) => [r.id, r]));
  const active = recs.filter((r) => r.active);
  const sum = (k) => active.filter((r) => r.kind === k).reduce((s, r) => s + monthlyEquivalent(r.amount_cents, r.interval), 0);
  const fixIn = sum('income');
  const fixOut = sum('expense');

  const group = (kind, title) => {
    const items = recs.filter((r) => r.kind === kind);
    if (!items.length) return '';
    return html`<div class="section-title">${title}</div><div class="card flush"><ul class="list">${items.map((r) => html`
      <li class="tap" data-action="edit-rec" data-id="${r.id}" style="${r.active ? '' : 'opacity:.55'}">
        <span class="badge" style="--c:${kind === 'transfer' ? '#2563eb' : r.category_color || '#94a3b8'}">${kind === 'transfer' ? '🔁' : r.category_icon || '❔'}</span>
        <div class="grow"><div class="title">${r.name}</div>
          <div class="meta">${INTERVALS[r.interval]} · ${r.active ? `nächster ${fmtDate(r.next_date, { day: '2-digit', month: '2-digit' })}` : 'beendet'} · ${kind === 'transfer' ? `${r.account_name} → ${r.to_account_name}` : r.account_name}</div></div>
        <div style="text-align:right"><div class="amount num ${kind}">${fmt(r.amount_cents)}</div>
          ${r.interval !== 'monthly' ? html`<div class="muted small num">≈ ${fmtRound(monthlyEquivalent(r.amount_cents, r.interval))}/Mon.</div>` : ''}</div>
      </li>`)}</ul></div>`;
  };

  return html`
    <div class="kpis">
      <div class="card kpi"><div class="label">Feste Einnahmen</div><div class="value num income">${fmtRound(fixIn)}</div><div class="sub">pro Monat</div></div>
      <div class="card kpi"><div class="label">Fixkosten</div><div class="value num expense">${fmtRound(fixOut)}</div><div class="sub">pro Monat</div></div>
      <div class="card kpi"><div class="label">Bleibt übrig</div><div class="value num ${fixIn - fixOut >= 0 ? 'income' : 'expense'}">${fmtRound(fixIn - fixOut)}</div><div class="sub">nach Fixkosten</div></div>
    </div>
    <div class="grid wide-left">
      <div>
        <div class="card-head" style="margin:0 6px 4px"><h2 style="font-size:17px">Daueraufträge</h2><button class="btn primary small" data-action="new-rec">${raw(icon('plus', { size: 16 }))} Neu</button></div>
        ${recs.length ? [group('income', 'Einnahmen'), group('expense', 'Ausgaben'), group('transfer', 'Umbuchungen & Sparen')]
          : html`<div class="card" style="margin-top:10px">${emptyState('🗓️', 'Lege Miete, Gehalt, Abos & Co. als Dauerauftrag an – sie werden dann automatisch gebucht.', html`<button class="btn primary small" data-action="new-rec">Ersten Dauerauftrag anlegen</button>`)}</div>`}
      </div>
      <div class="card"><h2>Nächste 60 Tage</h2>
        ${upcoming.length ? html`<ul class="list">${upcoming.map((u) => html`<li class="tap" data-action="edit-rec" data-id="${u.recurring_id}">
          <div class="grow"><div class="title">${u.name}</div><div class="meta">${fmtDate(u.date, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}</div></div>
          <span class="amount num ${u.kind}">${u.kind === 'income' ? '+' : u.kind === 'expense' ? '−' : ''}${fmt(u.amount_cents)}</span></li>`)}</ul>`
          : emptyState('📭', 'Nichts geplant.')}
      </div>
    </div>`;
}

async function budgetsTab() {
  const dash = await api(`/api/dashboard?month=${localToday().slice(0, 7)}`);
  await Promise.resolve();
  const spent = new Map(dash.expenseCategories.map((c) => [c.id, c.spent_cents]));
  const cats = state.categories.filter((c) => c.kind === 'expense' && !c.archived);
  const total = cats.reduce((s, c) => s + (c.budget_cents || 0), 0);
  const used = cats.filter((c) => c.budget_cents).reduce((s, c) => s + (spent.get(c.id) || 0), 0);
  const withBudget = cats.filter((c) => c.budget_cents);
  const without = cats.filter((c) => !c.budget_cents);

  const rowFor = (c) => {
    const s = spent.get(c.id) || 0;
    const r = c.budget_cents ? s / c.budget_cents : 0;
    return html`<button class="budget-row" data-action="edit-cat" data-id="${c.id}">
      <div class="top"><span>${c.icon} ${c.name}</span><span class="num ${r > 1 ? 'expense' : 'muted'}" style="font-size:14px">${fmt(s)}${c.budget_cents ? html` / <b>${fmt(c.budget_cents)}</b>` : ''}</span></div>
      ${c.budget_cents ? html`<div class="bar ${r > 1 ? 'over' : r > 0.85 ? 'warn' : ''}" style="--c:${c.color}"><span style="width:${Math.min(100, r * 100)}%"></span></div>
        <div class="sub">${r > 1 ? html`<span class="expense">${fmt(s - c.budget_cents)} überzogen</span>` : `${fmt(c.budget_cents - s)} übrig`} · ${pct(r)}</div>` : ''}
    </button>`;
  };

  return html`
    <div class="card"><div class="card-head"><h2>${monthName(localToday().slice(0, 7))}</h2><button class="btn small" data-action="new-cat" data-kind="expense">${raw(icon('plus', { size: 16 }))} Kategorie</button></div>
      ${total ? html`<div class="kv"><span class="k">Budgetiert</span><span class="v num">${fmt(total)}</span><span class="k">Davon ausgegeben</span><span class="v num">${fmt(used)}</span></div>
        <div class="bar thick" style="margin-top:12px"><span style="width:${Math.min(100, (used / total) * 100)}%"></span></div>` : html`<p class="muted">Tippe auf eine Kategorie und lege ein Monatsbudget fest. Bei 80 % und 100 % kannst du dich benachrichtigen lassen.</p>`}
    </div>
    ${withBudget.length ? html`<div class="section-title">Mit Budget</div><div class="card flush">${withBudget.map(rowFor)}</div>` : ''}
    <div class="section-title">Ohne Budget</div><div class="card flush">${without.length ? without.map(rowFor) : html`<p class="muted" style="padding:14px 0">Alle Kategorien haben ein Budget. 👏</p>`}</div>`;
}

async function goalsTab() {
  const goals = await api('/api/goals');
  cache.goals = new Map(goals.map((g) => [g.id, g]));
  const totalSaved = goals.reduce((s, g) => s + g.saved_cents, 0);
  const totalTarget = goals.reduce((s, g) => s + g.target_cents, 0);
  const monthly = goals.reduce((s, g) => s + (g.monthly_rate_cents || 0), 0);
  return html`
    <div class="kpis">
      <div class="card kpi"><div class="label">Gespart</div><div class="value num">${fmtRound(totalSaved)}</div><div class="sub">von ${fmtRound(totalTarget)}</div></div>
      <div class="card kpi"><div class="label">Nötige Rate</div><div class="value num">${fmtRound(monthly)}</div><div class="sub">pro Monat, Ziele mit Datum</div></div>
    </div>
    <div class="card-head" style="margin:0 6px 10px"><h2 style="font-size:17px">Sparziele</h2><button class="btn primary small" data-action="new-goal">${raw(icon('plus', { size: 16 }))} Neu</button></div>
    ${goals.length ? html`<div class="grid">${goals.map((g) => html`<div class="card">
      <div class="goal-head"><span class="badge" style="--c:${g.color}">${g.icon}</span>
        <div class="grow"><h3 style="font-size:17px">${g.name}</h3><div class="muted small">${g.deadline ? `bis ${fmtDate(g.deadline)}` : 'ohne Zieldatum'}</div></div>
        <button class="icon-btn" data-action="edit-goal" data-id="${g.id}" aria-label="Bearbeiten">${raw(icon('edit', { size: 20 }))}</button></div>
      <div class="bar thick" style="--c:${g.color}"><span style="width:${g.progress * 100}%"></span></div>
      <div class="goal-amounts"><span class="num"><b>${fmt(g.saved_cents)}</b> <span class="muted">(${pct(g.progress)})</span></span><span class="num muted">Ziel ${fmt(g.target_cents)}</span></div>
      <div class="goal-plan">${g.remaining_cents === 0 ? '🎉 Ziel erreicht!'
        : g.monthly_rate_cents != null ? (g.months_left === 0 ? `Zieldatum überschritten – es fehlen noch ${fmt(g.remaining_cents)}.`
          : `Noch ${fmt(g.remaining_cents)} – das sind ${fmt(g.monthly_rate_cents)} pro Monat für ${g.months_left} Monat${g.months_left === 1 ? '' : 'e'}.`)
        : `Noch ${fmt(g.remaining_cents)} bis zum Ziel.`}</div>
      <div class="btn-row" style="margin-top:14px"><button class="btn small primary" data-action="deposit" data-id="${g.id}">Ein-/Auszahlen</button></div>
    </div>`)}</div>`
      : html`<div class="card">${emptyState('🎯', 'Setze dir Sparziele – z. B. Notgroschen, Urlaub oder ein neues Fahrrad.', html`<button class="btn primary small" data-action="new-goal">Erstes Sparziel anlegen</button>`)}</div>`}`;
}
