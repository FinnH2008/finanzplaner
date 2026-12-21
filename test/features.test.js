import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { openDatabase } from '../server/db.js';
import { createServer } from '../server/index.js';
import { createPusher, encryptPayload, isAllowedEndpoint } from '../server/push.js';
import { runNotifications } from '../server/notify.js';
import { today, addDays, addMonths } from '../server/dates.js';
import { getSettings, updateSettings } from '../server/settings.js';

const b64u = (b) => Buffer.from(b).toString('base64url');

/** Spielt den Browser: erzeugt Empfängerschlüssel und entschlüsselt eine aes128gcm-Nachricht (RFC 8291). */
function makeDevice() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const hkdf = (salt, ikm, info, len) => hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, len);
  return {
    sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc123', p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) },
    decrypt(body) {
      const salt = body.subarray(0, 16);
      assert.equal(body.readUInt32BE(16), 4096);
      const idlen = body[20];
      const asPublic = body.subarray(21, 21 + idlen);
      const ct = body.subarray(21 + idlen);
      const secret = ecdh.computeSecret(asPublic);
      const info = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPublic]);
      const ikm = hkdf(auth, secret, info, 32);
      const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
      const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
      const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
      d.setAuthTag(ct.subarray(ct.length - 16));
      const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
      assert.equal(plain[plain.length - 1], 2, 'Abschluss-Delimiter');
      return plain.subarray(0, plain.length - 1).toString('utf8');
    },
  };
}

test('Push-Verschlüsselung ist mit dem Browser-Gegenstück kompatibel', () => {
  const dev = makeDevice();
  const msg = JSON.stringify({ title: 'Grüße ✓', body: 'Äpfel & Öl' });
  const enc = encryptPayload(dev.sub, Buffer.from(msg));
  assert.equal(dev.decrypt(enc), msg);
});

test('Push-Endpunkte werden auf bekannte Dienste beschränkt', () => {
  assert.ok(isAllowedEndpoint('https://fcm.googleapis.com/fcm/send/x', []));
  assert.ok(isAllowedEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x', []));
  assert.ok(isAllowedEndpoint('https://web.push.apple.com/x', []));
  assert.ok(!isAllowedEndpoint('http://fcm.googleapis.com/x', []));
  assert.ok(!isAllowedEndpoint('https://evil.example.com/x', []));
  assert.ok(!isAllowedEndpoint('https://fcm.googleapis.com.evil.com/x', []));
  assert.ok(!isAllowedEndpoint('https://127.0.0.1/x', []));
});

test('Versand: VAPID-Header, verschlüsselter Body, tote Anmeldungen werden entfernt', async () => {
  const db = openDatabase(':memory:');
  const calls = [];
  const dev = makeDevice();
  const dead = makeDevice();
  dead.sub.endpoint = 'https://fcm.googleapis.com/fcm/send/dead';
  let status = 201;
  const pusher = createPusher(db, { fetchImpl: async (url, init) => { calls.push({ url, init }); return { status: url.endsWith('dead') ? 410 : status }; } });
  pusher.add(dev.sub, 'UA');
  pusher.add(dead.sub);
  const r = await pusher.sendAll({ title: 'Hallo', body: 'Welt' });
  assert.deepEqual({ total: r.total, sent: r.sent, removed: r.removed }, { total: 2, sent: 1, removed: 1 });
  assert.equal(pusher.count(), 1);

  const call = calls.find((c) => c.url === dev.sub.endpoint);
  assert.equal(call.init.headers['Content-Encoding'], 'aes128gcm');
  assert.deepEqual(JSON.parse(dev.decrypt(call.init.body)), { title: 'Hallo', body: 'Welt' });

  // VAPID-Signatur mit dem öffentlichen Schlüssel prüfen
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(call.init.headers.Authorization);
  const [h, p, sig] = m[1].split('.');
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 24 * 3600);
  const raw = Buffer.from(m[2], 'base64url');
  assert.equal(raw.length, 65);
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33)) }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  assert.equal(m[2], pusher.publicKey);
  // Schlüssel bleiben nach Neustart gleich
  assert.equal(createPusher(db).publicKey, pusher.publicKey);
});

function setup() {
  const db = openDatabase(':memory:');
  const sent = [];
  const pusher = createPusher(db, { fetchImpl: async (url, init) => { sent.push(init); return { status: 201 }; } });
  const dev = makeDevice();
  pusher.add(dev.sub);
  const messages = () => sent.map((s) => JSON.parse(dev.decrypt(s.body)));
  return { db, pusher, messages, sent };
}

