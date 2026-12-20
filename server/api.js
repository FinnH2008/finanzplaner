// REST-API. Beträge werden immer als ganze Cent (Integer) übertragen.
import { transaction, resetData } from './db.js';
import { isDate, isMonth, today, occurrence, addDays } from './dates.js';
import { runRecurring, dashboard, TX_SELECT, withGoalPlan, firstIndexOnOrAfter, upcoming } from './service.js';
import { HttpError } from './errors.js';
import { getSettings, updateSettings, applySettingsLenient } from './settings.js';
import { isAllowedEndpoint } from './push.js';
import { reports, suggestions } from './reports.js';

export { HttpError };
const bad = (msg) => new HttpError(400, msg);
const notFound = () => new HttpError(404, 'Nicht gefunden');

// ---------- Validierung ----------
const KINDS = ['income', 'expense', 'transfer'];
const INTERVALS = ['weekly', 'monthly', 'quarterly', 'halfyearly', 'yearly'];
const ACCOUNT_TYPES = ['giro', 'savings', 'cash', 'credit', 'depot', 'other'];

function str(v, field, { max = 200, required = true } = {}) {
  if (v == null || v === '') { if (required) throw bad(`${field} fehlt`); return ''; }
  if (typeof v !== 'string') throw bad(`${field} ist ungültig`);
  const s = v.trim();
  if (required && !s) throw bad(`${field} fehlt`);
  if (s.length > max) throw bad(`${field} ist zu lang`);
  return s;
}
function cents(v, field, { positive = true, nullable = false } = {}) {
  if (nullable && (v == null || v === '')) return null;
  if (!Number.isInteger(v) || Math.abs(v) > 1e13) throw bad(`${field} ist ungültig`);
  if (positive && v <= 0) throw bad(`${field} muss größer als 0 sein`);
  return v;
}
function date(v, field, { nullable = false } = {}) {
  if (nullable && (v == null || v === '')) return null;
  if (!isDate(v)) throw bad(`${field} ist kein gültiges Datum`);
  return v;
}
function oneOf(v, list, field) {
  if (!list.includes(v)) throw bad(`${field} ist ungültig`);
  return v;
}
function color(v) {
  if (v == null || v === '') return '#64748b';
  if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) throw bad('Farbe ist ungültig');
  return v;
}
function id(v, field, { nullable = false } = {}) {
  if (nullable && (v == null || v === '')) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw bad(`${field} ist ungültig`);
  return n;
}

function exists(db, table, rowId, field) {
  if (rowId == null) return;
  if (!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(rowId)) throw bad(`${field} existiert nicht`);
}

/** Prüft die gemeinsamen Felder von Buchungen und Daueraufträgen. */
function bookingFields(db, b) {
  const kind = oneOf(b.kind, KINDS, 'Art');
  const account_id = id(b.account_id, 'Konto');
  exists(db, 'accounts', account_id, 'Konto');
  let to_account_id = null;
  let category_id = null;
  if (kind === 'transfer') {
    to_account_id = id(b.to_account_id, 'Zielkonto');
    exists(db, 'accounts', to_account_id, 'Zielkonto');
    if (to_account_id === account_id) throw bad('Quell- und Zielkonto müssen verschieden sein');
  } else {
    category_id = id(b.category_id, 'Kategorie', { nullable: true });
    if (category_id != null) {
      const c = db.prepare('SELECT kind FROM categories WHERE id = ?').get(category_id);
      if (!c) throw bad('Kategorie existiert nicht');
      if (c.kind !== kind) throw bad('Kategorie passt nicht zur Art der Buchung');
    }
  }
  return { kind, account_id, to_account_id, category_id, amount_cents: cents(b.amount_cents, 'Betrag'), note: str(b.note, 'Notiz', { max: 500, required: false }) };
}

// ---------- Handler ----------
const routes = [];
const route = (method, pattern, handler, { created = method === 'POST' } = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler, created });
};

