import { api } from '../api.js';
import { state } from '../state.js';
import { html, raw, render, fmt, fmtRound, fmtRoundSigned, pct, monthName, fmtDay } from '../util.js';
import { icon } from '../icons.js';
import { barChart, donut } from '../charts.js';
import { emptyState, txRow, accountIcon } from './common.js';
import { cache } from '../cache.js';
import { morphSvg } from '../morph.js';

function greeting() {
  const h = new Date().getHours();
  const hello = h < 5 ? 'Gute Nacht' : h < 11 ? 'Guten Morgen' : h < 18 ? 'Hallo' : 'Guten Abend';
  return state.settings.display_name ? `${hello}, ${state.settings.display_name}` : hello;
}

export async function overview(el) {
  const [d, suggestions] = await Promise.all([api(`/api/dashboard?month=${state.month}`), api('/api/suggestions').catch(() => [])]);
  state.suggestions = suggestions;
  cache.tx = new Map(d.recent.map((t) => [t.id, t]));
  cache.goals = new Map(d.goals.map((g) => [g.id, g]));
  const isCurrent = state.month === d.today.slice(0, 7);
  const savingsRate = d.income > 0 ? d.saldo / d.income : null;
  const flowTotal = d.income + d.expense;

  const topCats = d.expenseCategories.slice(0, 6).map((c) => ({ label: `${c.icon} ${c.name}`, value: c.spent_cents, color: c.color }));
  const rest = d.expenseCategories.slice(6).reduce((s, c) => s + c.spent_cents, 0);
  if (rest) topCats.push({ label: 'Weitere', value: rest, color: '#94a3b8' });

  const quick = suggestions.filter((s) => s.kind === 'expense' || s.kind === 'income').slice(0, 7);
  const dueSoon = d.upcoming;
  const bs = d.budgetSummary;

  render(el, html`
    <div class="stack dash">
      <section class="hero">
        <div class="greeting">${greeting()}</div>
        ${raw(morphSvg({ shape: 'circle', size: 54, cls: 'tappable', channel: 'hero', cycle: 'circle,hex,star,diamond,blob', every: 4200 }))}
        <div class="label" style="margin-top:10px">Vermögen heute</div>
        <div class="big num">${fmt(d.totalBalance)}</div>
        <div class="hero-row">
          ${d.forecast != null ? html`<span class="pill-light">Ende ${monthName(d.month, true)}: <b class="num">${fmtRound(d.forecast)}</b></span>` : ''}
          <span class="pill-light">${d.accounts.filter((a) => !a.archived).length} Konten</span>
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>${monthName(state.month)}</h2>${savingsRate != null ? html`<span class="pill ${savingsRate >= 0 ? 'down' : 'up'}">Sparquote ${pct(savingsRate)}</span>` : ''}</div>
        <div class="stat3">
          <div><div class="label">Einnahmen</div><div class="value num income">${fmtRound(d.income)}</div></div>
          <div><div class="label">Ausgaben</div><div class="value num expense">${fmtRound(d.expense)}</div></div>
          <div><div class="label">Saldo</div><div class="value num ${d.saldo >= 0 ? 'income' : 'expense'}">${fmtRoundSigned(d.saldo)}</div></div>
        </div>
        ${flowTotal ? html`<div class="flowbar" aria-hidden="true"><i style="width:${(d.income / flowTotal) * 100}%;background:var(--income)"></i><i style="width:${(d.expense / flowTotal) * 100}%;background:var(--expense)"></i></div>` : ''}
        ${isCurrent && bs && bs.perDay != null ? html`<div class="tip">${raw(icon('target', { size: 20 }))}<span>Im Budget bleiben: <b>${fmt(bs.perDay)}</b> pro Tag für die restlichen ${bs.daysLeft} Tage</span></div>`
          : isCurrent && bs && bs.remaining < 0 ? html`<div class="tip" style="background:color-mix(in srgb,var(--expense) 12%,var(--surface))">${raw(icon('info'))}<span>Budgets überschritten um <b>${fmt(-bs.remaining)}</b></span></div>` : ''}
      </section>

      <section>
        <div class="hscroll" aria-label="Schnellbuchung">
          <button class="qchip add" data-action="new-tx">${raw(icon('plus', { size: 18 }))} Buchung</button>
          ${quick.map((s, i) => html`<button class="qchip" data-action="quick" data-i="${i}">${s.category_icon || '•'} ${s.note || s.category_name}${s.last_amount ? html` <small class="num">${fmtRound(s.last_amount)}</small>` : ''}</button>`)}
        </div>
      </section>

      <section>
        <div class="hscroll" aria-label="Konten">
          ${d.accounts.filter((a) => !a.archived).map((a) => html`<button class="acc-card" data-action="filter-account" data-id="${a.id}" style="border-top:3px solid ${a.color}">
            <div class="t">${accountIcon(a)}</div><div class="name">${a.name}</div><div class="bal num ${a.balance_cents < 0 ? 'expense' : ''}">${fmt(a.balance_cents)}</div></button>`)}
        </div>
      </section>

      <section class="grid cols3">
        <div class="card"><div class="card-head"><h2>Anstehend</h2><a href="#/planung" class="link-btn">Alle</a></div>
          ${dueSoon.length ? html`<ul class="list">${dueSoon.slice(0, 5).map((u) => html`<li class="tap" data-action="edit-rec" data-id="${u.recurring_id}">
              <span class="badge" style="--c:${u.kind === 'transfer' ? '#2563eb' : u.category_color || '#94a3b8'}">${u.kind === 'transfer' ? raw(icon('repeat', { size: 20 })) : u.category_icon || raw(icon('tag', { size: 18 }))}</span>
              <div class="grow"><div class="title">${u.name}</div><div class="meta">${fmtDay(u.date)}</div></div>
              <span class="amount num ${u.kind}">${u.kind === 'income' ? '+' : u.kind === 'expense' ? '−' : ''}${fmt(u.amount_cents)}</span></li>`)}</ul>`
            : emptyState('📭', 'Keine Daueraufträge in den nächsten 30 Tagen.', html`<button class="btn small" data-action="new-rec">Dauerauftrag anlegen</button>`)}
        </div>

        <div class="card"><div class="card-head"><h2>Budgets</h2><a href="#/planung/budgets" class="link-btn">Bearbeiten</a></div>
          ${d.budgets.length ? d.budgets.slice(0, 5).map((b) => html`<div class="budget-row">
              <div class="top"><span>${b.icon} ${b.name}</span><span class="num ${b.ratio > 1 ? 'expense' : 'muted'}" style="font-size:14px">${fmtRound(b.spent_cents)} / ${fmtRound(b.budget_cents)}</span></div>
              <div class="bar ${b.ratio > 1 ? 'over' : b.ratio > 0.85 ? 'warn' : ''}" style="--c:${b.color}"><span style="width:${Math.min(100, b.ratio * 100)}%"></span></div></div>`)
            : emptyState('🎚️', 'Setze Monatsbudgets und behalte deine Ausgaben im Griff.', html`<a class="btn small" href="#/planung/budgets">Budget festlegen</a>`)}
        </div>

        <div class="card"><div class="card-head"><h2>Letzte Buchungen</h2><a href="#/buchungen" class="link-btn">Alle</a></div>
          ${d.recent.length ? html`<ul class="list">${d.recent.slice(0, 6).map((t) => txRow(t, { showDate: true }))}</ul>`
            : emptyState('🧾', 'Noch keine Buchungen.', html`<button class="btn primary small" data-action="new-tx">Erste Buchung erfassen</button>`)}
        </div>

        <div class="card"><h2>Ausgaben nach Kategorie</h2>
          ${topCats.length ? html`<div class="donut-wrap">${donut(topCats, d.expense, 'Ausgaben')}
            <ul class="list">${topCats.map((c) => html`<li><i class="dot" style="--c:${c.color}"></i><span class="grow">${c.label}</span>
              <span class="num">${fmtRound(c.value)}</span><span class="muted small num" style="width:38px;text-align:right">${pct(c.value / (d.expense || 1))}</span></li>`)}</ul></div>`
            : emptyState('🧘', 'Keine Ausgaben in diesem Monat.')}
        </div>

        <div class="card span-2"><div class="card-head"><h2>Verlauf</h2><a href="#/auswertung" class="link-btn">Auswertung</a></div>${barChart(d.series, state.month, { span: window.innerWidth >= 1180 ? 2 / 3 : 1 })}</div>

        <div class="card"><div class="card-head"><h2>Sparziele</h2><a href="#/planung/ziele" class="link-btn">Alle</a></div>
          ${d.goals.length ? d.goals.slice(0, 4).map((g) => html`<button class="budget-row" data-action="deposit" data-id="${g.id}">
              <div class="top"><span>${g.icon} ${g.name}</span><span class="num muted" style="font-size:14px">${pct(g.progress)}</span></div>
              <div class="bar" style="--c:${g.color}"><span style="width:${g.progress * 100}%"></span></div></button>`)
            : emptyState('🎯', 'Noch keine Sparziele.', html`<button class="btn small" data-action="new-goal">Sparziel anlegen</button>`)}
        </div>

        <div class="card"><h2>Fixkosten</h2>
          <div class="kv"><span class="k">Feste Einnahmen / Monat</span><span class="v num income">${fmt(d.fixed.income)}</span>
            <span class="k">Fixkosten / Monat</span><span class="v num expense">${fmt(d.fixed.expense)}</span>
            <span class="k">Bleibt übrig</span><span class="v num ${d.fixed.free >= 0 ? 'income' : 'expense'}">${fmt(d.fixed.free)}</span></div>
        </div>
      </section>
    </div>`);
}