test('Benachrichtigung: fällige Zahlungen am Vortag, nur einmal pro Tag', async () => {
  const { db, pusher, messages } = setup();
  const monday = new Date('2026-12-21T07:30:00Z'); // 08:30 in Berlin, ein Montag
  db.prepare(`INSERT INTO recurring (name, kind, amount_cents, account_id, interval, start_date, next_date)
    VALUES ('Miete', 'expense', 110000, 1, 'monthly', '2026-12-22', '2026-12-22')`).run();
  assert.deepEqual(await runNotifications(db, { pusher, now: new Date('2026-12-21T06:00:00Z'), tz: 'Europe/Berlin' }), [], 'vor 08:00 noch nichts');
  assert.deepEqual(await runNotifications(db, { pusher, now: monday, tz: 'Europe/Berlin' }), ['Morgen fällig']);
  const [m] = messages();
  assert.equal(m.title, 'Morgen fällig');
  assert.match(m.body, /Miete −1\.100,00\s€/);
  assert.deepEqual(await runNotifications(db, { pusher, now: monday, tz: 'Europe/Berlin' }), [], 'kein zweites Mal');

  updateSettings(db, { notify_upcoming: false });
  db.prepare('DELETE FROM notification_log').run();
  assert.deepEqual(await runNotifications(db, { pusher, now: monday, tz: 'Europe/Berlin' }), [], 'abgeschaltet');
});

test('Benachrichtigung: Wochenübersicht und Kontostand-Warnung am Montag', async () => {
  const { db, pusher, messages } = setup();
  const now = new Date('2026-12-21T07:30:00Z'); // Montag 08:30 in Berlin
  const food = db.prepare("SELECT id FROM categories WHERE name = 'Lebensmittel'").get().id;
  db.prepare("INSERT INTO transactions (date, kind, amount_cents, category_id, account_id) VALUES ('2026-12-17', 'expense', 33000, ?, 1)").run(food);
  updateSettings(db, { notify_weekly: true, notify_lowbalance_cents: 50000, notify_upcoming: false, notify_budget: false });
  const titles = await runNotifications(db, { pusher, now, tz: 'Europe/Berlin' });
  assert.deepEqual(titles.sort(), ['Deine Woche im Überblick', 'Kontostand niedrig']);
  const weekly = messages().find((m) => m.title === 'Deine Woche im Überblick');
  assert.match(weekly.body, /Ausgaben 330,00\s€/);
  assert.match(weekly.body, /Lebensmittel/);
  // Dienstags keine Wochenübersicht
  db.prepare('DELETE FROM notification_log').run();
  const tue = await runNotifications(db, { pusher, now: new Date('2026-12-22T07:30:00Z'), tz: 'Europe/Berlin' });
  assert.deepEqual(tue, ['Kontostand niedrig']);
});

test('Benachrichtigung: Beträge lassen sich in Meldungen verbergen', async () => {
  const { db, pusher, messages } = setup();
  const now = new Date('2026-12-21T07:30:00Z');
  db.prepare("INSERT INTO transactions (date, kind, amount_cents, account_id) VALUES ('2026-12-17', 'expense', 33000, 1)").run();
  updateSettings(db, { notify_weekly: true, notify_lowbalance_cents: 50000, notify_upcoming: false, notify_budget: false, notify_hide_amounts: true });
  await runNotifications(db, { pusher, now, tz: 'Europe/Berlin' });
  for (const m of messages()) assert.doesNotMatch(m.body, /\d[\d.]*,\d\d/, m.title);
  assert.match(messages().find((m) => m.title === 'Deine Woche im Überblick').body, /∗∗∗∗ €/);
});

test('Benachrichtigung: Erinnerung nur ohne manuelle Buchung heute', async () => {
  const { db, pusher } = setup();
  const tz = 'Europe/Berlin';
  const now = new Date('2026-12-22T19:30:00Z'); // 20:30 Berlin
  updateSettings(db, { notify_reminder: true, notify_upcoming: false, notify_budget: false });
  assert.deepEqual(await runNotifications(db, { pusher, now, tz }), ['Schon alles eingetragen?']);
  db.prepare('DELETE FROM notification_log').run();
  db.prepare("INSERT INTO transactions (date, kind, amount_cents, account_id) VALUES ('2026-12-22', 'expense', 500, 1)").run();
  assert.deepEqual(await runNotifications(db, { pusher, now, tz }), []);
  // Zu spät (mehr als 4 h nach der Erinnerungszeit) wird nicht mehr erinnert
  db.prepare('DELETE FROM transactions').run();
  assert.deepEqual(await runNotifications(db, { pusher, now: new Date('2026-12-23T00:30:00Z'), tz }), []);
});