export function matchRoute(method, pathname) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(pathname);
    if (m) return { handler: r.handler, created: r.created, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

// Übersicht
route('GET', '/api/dashboard', ({ db, query }) => {
  const month = query.get('month') || today().slice(0, 7);
  if (!isMonth(month)) throw bad('Monat ist ungültig');
  runRecurring(db);
  return dashboard(db, month);
});

// Konten
route('GET', '/api/accounts', ({ db }) => {
  runRecurring(db);
  return db.prepare(`SELECT a.*,
      a.initial_cents
      + COALESCE((SELECT SUM(amount_cents) FROM transactions WHERE account_id = a.id AND kind = 'income' AND date <= :d), 0)
      - COALESCE((SELECT SUM(amount_cents) FROM transactions WHERE account_id = a.id AND kind IN ('expense','transfer') AND date <= :d), 0)
      + COALESCE((SELECT SUM(amount_cents) FROM transactions WHERE to_account_id = a.id AND kind = 'transfer' AND date <= :d), 0)
      AS balance_cents
    FROM accounts a ORDER BY a.archived, a.sort, a.name`).all({ d: today() });
});
function accountFields(b) {
  return {
    name: str(b.name, 'Name', { max: 80 }),
    type: oneOf(b.type ?? 'giro', ACCOUNT_TYPES, 'Kontotyp'),
    initial_cents: cents(b.initial_cents ?? 0, 'Anfangsbestand', { positive: false }),
    color: color(b.color),
    archived: b.archived ? 1 : 0,
  };
}
route('POST', '/api/accounts', ({ db, body }) => {
  const f = accountFields(body);
  const sort = db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM accounts').get().s;
  const r = db.prepare('INSERT INTO accounts (name, type, initial_cents, color, archived, sort) VALUES (?, ?, ?, ?, ?, ?)')
    .run(f.name, f.type, f.initial_cents, f.color, f.archived, sort);
  return db.prepare('SELECT * FROM accounts WHERE id = ?').get(r.lastInsertRowid);
});
route('PUT', '/api/accounts/:id', ({ db, body, params }) => {
  const f = accountFields(body);
  const r = db.prepare('UPDATE accounts SET name = ?, type = ?, initial_cents = ?, color = ?, archived = ? WHERE id = ?')
    .run(f.name, f.type, f.initial_cents, f.color, f.archived, id(params.id, 'ID'));
  if (!r.changes) throw notFound();
  return db.prepare('SELECT * FROM accounts WHERE id = ?').get(params.id);
});
route('DELETE', '/api/accounts/:id', ({ db, params }) => {
  const accId = id(params.id, 'ID');
  if (db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n <= 1) throw bad('Das letzte Konto kann nicht gelöscht werden');
  const r = db.prepare('DELETE FROM accounts WHERE id = ?').run(accId);
  if (!r.changes) throw notFound();
  return { ok: true };
});

// Kategorien
route('GET', '/api/categories', ({ db }) => db.prepare('SELECT * FROM categories ORDER BY kind DESC, archived, name').all());
function categoryFields(b) {
  return {
    name: str(b.name, 'Name', { max: 80 }),
    kind: oneOf(b.kind, ['income', 'expense'], 'Art'),
    color: color(b.color),
    icon: str(b.icon, 'Symbol', { max: 16, required: false }) || '•',
    budget_cents: cents(b.budget_cents, 'Budget', { nullable: true }),
    archived: b.archived ? 1 : 0,
  };
}
route('POST', '/api/categories', ({ db, body }) => {
  const f = categoryFields(body);
  const r = db.prepare('INSERT INTO categories (name, kind, color, icon, budget_cents, archived) VALUES (?, ?, ?, ?, ?, ?)')
    .run(f.name, f.kind, f.color, f.icon, f.budget_cents, f.archived);
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(r.lastInsertRowid);
});
route('PUT', '/api/categories/:id', ({ db, body, params }) => {
  const f = categoryFields(body);
  const catId = id(params.id, 'ID');
  const old = db.prepare('SELECT kind FROM categories WHERE id = ?').get(catId);
  if (!old) throw notFound();
  if (old.kind !== f.kind && db.prepare('SELECT 1 FROM transactions WHERE category_id = ? UNION SELECT 1 FROM recurring WHERE category_id = ?').get(catId, catId)) {
    throw bad('Die Art einer bereits verwendeten Kategorie kann nicht geändert werden');
  }
  db.prepare('UPDATE categories SET name = ?, kind = ?, color = ?, icon = ?, budget_cents = ?, archived = ? WHERE id = ?')
    .run(f.name, f.kind, f.color, f.icon, f.budget_cents, f.archived, catId);
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(catId);
});
route('DELETE', '/api/categories/:id', ({ db, params }) => {
  const r = db.prepare('DELETE FROM categories WHERE id = ?').run(id(params.id, 'ID'));
  if (!r.changes) throw notFound();
  return { ok: true };
});

// Buchungen
route('GET', '/api/transactions', ({ db, query }) => {
  runRecurring(db);
  const where = [];
  const args = {};
  const month = query.get('month');
  if (month) { if (!isMonth(month)) throw bad('Monat ist ungültig'); where.push("substr(t.date,1,7) = :month"); args.month = month; }
  const from = query.get('from'); if (from) { where.push('t.date >= :from'); args.from = date(from, 'Von'); }
  const to = query.get('to'); if (to) { where.push('t.date <= :to'); args.to = date(to, 'Bis'); }
  const acc = query.get('account');
  if (acc) { where.push('(t.account_id = :acc OR t.to_account_id = :acc)'); args.acc = id(acc, 'Konto'); }
  const cat = query.get('category');
  if (cat === 'none') where.push("t.category_id IS NULL AND t.kind != 'transfer'");
  else if (cat) { where.push('t.category_id = :cat'); args.cat = id(cat, 'Kategorie'); }
  const kind = query.get('kind'); if (kind) { where.push('t.kind = :kind'); args.kind = oneOf(kind, KINDS, 'Art'); }
  const q = query.get('q');
  if (q) { where.push("(t.note LIKE :q ESCAPE '\\' OR c.name LIKE :q ESCAPE '\\')"); args.q = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`; }
  const limit = Math.min(Number(query.get('limit')) || 1000, 5000);
  const sql = `${TX_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.date DESC, t.id DESC LIMIT ${limit}`;
  return db.prepare(sql).all(args);
});
route('POST', '/api/transactions', ({ db, body }) => {
  const f = bookingFields(db, body);
  const d = date(body.date, 'Datum');
  const r = db.prepare(`INSERT INTO transactions (date, kind, amount_cents, category_id, account_id, to_account_id, note)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(d, f.kind, f.amount_cents, f.category_id, f.account_id, f.to_account_id, f.note);
  return db.prepare(`${TX_SELECT} WHERE t.id = ?`).get(r.lastInsertRowid);
});
route('PUT', '/api/transactions/:id', ({ db, body, params }) => {
  const f = bookingFields(db, body);
  const d = date(body.date, 'Datum');
  const r = db.prepare(`UPDATE transactions SET date = ?, kind = ?, amount_cents = ?, category_id = ?, account_id = ?, to_account_id = ?, note = ?
    WHERE id = ?`).run(d, f.kind, f.amount_cents, f.category_id, f.account_id, f.to_account_id, f.note, id(params.id, 'ID'));
  if (!r.changes) throw notFound();
  return db.prepare(`${TX_SELECT} WHERE t.id = ?`).get(params.id);
});
route('DELETE', '/api/transactions/:id', ({ db, params }) => {
  const r = db.prepare('DELETE FROM transactions WHERE id = ?').run(id(params.id, 'ID'));
  if (!r.changes) throw notFound();
  return { ok: true };
});

// Daueraufträge
const REC_SELECT = `SELECT r.*, c.name AS category_name, c.icon AS category_icon, c.color AS category_color,
  a.name AS account_name, ta.name AS to_account_name
  FROM recurring r LEFT JOIN categories c ON c.id = r.category_id
  LEFT JOIN accounts a ON a.id = r.account_id LEFT JOIN accounts ta ON ta.id = r.to_account_id`;
route('GET', '/api/recurring', ({ db }) => { runRecurring(db); return db.prepare(`${REC_SELECT} ORDER BY r.active DESC, r.next_date, r.name`).all(); });
route('GET', '/api/upcoming', ({ db, query }) => {
  const from = date(query.get('from') || today(), 'Von');
  const to = date(query.get('to') || from, 'Bis');
  if (to < from) throw bad('Zeitraum ist ungültig');
  return upcoming(db, from, to);
});
function recurringFields(db, b) {
  const f = bookingFields(db, b);
  return {
    ...f,
    name: str(b.name, 'Bezeichnung', { max: 120 }),
    interval: oneOf(b.interval, INTERVALS, 'Intervall'),
    start_date: date(b.start_date, 'Startdatum'),
    end_date: date(b.end_date, 'Enddatum', { nullable: true }),
    active: b.active === false || b.active === 0 ? 0 : 1,
  };
}
function lastGenerated(db, recId) {
  return db.prepare('SELECT MAX(date) AS d FROM transactions WHERE recurring_id = ?').get(recId)?.d ?? null;
}
route('POST', '/api/recurring', ({ db, body }) => {
  const f = recurringFields(db, body);
  if (f.end_date && f.end_date < f.start_date) throw bad('Enddatum liegt vor dem Startdatum');
  // Ohne "Nachbuchen" beginnt die Serie mit dem ersten Termin ab heute.
  const n = body.backfill ? 0 : firstIndexOnOrAfter(f.start_date, f.interval, today());
  const next = occurrence(f.start_date, f.interval, n);
  const r = db.prepare(`INSERT INTO recurring (name, kind, amount_cents, category_id, account_id, to_account_id, interval, start_date, end_date, next_date, occurrences, active, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(f.name, f.kind, f.amount_cents, f.category_id, f.account_id, f.to_account_id,
    f.interval, f.start_date, f.end_date, next, n, f.active, f.note);
  runRecurring(db);
  return db.prepare(`${REC_SELECT} WHERE r.id = ?`).get(r.lastInsertRowid);
});
route('PUT', '/api/recurring/:id', ({ db, body, params }) => {
  const recId = id(params.id, 'ID');
  const old = db.prepare('SELECT * FROM recurring WHERE id = ?').get(recId);
  if (!old) throw notFound();
  const f = recurringFields(db, body);
  if (f.end_date && f.end_date < f.start_date) throw bad('Enddatum liegt vor dem Startdatum');
  let { occurrences: n, next_date: next } = old;
  if (old.start_date !== f.start_date || old.interval !== f.interval || (f.active && !old.active)) {
    // Zeitplan geändert oder reaktiviert: nächster Termin ab heute, ohne bereits erzeugte Termine zu wiederholen
    const last = lastGenerated(db, recId);
    let min = today();
    if (last && last >= min) min = addDays(last, 1);
    n = firstIndexOnOrAfter(f.start_date, f.interval, min);
    next = occurrence(f.start_date, f.interval, n);
  }
  const active = f.active && !(f.end_date && next > f.end_date) ? 1 : 0;
  db.prepare(`UPDATE recurring SET name = ?, kind = ?, amount_cents = ?, category_id = ?, account_id = ?, to_account_id = ?, interval = ?,
    start_date = ?, end_date = ?, next_date = ?, occurrences = ?, active = ?, note = ? WHERE id = ?`)
    .run(f.name, f.kind, f.amount_cents, f.category_id, f.account_id, f.to_account_id, f.interval, f.start_date, f.end_date,
      next, n, active, f.note, recId);
  runRecurring(db);
  return db.prepare(`${REC_SELECT} WHERE r.id = ?`).get(recId);
});
route('DELETE', '/api/recurring/:id', ({ db, params, query }) => {
  const recId = id(params.id, 'ID');
  transaction(db, () => {
    if (query.get('withTransactions') === '1') db.prepare('DELETE FROM transactions WHERE recurring_id = ?').run(recId);
    const r = db.prepare('DELETE FROM recurring WHERE id = ?').run(recId);
    if (!r.changes) throw notFound();
  });
  return { ok: true };
});

// Sparziele
route('GET', '/api/goals', ({ db }) => db.prepare('SELECT * FROM goals ORDER BY deadline IS NULL, deadline, name').all().map((g) => withGoalPlan(g)));
function goalFields(b) {
  return {
    name: str(b.name, 'Name', { max: 120 }),
    target_cents: cents(b.target_cents, 'Zielbetrag'),
    saved_cents: cents(b.saved_cents ?? 0, 'Gespart', { positive: false }),
    deadline: date(b.deadline, 'Zieldatum', { nullable: true }),
    color: color(b.color),
    icon: str(b.icon, 'Symbol', { max: 16, required: false }) || '🎯',
  };
}
route('POST', '/api/goals', ({ db, body }) => {
  const f = goalFields(body);
  const r = db.prepare('INSERT INTO goals (name, target_cents, saved_cents, deadline, color, icon) VALUES (?, ?, ?, ?, ?, ?)')
    .run(f.name, f.target_cents, f.saved_cents, f.deadline, f.color, f.icon);
  return withGoalPlan(db.prepare('SELECT * FROM goals WHERE id = ?').get(r.lastInsertRowid));
});
route('PUT', '/api/goals/:id', ({ db, body, params }) => {
  const f = goalFields(body);
  const r = db.prepare('UPDATE goals SET name = ?, target_cents = ?, saved_cents = ?, deadline = ?, color = ?, icon = ? WHERE id = ?')
    .run(f.name, f.target_cents, f.saved_cents, f.deadline, f.color, f.icon, id(params.id, 'ID'));
  if (!r.changes) throw notFound();
  return withGoalPlan(db.prepare('SELECT * FROM goals WHERE id = ?').get(params.id));
});
route('POST', '/api/goals/:id/deposit', ({ db, body, params }) => {
  const amount = cents(body.amount_cents, 'Betrag', { positive: false });
  if (amount === 0) throw bad('Betrag darf nicht 0 sein');
  const r = db.prepare('UPDATE goals SET saved_cents = MAX(0, saved_cents + ?) WHERE id = ?').run(amount, id(params.id, 'ID'));
  if (!r.changes) throw notFound();
  return withGoalPlan(db.prepare('SELECT * FROM goals WHERE id = ?').get(params.id));
}, { created: false });
route('DELETE', '/api/goals/:id', ({ db, params }) => {
  const r = db.prepare('DELETE FROM goals WHERE id = ?').run(id(params.id, 'ID'));
  if (!r.changes) throw notFound();
  return { ok: true };
});

// Export / Backup
const KIND_DE = { income: 'Einnahme', expense: 'Ausgabe', transfer: 'Umbuchung' };
function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // Formel-Injection in Tabellenprogrammen verhindern
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
route('GET', '/api/export.csv', ({ db, query }) => {
  const year = query.get('year');
  const rows = year && /^\d{4}$/.test(year)
    ? db.prepare(`${TX_SELECT} WHERE substr(t.date,1,4) = ? ORDER BY t.date, t.id`).all(year)
    : db.prepare(`${TX_SELECT} ORDER BY t.date, t.id`).all();
  const head = ['Datum', 'Art', 'Betrag', 'Kategorie', 'Konto', 'Zielkonto', 'Notiz'];
  const lines = rows.map((t) => {
    const signed = t.kind === 'expense' ? -t.amount_cents : t.amount_cents;
    const amount = (signed / 100).toFixed(2).replace('.', ',');
    const [y, m, d] = t.date.split('-');
    return [`${d}.${m}.${y}`, KIND_DE[t.kind], amount, t.category_name, t.account_name, t.to_account_name, t.note].map(csvCell).join(';');
  });
  return { raw: '\uFEFF' + [head.join(';'), ...lines].join('\r\n') + '\r\n', type: 'text/csv; charset=utf-8',
    filename: `finanzplaner-buchungen${year ? '-' + year : ''}.csv` };
});

const BACKUP_TABLES = ['accounts', 'categories', 'recurring', 'transactions', 'goals'];
route('GET', '/api/backup', ({ db }) => {
  const data = { app: 'finanzplaner', version: 1, exported_at: new Date().toISOString() };
  for (const t of BACKUP_TABLES) data[t] = db.prepare(`SELECT * FROM ${t}`).all();
  data.settings = getSettings(db);
  return { raw: JSON.stringify(data, null, 1), type: 'application/json; charset=utf-8', filename: `finanzplaner-backup-${today()}.json` };
});
route('POST', '/api/restore', ({ db, body }) => {
  if (!body || body.app !== 'finanzplaner' || !BACKUP_TABLES.every((t) => Array.isArray(body[t]))) throw bad('Keine gültige Finanzplaner-Sicherung');
  transaction(db, () => {
    db.exec('PRAGMA defer_foreign_keys = ON');
    for (const t of [...BACKUP_TABLES].reverse()) db.exec(`DELETE FROM ${t}`);
    for (const t of BACKUP_TABLES) {
      const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
      for (const row of body[t]) {
        const keys = Object.keys(row).filter((k) => cols.includes(k));
        if (!keys.length) continue;
        db.prepare(`INSERT INTO ${t} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
      }
    }
  });
  applySettingsLenient(db, body.settings);
  return { ok: true, counts: Object.fromEntries(BACKUP_TABLES.map((t) => [t, body[t].length])) };
}, { created: false });

