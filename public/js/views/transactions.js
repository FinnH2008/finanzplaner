import { api } from '../api.js';
import { state } from '../state.js';
import { html, raw, render, fmt, fmtSigned, fmtDay, monthName, KIND_LABEL } from '../util.js';
import { icon } from '../icons.js';
import { emptyState, txRow } from './common.js';
import { cache } from '../cache.js';

const KINDS = [['', 'Alle'], ['expense', 'Ausgaben'], ['income', 'Einnahmen'], ['transfer', 'Umbuchungen']];

export async function transactions(el) {
  const f = state.filters;
  const qs = new URLSearchParams({ month: state.month });
  for (const k of ['account', 'category', 'kind', 'q']) if (f[k]) qs.set(k, f[k]);
  const list = await api(`/api/transactions?${qs}`);
  cache.tx = new Map(list.map((t) => [t.id, t]));

  const inc = list.filter((t) => t.kind === 'income').reduce((s, t) => s + t.amount_cents, 0);
  const exp = list.filter((t) => t.kind === 'expense').reduce((s, t) => s + t.amount_cents, 0);
  const groups = [];
  for (const t of list) {
    if (groups.at(-1)?.date !== t.date) groups.push({ date: t.date, items: [] });
    groups.at(-1).items.push(t);
  }
  const activeFilters = ['account', 'category'].filter((k) => f[k]).length;
  const hasFilter = activeFilters > 0 || f.kind || f.q;

  render(el, html`
    <div class="searchbar">
      <div class="input-ic">${raw(icon('search', { size: 18 }))}<input type="search" placeholder="Buchungen durchsuchen" value="${f.q}" data-filter="q" aria-label="Suchen"></div>
      <button class="btn filter-btn" data-action="open-filters" aria-label="Filter">${raw(icon('filter', { size: 20 }))}${activeFilters ? html`<span class="count">${activeFilters}</span>` : ''}</button>
    </div>
    <div class="tabs" role="tablist">
      ${KINDS.map(([k, label]) => html`<a href="#" role="tab" class="${f.kind === k ? 'active' : ''}" data-action="set-kind" data-kind="${k}">${label}</a>`)}
    </div>
    <div class="summary-strip">
      <span>Einnahmen <b class="num income">${fmt(inc)}</b></span>
      <span>Ausgaben <b class="num expense">${fmt(exp)}</b></span>
      <span>Saldo <b class="num ${inc - exp >= 0 ? 'income' : 'expense'}">${fmtSigned(inc - exp)}</b></span>
      ${hasFilter ? html`<a href="#" data-action="clear-filters">Filter zurücksetzen</a>` : ''}
    </div>
    ${groups.length ? groups.map((g) => {
      const daySum = g.items.reduce((s, t) => s + (t.kind === 'income' ? t.amount_cents : t.kind === 'expense' ? -t.amount_cents : 0), 0);
      return html`<div class="day-head"><span>${fmtDay(g.date)}</span><span class="num">${daySum ? fmtSigned(daySum) : ''}</span></div>
        <div class="card flush"><ul class="list">${g.items.map((t) => txRow(t))}</ul></div>`;
    }) : html`<div class="card" style="margin-top:14px">${emptyState('🧾', hasFilter ? 'Keine Buchungen für diese Filter.' : `Keine Buchungen im ${monthName(state.month)}.`, html`<button class="btn primary small" data-action="new-tx">Buchung erfassen</button>`)}</div>`}`);
}