test('Benachrichtigung: Budget-Stufen werden nacheinander gemeldet', async () => {
  const { db, pusher, messages } = setup();
  const tz = 'Europe/Berlin';
  const now = new Date('2026-12-15T10:00:00Z');
  const food = db.prepare("SELECT id FROM categories WHERE name = 'Lebensmittel'").get().id;
  db.prepare('UPDATE categories SET budget_cents = 40000 WHERE id = ?').run(food);
  updateSettings(db, { notify_upcoming: false });
  const add = (cents) => db.prepare("INSERT INTO transactions (date, kind, amount_cents, category_id, account_id) VALUES ('2026-12-10', 'expense', ?, ?, 1)").run(cents, food);
  add(20000);
  assert.deepEqual(await runNotifications(db, { pusher, now, tz }), [], 'unter 80 %');
  add(13000);
  assert.deepEqual(await runNotifications(db, { pusher, now, tz }), ['Budget fast aufgebraucht']);
  assert.deepEqual(await runNotifications(db, { pusher, now, tz }), []);
  add(8000);
  assert.deepEqual(await runNotifications(db, { pusher, now, tz }), ['Budget überschritten']);
  assert.match(messages().at(-1).body, /Lebensmittel: 410,00\s€ von 400,00\s€ \(103 %\)/);
});

test('Benachrichtigung: ohne angemeldete Geräte passiert nichts', async () => {
  const db = openDatabase(':memory:');
  const pusher = createPusher(db, { fetchImpl: async () => { throw new Error('darf nicht aufgerufen werden'); } });
  assert.deepEqual(await runNotifications(db, { pusher, now: new Date() }), []);
});

test('Einstellungen werden validiert', () => {
  const db = openDatabase(':memory:');
  assert.equal(getSettings(db).currency, 'EUR');
  assert.equal(updateSettings(db, { currency: 'CHF', display_name: ' Finn ' }).display_name, 'Finn');
  assert.throws(() => updateSettings(db, { currency: 'XXX' }), /ungültig/);
  assert.throws(() => updateSettings(db, { notify_time: '25:00' }), /Uhrzeit/);
  assert.throws(() => updateSettings(db, { gibtsnicht: 1 }), /Unbekannt/);
  assert.equal(updateSettings(db, { notify_lowbalance_cents: 10000 }).notify_lowbalance_cents, 10000);
  assert.equal(updateSettings(db, { notify_lowbalance_cents: null }).notify_lowbalance_cents, null);
});