// ---------- Auswertung & Vorschläge ----------
route('GET', '/api/reports', ({ db, query }) => {
  runRecurring(db);
  const month = query.get('month') || today().slice(0, 7);
  if (!isMonth(month)) throw bad('Monat ist ungültig');
  const months = Number(query.get('months') || 6);
  if (![1, 3, 6, 12, 24].includes(months)) throw bad('Zeitraum ist ungültig');
  return reports(db, { month, months });
});
route('GET', '/api/suggestions', ({ db }) => suggestions(db));

// ---------- Einstellungen ----------
function settingsResponse({ db, auth, pusher }) {
  const s = getSettings(db);
  // Wer schon Buchungen hat (z. B. Update einer älteren Version), braucht keine Einführung mehr
  const onboarded = s.onboarded || !!db.prepare('SELECT 1 FROM transactions LIMIT 1').get();
  return { ...s, onboarded, passwordSet: auth.required(), passwordSource: auth.source(), devices: pusher.count(), pushPublicKey: pusher.publicKey };
}
route('GET', '/api/settings', (ctx) => settingsResponse(ctx));
route('PUT', '/api/settings', (ctx) => { updateSettings(ctx.db, ctx.body); return settingsResponse(ctx); });

route('POST', '/api/reset', ({ db, body }) => {
  if (body.confirm !== 'LÖSCHEN') throw bad('Bestätigung fehlt');
  resetData(db);
  return { ok: true };
}, { created: false });

