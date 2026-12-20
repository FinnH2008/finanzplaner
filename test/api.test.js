import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/db.js';
import { createServer } from '../server/index.js';
import { occurrence, addMonths, today, addDays } from '../server/dates.js';
import { runRecurring } from '../server/service.js';

let server, base, cookie = '';

async function call(path, { method = 'GET', body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

before(async () => {
  const db = openDatabase(':memory:');
  server = createServer({ db, password: 'geheim' });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('Datumslogik hält Monatsenden ein', () => {
  assert.equal(addMonths('2025-01-31', 1), '2025-02-28');
  assert.equal(occurrence('2024-01-31', 'monthly', 1), '2024-02-29');
  assert.equal(occurrence('2024-01-31', 'monthly', 2), '2024-03-31');
  assert.equal(occurrence('2024-11-15', 'quarterly', 1), '2025-02-15');
  assert.equal(occurrence('2024-12-30', 'weekly', 1), '2025-01-06');
});

test('API verlangt Anmeldung', async () => {
  assert.equal((await call('/api/accounts')).status, 401);
  assert.equal((await call('/api/login', { method: 'POST', body: { password: 'falsch' } })).status, 401);
  const ok = await call('/api/login', { method: 'POST', body: { password: 'geheim' } });
  assert.equal(ok.status, 200);
  assert.ok(cookie.startsWith('fp_session='));
  assert.equal((await call('/api/session')).data.authenticated, true);
});

test('Buchungen, Salden und Übersicht', async () => {
  const accounts = (await call('/api/accounts')).data;
  assert.equal(accounts.length, 2);
  const giro = accounts.find((a) => a.type === 'giro');
  const cash = accounts.find((a) => a.type === 'cash');
  const cats = (await call('/api/categories')).data;
  const food = cats.find((c) => c.name === 'Lebensmittel');
  const salary = cats.find((c) => c.name === 'Gehalt');
  const d = today();

  await call(`/api/accounts/${giro.id}`, { method: 'PUT', body: { ...giro, initial_cents: 100000 } });
  assert.equal((await call('/api/transactions', { method: 'POST', body: { date: d, kind: 'income', amount_cents: 250000, category_id: salary.id, account_id: giro.id } })).status, 201);
  await call('/api/transactions', { method: 'POST', body: { date: d, kind: 'expense', amount_cents: 4599, category_id: food.id, account_id: giro.id, note: 'Einkauf' } });
  await call('/api/transactions', { method: 'POST', body: { date: d, kind: 'transfer', amount_cents: 10000, account_id: giro.id, to_account_id: cash.id } });

  // Kategorie muss zur Art passen
  const wrong = await call('/api/transactions', { method: 'POST', body: { date: d, kind: 'expense', amount_cents: 100, category_id: salary.id, account_id: giro.id } });
  assert.equal(wrong.status, 400);

  const bal = (await call('/api/accounts')).data;
  assert.equal(bal.find((a) => a.id === giro.id).balance_cents, 100000 + 250000 - 4599 - 10000);
  assert.equal(bal.find((a) => a.id === cash.id).balance_cents, 10000);

  const dash = (await call(`/api/dashboard?month=${d.slice(0, 7)}`)).data;
  assert.equal(dash.income, 250000);
  assert.equal(dash.expense, 4599);
  assert.equal(dash.totalBalance, 100000 + 250000 - 4599);
  assert.equal(dash.series.length, 12);

  const found = (await call(`/api/transactions?month=${d.slice(0, 7)}&q=einkauf`)).data;
  assert.equal(found.length, 1);
});

test('Daueraufträge buchen automatisch und ohne Duplikate', async () => {
  const [giro] = (await call('/api/accounts')).data;
  const start = addMonths(today(), -3);
  const r = await call('/api/recurring', { method: 'POST', body: { name: 'Miete', kind: 'expense', amount_cents: 80000, account_id: giro.id, interval: 'monthly', start_date: start, backfill: true } });
  assert.equal(r.status, 201);
  assert.equal(r.data.occurrences, 4); // Start + 3 Monate bis heute
  const tx = (await call('/api/transactions?q=Miete')).data;
  assert.equal(tx.length, 4);
  // Erneuter Lauf erzeugt nichts Neues
  await call('/api/recurring');
  assert.equal((await call('/api/transactions?q=Miete')).data.length, 4);

  // Ohne Nachbuchen startet die Serie beim nächsten Termin ab heute
  const r2 = await call('/api/recurring', { method: 'POST', body: { name: 'Streaming', kind: 'expense', amount_cents: 1299, account_id: giro.id, interval: 'monthly', start_date: addDays(addMonths(today(), -2), 1) } });
  assert.ok(r2.data.next_date > today());
  assert.equal((await call('/api/transactions?q=Streaming')).data.length, 0);

  const up = (await call(`/api/upcoming?from=${today()}&to=${addMonths(today(), 2)}`)).data;
  assert.ok(up.some((u) => u.name === 'Streaming'));

  // Löschen inkl. Buchungen
  await call(`/api/recurring/${r.data.id}?withTransactions=1`, { method: 'DELETE' });
  assert.equal((await call('/api/transactions?q=Miete')).data.length, 0);
});

test('runRecurring beachtet Enddatum', () => {
  const db = openDatabase(':memory:');
  db.prepare(`INSERT INTO recurring (name, kind, amount_cents, account_id, interval, start_date, end_date, next_date)
    VALUES ('Kurs', 'expense', 1000, 1, 'monthly', '2024-01-10', '2024-03-31', '2024-01-10')`).run();
  assert.equal(runRecurring(db, '2024-12-31'), 3);
  const r = db.prepare('SELECT * FROM recurring').get();
  assert.equal(r.active, 0);
});

test('Sparziele, Export und Backup/Restore', async () => {
  const g = (await call('/api/goals', { method: 'POST', body: { name: 'Urlaub', target_cents: 120000, deadline: addMonths(today(), 6) } })).data;
  assert.equal(g.remaining_cents, 120000);
  assert.ok(g.monthly_rate_cents > 0);
  const g2 = (await call(`/api/goals/${g.id}/deposit`, { method: 'POST', body: { amount_cents: 20000 } })).data;
  assert.equal(g2.saved_cents, 20000);

  const csv = await call('/api/export.csv');
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.data, /Datum;Art;Betrag/);

  const backup = (await call('/api/backup')).data;
  assert.equal(backup.app, 'finanzplaner');
  const before = (await call('/api/transactions')).data.length;
  await call('/api/transactions', { method: 'POST', body: { date: today(), kind: 'expense', amount_cents: 1, account_id: backup.accounts[0].id } });
  const res = await call('/api/restore', { method: 'POST', body: backup });
  assert.equal(res.status, 200);
  assert.equal((await call('/api/transactions')).data.length, before);
});

test('Statische Dateien und SPA-Fallback', async () => {
  const idx = await call('/');
  assert.equal(idx.status, 200);
  assert.match(idx.data, /Finanzplaner/);
  assert.equal((await call('/manifest.webmanifest')).status, 200);
  assert.equal((await call('/../server/db.js')).status !== 200 || !String((await call('/../server/db.js')).data).includes('DatabaseSync'), true);
});
