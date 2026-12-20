// Gemeinsame Bausteine für Ansichten.
import { html, raw, fmt, fmtSigned, fmtDate, ACCOUNT_ICONS } from '../util.js';

export const emptyState = (icon, text, action = '') => html`<div class="empty"><span class="big">${icon}</span>${text}${action ? html`<div>${action}</div>` : ''}</div>`;

/** Zeile einer Buchung. */
export function txRow(t, { showDate = false } = {}) {
  const icon = t.kind === 'transfer' ? '🔁' : t.category_icon || '❔';
  const color = t.kind === 'transfer' ? '#2563eb' : t.category_color || '#94a3b8';
  const title = t.note || (t.kind === 'transfer' ? 'Umbuchung' : t.category_name || 'Ohne Kategorie');
  const meta = t.kind === 'transfer'
    ? `${t.account_name} → ${t.to_account_name}`
    : [t.note ? t.category_name : null, t.account_name].filter(Boolean).join(' · ');
  const amount = t.kind === 'income' ? fmtSigned(t.amount_cents) : t.kind === 'expense' ? fmtSigned(-t.amount_cents) : fmt(t.amount_cents);
  return html`<li class="tap" data-action="edit-tx" data-id="${t.id}">
    <span class="badge" style="--c:${color}">${icon}</span>
    <div class="grow"><div class="title">${title}${t.recurring_id ? ' 🔁' : ''}</div><div class="meta">${showDate ? fmtDate(t.date, { day: '2-digit', month: '2-digit' }) + ' · ' : ''}${meta}</div></div>
    <span class="amount num ${t.kind}">${amount}</span>
  </li>`;
}

export const accountIcon = (a) => ACCOUNT_ICONS[a.type] || '👛';
export { raw };