// ---------- Push ----------
route('GET', '/api/push/status', ({ pusher, query }) => ({ registered: pusher.has(query.get('endpoint') || ''), devices: pusher.count() }));
route('POST', '/api/push/subscribe', ({ pusher, body, req }) => {
  const sub = body.subscription && typeof body.subscription === 'object' ? body.subscription : null;
  const endpoint = sub?.endpoint;
  const p256dh = sub?.keys?.p256dh;
  const auth = sub?.keys?.auth;
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || typeof p256dh !== 'string' || typeof auth !== 'string') throw bad('Ungültige Push-Anmeldung');
  if (!isAllowedEndpoint(endpoint)) throw bad('Dieser Push-Dienst wird nicht unterstützt');
  if (Buffer.from(p256dh, 'base64url').length !== 65 || Buffer.from(auth, 'base64url').length !== 16) throw bad('Ungültige Push-Schlüssel');
  if (!pusher.has(endpoint) && pusher.count() >= 20) throw bad('Zu viele angemeldete Geräte');
  pusher.add({ endpoint, p256dh, auth }, req?.headers?.['user-agent'] || '');
  return { ok: true, devices: pusher.count() };
}, { created: false });
route('POST', '/api/push/unsubscribe', ({ pusher, body }) => {
  if (typeof body.endpoint !== 'string') throw bad('Endpunkt fehlt');
  pusher.remove(body.endpoint);
  return { ok: true, devices: pusher.count() };
}, { created: false });
route('POST', '/api/push/test', async ({ pusher }) => {
  if (pusher.count() === 0) throw bad('Kein Gerät für Benachrichtigungen angemeldet');
  const r = await pusher.sendAll({ title: 'Finanzplaner', body: 'Benachrichtigungen funktionieren. 🎉', url: '/#/einstellungen/benachrichtigungen', tag: 'test' });
  if (r.sent === 0) throw new HttpError(502, 'Der Push-Dienst hat die Nachricht nicht angenommen. Läuft der Server mit Internetzugang?');
  return r;
}, { created: false });