// ---------- HTTP ----------
let server, base, cookie = '';
async function call(path, { method = 'GET', body, jar = true } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(jar && cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get('set-cookie');
  if (sc && jar) cookie = sc.split(';')[0];
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

before(async () => {
  const db = openDatabase(':memory:');
  const pusher = createPusher(db, { fetchImpl: async () => ({ status: 201 }) });
  server = createServer({ db, password: '', pusher });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('Erststart: Einführung nötig, Einstellungen und Push-Anmeldung per API', async () => {
  let s = (await call('/api/settings')).data;
  assert.equal(s.onboarded, false);
  assert.equal(s.passwordSet, false);
  assert.ok(s.pushPublicKey.length > 80);

  s = (await call('/api/settings', { method: 'PUT', body: { onboarded: true, display_name: 'Test', currency: 'CHF' } })).data;
  assert.equal(s.onboarded, true);
  assert.equal((await call('/api/settings', { method: 'PUT', body: { currency: 'ABC' } })).status, 400);

  const dev = makeDevice();
  const sub = { endpoint: dev.sub.endpoint, keys: { p256dh: dev.sub.p256dh, auth: dev.sub.auth } };
  assert.equal((await call('/api/push/subscribe', { method: 'POST', body: { subscription: sub } })).status, 200);
  assert.equal((await call(`/api/push/status?endpoint=${encodeURIComponent(sub.endpoint)}`)).data.registered, true);
  assert.equal((await call('/api/push/subscribe', { method: 'POST', body: { subscription: { ...sub, endpoint: 'https://evil.example.com/x' } } })).status, 400);
  assert.equal((await call('/api/push/subscribe', { method: 'POST', body: { subscription: { ...sub, keys: { p256dh: 'abc', auth: 'def' } } } })).status, 400);
  assert.equal((await call('/api/push/test', { method: 'POST', body: {} })).data.sent, 1);
  assert.equal((await call('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } })).data.devices, 0);
  assert.equal((await call('/api/push/test', { method: 'POST', body: {} })).status, 400);
});

test('Passwort in der App festlegen, ändern und Anmeldung erzwingen', async () => {
  assert.equal((await call('/api/password', { method: 'PUT', body: { password: '123' } })).status, 400, 'zu kurz');
  assert.equal((await call('/api/password', { method: 'PUT', body: { password: 'neues-passwort' } })).status, 200);
  // Eingeloggt geblieben:
  assert.equal((await call('/api/accounts')).status, 200);
  // Ohne Cookie ausgesperrt:
  assert.equal((await call('/api/accounts', { jar: false })).status, 401);
  assert.equal((await call('/api/login', { method: 'POST', body: { password: 'falsch' }, jar: false })).status, 401);
  assert.equal((await call('/api/login', { method: 'POST', body: { password: 'neues-passwort' }, jar: false })).status, 200);
  // Ändern verlangt das aktuelle Passwort
  assert.equal((await call('/api/password', { method: 'PUT', body: { password: 'noch-neuer' } })).status, 403);
  assert.equal((await call('/api/password', { method: 'PUT', body: { current: 'neues-passwort', password: 'noch-neuer' } })).status, 200);
  assert.equal((await call('/api/login', { method: 'POST', body: { password: 'noch-neuer' }, jar: false })).status, 200);
  assert.equal((await call('/api/settings')).data.passwordSource, 'app');
  // Passwort nur prüfen
  assert.equal((await call('/api/verify', { method: 'POST', body: { password: 'noch-neuer' } })).status, 200);
  assert.equal((await call('/api/verify', { method: 'POST', body: { password: 'falsch' } })).status, 403);
  assert.equal((await call('/api/verify', { method: 'POST', body: { password: 'noch-neuer' }, jar: false })).status, 401);
});

test('Auswertung, Vorschläge, Budget-Zusammenfassung', async () => {
  const cats = (await call('/api/categories')).data;
  const food = cats.find((c) => c.name === 'Lebensmittel');
  const salary = cats.find((c) => c.name === 'Gehalt');
  await call(`/api/categories/${food.id}`, { method: 'PUT', body: { ...food, budget_cents: 30000 } });
  const d = today();
  for (let i = 0; i < 3; i++) {
    await call('/api/transactions', { method: 'POST', body: { date: addMonths(d, -i), kind: 'expense', amount_cents: 5000 + i * 100, category_id: food.id, account_id: 1, note: 'Supermarkt' } });
  }
  await call('/api/transactions', { method: 'POST', body: { date: d, kind: 'income', amount_cents: 200000, category_id: salary.id, account_id: 1 } });

  const r = (await call(`/api/reports?months=3`)).data;
  assert.equal(r.series.length, 3);
  assert.equal(r.totals.expense, 5000 + 5100 + 5200);
  assert.equal(r.totals.income, 200000);
  assert.equal(r.categories[0].name, 'Lebensmittel');
  assert.equal(r.topExpenses.length, 3);
  assert.ok(r.series.at(-1).net_worth > r.series[0].net_worth, 'Vermögen wächst durch das Gehalt');
  assert.equal((await call('/api/reports?months=5')).status, 400);

  const sug = (await call('/api/suggestions')).data;
  assert.equal(sug[0].note, 'Supermarkt');
  assert.equal(sug[0].n, 3);
  assert.equal(sug[0].last_amount, 5000);

  const dash = (await call(`/api/dashboard?month=${d.slice(0, 7)}`)).data;
  assert.equal(dash.budgetSummary.total, 30000);
  assert.equal(dash.budgetSummary.spent, 5000);
  assert.ok(dash.budgetSummary.perDay > 0);
});

test('Zurücksetzen verlangt Bestätigung und stellt Standarddaten wieder her', async () => {
  assert.equal((await call('/api/reset', { method: 'POST', body: {} })).status, 400);
  assert.equal((await call('/api/reset', { method: 'POST', body: { confirm: 'LÖSCHEN' } })).status, 200);
  assert.equal((await call('/api/transactions')).data.length, 0);
  assert.equal((await call('/api/accounts')).data.length, 2);
  assert.equal((await call('/api/settings')).data.onboarded, false);
  assert.equal((await call('/api/settings')).data.passwordSet, true, 'Passwort bleibt erhalten');
});

test('Sicherung enthält Einstellungen, aber keine Geheimnisse', async () => {
  await call('/api/settings', { method: 'PUT', body: { currency: 'USD', display_name: 'Backup' } });
  const raw = (await call('/api/backup')).data;
  assert.equal(raw.settings.currency, 'USD');
  assert.ok(!JSON.stringify(raw).match(/scrypt|vapid|password/i));
  await call('/api/settings', { method: 'PUT', body: { currency: 'EUR' } });
  assert.equal((await call('/api/restore', { method: 'POST', body: raw })).status, 200);
  assert.equal((await call('/api/settings')).data.currency, 'USD');
});
