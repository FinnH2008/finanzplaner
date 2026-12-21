// Einstellungen (serverseitig, gelten für alle Geräte) und Passwort-Hilfen.
import crypto from 'node:crypto';
import { transaction, getMeta } from './db.js';
import { HttpError } from './errors.js';

const bad = (m) => new HttpError(400, m);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const CURRENCIES = ['EUR', 'CHF', 'USD', 'GBP', 'PLN', 'CZK', 'SEK', 'NOK', 'DKK'];

const bool = (label) => (v) => { if (typeof v !== 'boolean') throw bad(`${label} ist ungültig`); return v; };
const time = (label) => (v) => { if (typeof v !== 'string' || !TIME.test(v)) throw bad(`${label} ist keine gültige Uhrzeit`); return v; };
const oneOf = (label, list) => (v) => { if (!list.includes(v)) throw bad(`${label} ist ungültig`); return v; };

export const SPEC = {
  display_name: { def: '', parse: (v) => { if (typeof v !== 'string' || v.trim().length > 40) throw bad('Name ist zu lang'); return v.trim(); } },
  currency: { def: 'EUR', parse: oneOf('Währung', CURRENCIES) },
  onboarded: { def: false, parse: bool('Einführung') },
  notify_upcoming: { def: true, parse: bool('Fälligkeits-Hinweis') },
  notify_upcoming_days: { def: 1, parse: oneOf('Vorlauf', [1, 2, 3, 7]) },
  notify_budget: { def: true, parse: bool('Budget-Hinweis') },
  notify_reminder: { def: false, parse: bool('Erinnerung') },
  notify_reminder_time: { def: '20:00', parse: time('Erinnerungszeit') },
  notify_weekly: { def: false, parse: bool('Wochenzusammenfassung') },
  notify_lowbalance_cents: { def: null, parse: (v) => {
    if (v == null) return null;
    if (!Number.isInteger(v) || v < 0 || v > 1e12) throw bad('Schwellwert ist ungültig');
    return v;
  } },
  notify_hide_amounts: { def: false, parse: bool('Beträge verbergen') },
  notify_time: { def: '08:00', parse: time('Uhrzeit') },
};

export function getSettings(db) {
  const out = Object.fromEntries(Object.entries(SPEC).map(([k, s]) => [k, s.def]));
  for (const { key, value } of db.prepare('SELECT key, value FROM settings').all()) {
    if (!SPEC[key]) continue;
    try { out[key] = SPEC[key].parse(JSON.parse(value)); } catch { /* ungültigen gespeicherten Wert ignorieren */ }
  }
  return out;
}

export function updateSettings(db, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw bad('Ungültige Einstellungen');
  const clean = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!SPEC[k]) throw bad(`Unbekannte Einstellung: ${k}`);
    clean[k] = SPEC[k].parse(v);
  }
  const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  transaction(db, () => { for (const [k, v] of Object.entries(clean)) up.run(k, JSON.stringify(v)); });
  return getSettings(db);
}

/** Für Wiederherstellung aus Sicherungen: ungültige Werte werden übersprungen statt abzubrechen. */
export function applySettingsLenient(db, obj) {
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    try { updateSettings(db, { [k]: v }); } catch { /* überspringen */ }
  }
}

// ---------- Passwort ----------
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPasswordHash(pw, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const given = crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 32);
  const want = Buffer.from(hash, 'hex');
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}
export const storedPasswordHash = (db) => getMeta(db, 'password_hash');
