// Gemeinsame Bausteine für Ansichten.
import { html, raw, fmt, fmtSigned, fmtDate, ACCOUNT_ICONS } from '../util.js';
import { icon as svgIcon } from '../icons.js';
import { morphSvg } from '../morph.js';

export const emptyState = (_icon, text, action = '') => html`<div class="empty"><span class="big">${raw(morphSvg({ shape: 'blob', size: 64, cycle: 'blob,square,triangle,circle,hex', every: 2400 }))}</span>${text}${action ? html`<div>${action}</div>` : ''}</div>`;

/** Zeile einer Buchung. */
export function txRow(t, { showDate = false } = {}) {
  const icon = t.kind === 'transfer' ? raw(svgIcon('repeat', { size: 20 })) : t.category_icon || raw(svgIcon('tag', { size: 18 }));
  const color = t.kind === 'transfer' ? '#2563eb' : t.category_color || '#94a3b8';
  const title = t.note || (t.kind === 'transfer' ? 'Umbuchung' : t.category_name || 'Ohne Kategorie');
  const meta = t.kind === 'transfer'
    ? `${t.account_name} → ${t.to_account_name}`
    : [t.note ? t.category_name : null, t.account_name].filter(Boolean).join(' · ');
  const amount = t.kind === 'income' ? fmtSigned(t.amount_cents) : t.kind === 'expense' ? fmtSigned(-t.amount_cents) : fmt(t.amount_cents);
  return html`<li class="tap" data-action="edit-tx" data-id="${t.id}">
    <span class="badge" style="--c:${color}">${icon}</span>
    <div class="grow"><div class="title">${title}${t.recurring_id ? html` <span class="rec-ic" title="Dauerauftrag">${raw(svgIcon('repeat', { size: 13 }))}</span>` : ''}</div><div class="meta">${showDate ? fmtDate(t.date, { day: '2-digit', month: '2-digit' }) + ' · ' : ''}${meta}</div></div>
    <span class="amount num ${t.kind}">${amount}</span>
  </li>`;
}

export const accountIcon = (a) => ACCOUNT_ICONS[a.type] || '👛';
export { raw };
