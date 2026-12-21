// Allgemeine Hilfsfunktionen: HTML-Vorlagen, Zahlen- und Datumsformate.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- HTML-Vorlagen (alle eingesetzten Werte werden automatisch escaped) ----------
const RAW = Symbol('raw');
export const raw = (s) => ({ [RAW]: String(s) });
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function htmlValue(v) {
  if (v == null || v === false) return '';
  if (Array.isArray(v)) return v.map(htmlValue).join('');
  if (typeof v === 'object' && RAW in v) return v[RAW];
  return esc(v);
}
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => { out += htmlValue(v) + strings[i + 1]; });
  return raw(out);
}
export const render = (el, tpl) => { el.innerHTML = htmlValue(tpl); };

// ---------- Geld ----------
let money, moneyRound, currencyCode = 'EUR';
export function setCurrency(code) {
  currencyCode = code;
  money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: code });
  moneyRound = new Intl.NumberFormat('de-DE', { style: 'currency', currency: code, maximumFractionDigits: 0 });
}
setCurrency('EUR');
export const currency = () => currencyCode;
export const currencySymbol = () => money.formatToParts(0).find((p) => p.type === 'currency')?.value ?? currencyCode;
// Anonym-Modus: alle Beträge und Prozentwerte werden zu Sternen
let privacy = false;
export const isPrivacy = () => privacy;
export function setPrivacy(on) { privacy = !!on; document.documentElement.toggleAttribute('data-privacy', privacy); }
const STARS = '∗∗∗∗';
const masked = (cents) => `${cents < 0 ? '−' : ''}${STARS}\u00a0${currencySymbol()}`;
export const fmt = (cents) => (privacy ? masked(cents ?? 0) : money.format((cents ?? 0) / 100));
export const fmtRound = (cents) => (privacy ? masked(cents ?? 0) : moneyRound.format((cents ?? 0) / 100));
export const fmtSigned = (cents) => (cents > 0 ? '+' : '') + fmt(cents);
export const fmtRoundSigned = (cents) => (cents > 0 ? '+' : '') + fmtRound(cents);
const compact = new Intl.NumberFormat('de-DE', { notation: 'compact', maximumFractionDigits: 1 });
export const compactNum = (v) => (privacy ? '∗∗' : compact.format(v));
const pctFmt = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 0 });
export const pct = (r) => (privacy ? '∗∗\u00a0%' : pctFmt.format(r));

/** Liest Beträge wie "12,5", "1.234,56" oder "12.50" und liefert Cent (oder null/NaN). */
export function parseAmount(input) {
  let s = String(input ?? '').replace(/[\s€$£]|CHF/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^-?\d+(\.\d{0,2})?$/.test(s)) return NaN;
  return Math.round(parseFloat(s) * 100);
}
export const amountInput = (cents) => (cents == null ? '' : (cents / 100).toFixed(2).replace('.', ','));

// ---------- Datum ----------
export const pad = (n) => String(n).padStart(2, '0');
export const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const toIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addDaysStr = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return toIso(d); };
export const fmtDate = (s, opts = { day: '2-digit', month: '2-digit', year: 'numeric' }) => (s ? parseDate(s).toLocaleDateString('de-DE', opts) : '');
export function fmtDay(s) {
  const t = localToday();
  if (s === t) return 'Heute';
  if (s === addDaysStr(t, -1)) return 'Gestern';
  if (s === addDaysStr(t, 1)) return 'Morgen';
  return parseDate(s).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
}
export const monthName = (m, short = false) => parseDate(`${m}-01`).toLocaleDateString('de-DE', short ? { month: 'short' } : { month: 'long', year: 'numeric' });
export const shiftMonth = (m, n) => { const d = parseDate(`${m}-01`); d.setMonth(d.getMonth() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
export const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);

// ---------- Konstanten ----------
export const INTERVALS = { weekly: 'wöchentlich', monthly: 'monatlich', quarterly: 'vierteljährlich', halfyearly: 'halbjährlich', yearly: 'jährlich' };
export const KIND_LABEL = { expense: 'Ausgabe', income: 'Einnahme', transfer: 'Umbuchung' };
export const ACCOUNT_TYPES = { giro: 'Girokonto', savings: 'Sparkonto', cash: 'Bargeld', credit: 'Kreditkarte', depot: 'Depot', other: 'Sonstiges' };
export const ACCOUNT_ICONS = { giro: '🏦', savings: '🐷', cash: '💶', credit: '💳', depot: '📈', other: '👛' };
export const monthlyEquivalent = (c, i) => ({ weekly: Math.round((c * 52) / 12), monthly: c, quarterly: Math.round(c / 3), halfyearly: Math.round(c / 6), yearly: Math.round(c / 12) }[i] ?? c);
export const ACCENTS = { teal: '#0f766e', blue: '#2563eb', violet: '#7c3aed', rose: '#e11d48', orange: '#ea580c', green: '#16a34a', slate: '#475569' };

export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const haptic = (ms = 10) => { try { navigator.vibrate?.(ms); } catch { /* nicht unterstützt */ } };
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
