import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'giro',
  initial_cents INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#2563eb',
  archived INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('income','expense')),
  color TEXT NOT NULL DEFAULT '#64748b',
  icon TEXT NOT NULL DEFAULT '•',
  budget_cents INTEGER,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS recurring (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('income','expense','transfer')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  interval TEXT NOT NULL CHECK (interval IN ('weekly','monthly','quarterly','halfyearly','yearly')),
  start_date TEXT NOT NULL,
  end_date TEXT,
  next_date TEXT NOT NULL,
  occurrences INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('income','expense','transfer')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  note TEXT NOT NULL DEFAULT '',
  recurring_id INTEGER REFERENCES recurring(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date);
CREATE INDEX IF NOT EXISTS idx_tx_account ON transactions(account_id);
CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category_id);

CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  target_cents INTEGER NOT NULL CHECK (target_cents > 0),
  saved_cents INTEGER NOT NULL DEFAULT 0,
  deadline TEXT,
  color TEXT NOT NULL DEFAULT '#16a34a',
  icon TEXT NOT NULL DEFAULT '🎯'
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_ok TEXT
);

CREATE TABLE IF NOT EXISTS notification_log (
  key TEXT PRIMARY KEY,
  sent_at INTEGER NOT NULL
);
`;

const DEFAULT_CATEGORIES = [
  ['Gehalt', 'income', '#16a34a', '💼'],
  ['Nebeneinkünfte', 'income', '#22c55e', '💡'],
  ['Kindergeld & Zuschüsse', 'income', '#4ade80', '👶'],
  ['Sonstige Einnahmen', 'income', '#86efac', '➕'],
  ['Miete & Nebenkosten', 'expense', '#ef4444', '🏠'],
  ['Strom & Energie', 'expense', '#f97316', '⚡'],
  ['Lebensmittel', 'expense', '#eab308', '🛒'],
  ['Mobilität', 'expense', '#0ea5e9', '🚗'],
  ['Versicherungen', 'expense', '#6366f1', '🛡️'],
  ['Abos & Verträge', 'expense', '#8b5cf6', '📺'],
  ['Freizeit', 'expense', '#ec4899', '🎉'],
  ['Restaurant & Café', 'expense', '#f43f5e', '🍽️'],
  ['Gesundheit', 'expense', '#14b8a6', '💊'],
  ['Kleidung', 'expense', '#a855f7', '👕'],
  ['Haushalt', 'expense', '#84cc16', '🧹'],
  ['Geschenke', 'expense', '#f59e0b', '🎁'],
  ['Sonstiges', 'expense', '#64748b', '📦'],
];

export function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  seed(db);
  return db;
}

export function getMeta(db, key) {
  return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
}
export function setMeta(db, key, value) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

const RESET_TABLES = ['transactions', 'recurring', 'goals', 'categories', 'accounts', 'settings', 'notification_log'];

/** Setzt alle Nutzdaten zurück (Passwort, Push-Schlüssel und Geräte bleiben) und legt Standardkonten/-kategorien neu an. */
export function resetData(db) {
  transaction(db, () => {
    for (const t of RESET_TABLES) db.prepare(`DELETE FROM ${t}`).run();
    db.prepare("DELETE FROM meta WHERE key = 'seeded'").run();
  });
  seed(db);
}

function seed(db) {
  const seeded = db.prepare("SELECT value FROM meta WHERE key = 'seeded'").get();
  if (seeded) return;
  const insCat = db.prepare('INSERT INTO categories (name, kind, color, icon) VALUES (?, ?, ?, ?)');
  const insAcc = db.prepare('INSERT INTO accounts (name, type, color, sort) VALUES (?, ?, ?, ?)');
  db.exec('BEGIN');
  try {
    if (!db.prepare('SELECT 1 FROM categories LIMIT 1').get()) {
      for (const c of DEFAULT_CATEGORIES) insCat.run(...c);
    }
    if (!db.prepare('SELECT 1 FROM accounts LIMIT 1').get()) {
      insAcc.run('Girokonto', 'giro', '#2563eb', 0);
      insAcc.run('Bargeld', 'cash', '#16a34a', 1);
    }
    db.prepare("INSERT INTO meta (key, value) VALUES ('seeded', '1')").run();
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
