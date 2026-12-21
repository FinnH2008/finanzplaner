import { api } from '../api.js';
import { state } from '../state.js';
import { html, raw, render, fmt, fmtRound, fmtRoundSigned, pct, monthName, fmtDate } from '../util.js';
import { barChart, lineChart, donut } from '../charts.js';
import { emptyState } from './common.js';
import { cache } from '../cache.js';

const PERIODS = [[3, '3 Monate'], [6, '6 Monate'], [12, '12 Monate'], [24, '2 Jahre']];
let months = 6;

export const setReportMonths = (n) => { months = n; };

function change(cents, prev) {
  if (!prev) return '';
  const d = (cents - prev) / prev;
  if (Math.abs(d) < 0.005) return '';
  return html`<span class="pill ${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${pct(Math.abs(d))}</span>`;
}

export async function reports(el) {
  const r = await api(`/api/reports?month=${state.month}&months=${months}`);
  cache.tx = new Map(r.topExpenses.map((t) => [t.id, t]));
  const first = r.series[0].month;
  const rangeLabel = months === 1 ? monthName(r.month) : `${monthName(first, true)} – ${monthName(r.month, true)}`;
  const nw = r.series.map((s) => ({ label: monthName(s.month, true).replace('.', ''), title: monthName(s.month), value: s.net_worth }));
  const nwChange = r.series.at(-1).net_worth - r.series[0].net_worth;
  const expDelta = r.prev.expense ? (r.totals.expense - r.prev.expense) / r.prev.expense : null;

  const top = r.categories.slice(0, 6).map((c) => ({ label: `${c.icon} ${c.name}`, value: c.cents, color: c.color }));
  const rest = r.categories.slice(6).reduce((s, c) => s + c.cents, 0);
  if (rest) top.push({ label: 'Weitere', value: rest, color: '#94a3b8' });

  render(el, html`
    <div class="tabs" role="tablist">${PERIODS.map(([n, label]) => html`<a href="#" role="tab" class="${months === n ? 'active' : ''}" data-action="report-period" data-n="${n}">${label}</a>`)}</div>
    <p class="muted small" style="margin:-4px 6px 12px">${rangeLabel}, verglichen mit den ${months} Monaten davor</p>

    <div class="kpis">
      <div class="card kpi"><div class="label">Einnahmen</div><div class="value num income">${fmtRound(r.totals.income)}</div><div class="sub">Ø ${fmtRound(r.average.income)} / Monat</div></div>
      <div class="card kpi"><div class="label">Ausgaben</div><div class="value num expense">${fmtRound(r.totals.expense)}</div>
        <div class="sub">Ø ${fmtRound(r.average.expense)} / Monat ${expDelta != null ? html`<span class="pill ${expDelta > 0 ? 'up' : 'down'}">${expDelta > 0 ? '▲' : '▼'} ${pct(Math.abs(expDelta))}</span>` : ''}</div></div>
      <div class="card kpi"><div class="label">Gespart</div><div class="value num ${r.totals.saldo >= 0 ? 'income' : 'expense'}">${fmtRoundSigned(r.totals.saldo)}</div>
        <div class="sub">${r.savingsRate != null ? `Sparquote ${pct(r.savingsRate)}` : 'keine Einnahmen'}</div></div>
      <div class="card kpi"><div class="label">Vermögen</div><div class="value num">${fmtRoundSigned(nwChange)}</div><div class="sub">Veränderung im Zeitraum</div></div>
    </div>

    <div class="grid cols2">
      <div class="card span-2"><div class="card-head"><h2>Einnahmen &amp; Ausgaben</h2></div>${barChart(r.series, state.month)}</div>

      <div class="card"><div class="card-head"><h2>Vermögensverlauf</h2><span class="muted small num">${fmtRound(r.series.at(-1).net_worth)}</span></div>${lineChart(nw, { id: 'nw', span: 0.5 })}</div>

      <div class="card"><h2>Fix vs. variabel</h2>
        ${r.totals.expense ? html`
          <div class="bar thick" style="--c:var(--accent)" aria-hidden="true"><span style="width:${r.fixed.share * 100}%"></span></div>
          <div class="kv" style="margin-top:12px"><span class="k">Fixkosten (Daueraufträge)</span><span class="v num">${fmt(r.fixed.cents)} · ${pct(r.fixed.share)}</span>
            <span class="k">Variable Ausgaben</span><span class="v num">${fmt(r.totals.expense - r.fixed.cents)} · ${pct(1 - r.fixed.share)}</span></div>
          <p class="muted small" style="margin-top:10px">Nur bei den variablen Ausgaben kannst du kurzfristig sparen.</p>` : emptyState('🧘', 'Keine Ausgaben im Zeitraum.')}
      </div>

      <div class="card"><h2>Wohin das Geld geht</h2>
        ${top.length ? html`<div class="donut-wrap">${donut(top, r.totals.expense, 'Ausgaben')}</div>
          <ul class="list" style="margin-top:6px">${r.categories.map((c) => html`<li>
            <span class="badge sm" style="--c:${c.color}">${c.icon}</span>
            <div class="grow"><div class="title">${c.name}</div><div class="bar" style="--c:${c.color};height:5px;margin-top:5px"><span style="width:${c.share * 100}%"></span></div></div>
            <div style="text-align:right"><div class="amount num">${fmtRound(c.cents)}</div><div class="small">${pct(c.share)} ${change(c.cents, c.prev_cents)}</div></div></li>`)}</ul>`
          : emptyState('🧘', 'Keine Ausgaben im Zeitraum.')}
      </div>

      <div class="card"><h2>Größte Ausgaben</h2>
        ${r.topExpenses.length ? html`<ul class="list">${r.topExpenses.map((t) => html`<li class="tap" data-action="edit-tx" data-id="${t.id}">
          <span class="badge sm" style="--c:${t.category_color || '#94a3b8'}">${t.category_icon || '❔'}</span>
          <div class="grow"><div class="title">${t.note || t.category_name || 'Ohne Kategorie'}</div><div class="meta">${fmtDate(t.date)}</div></div>
          <span class="amount num expense">−${fmt(t.amount_cents)}</span></li>`)}</ul>` : emptyState('🧾', 'Noch keine Ausgaben.')}
      </div>
    </div>`);
}
