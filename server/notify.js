// Regeln für Push-Benachrichtigungen. Wird jede Minute aufgerufen und sendet jede Meldung höchstens einmal.
import { localNow, toMinutes, addDays, monthRange } from './dates.js';
import { getSettings } from './settings.js';
import { upcoming, balances } from './service.js';

const HIDDEN = '∗∗∗∗ €';
// `currency` ist ein Währungscode – oder, bei „Beträge in Meldungen verbergen“, der String HIDDEN-Marker (Funktion)
const money = (cents, currency) => (typeof currency === 'function' ? currency() : new Intl.NumberFormat('de-DE', { style: 'currency', currency }).format(cents / 100));
const hidden = () => HIDDEN;

function upcomingRule(db, s, t, cur) {
  if (!s.notify_upcoming || toMinutes(t.time) < toMinutes(s.notify_time)) return null;
  const target = addDays(t.date, s.notify_upcoming_days);
  const items = upcoming(db, target, target).filter((u) => u.kind !== 'transfer');
  if (!items.length) return null;
  const line = (u) => `${u.name} ${u.kind === 'income' ? '+' : '−'}${money(u.amount_cents, cur)}`;
  const shown = items.slice(0, 4).map(line).join(', ');
  const more = items.length > 4 ? ` und ${items.length - 4} weitere` : '';
  const when = s.notify_upcoming_days === 1 ? 'Morgen fällig' : `In ${s.notify_upcoming_days} Tagen fällig`;
  return { keys: [`upcoming:${t.date}`], title: when, body: shown + more, url: '/#/planung', tag: 'upcoming' };
}

function budgetRule(db, s, t, cur) {
  if (!s.notify_budget) return null;
  const [from, to] = monthRange(t.date.slice(0, 7));
  const rows = db.prepare(`SELECT c.id, c.name, c.icon, c.budget_cents, COALESCE(SUM(t.amount_cents), 0) AS spent
    FROM categories c LEFT JOIN transactions t ON t.category_id = c.id AND t.kind = 'expense' AND t.date BETWEEN ? AND ?
    WHERE c.kind = 'expense' AND c.archived = 0 AND c.budget_cents > 0 GROUP BY c.id`).all(from, to);
  const isDone = db.prepare('SELECT 1 FROM notification_log WHERE key = ?');
  const keys = [];
  const lines = [];
  let over = false;
  for (const r of rows) {
    const ratio = r.spent / r.budget_cents;
    const level = ratio >= 1 ? 100 : ratio >= 0.8 ? 80 : 0;
    if (!level) continue;
    const key = `budget:${r.id}:${t.date.slice(0, 7)}:${level}`;
    // Wurde schon bei 100 % gemeldet, ist die 80-%-Meldung überflüssig
    if (isDone.get(key) || (level === 80 && isDone.get(`budget:${r.id}:${t.date.slice(0, 7)}:100`))) continue;
    keys.push(key);
    if (level === 100) over = true;
    lines.push(`${r.icon} ${r.name}: ${money(r.spent, cur)} von ${money(r.budget_cents, cur)} (${typeof cur === 'function' ? '∗∗ ' : Math.round((r.spent * 100) / r.budget_cents)} %)`);
  }
  if (!keys.length) return null;
  return { keys, title: over ? 'Budget überschritten' : 'Budget fast aufgebraucht', body: lines.join('\n'), url: '/#/planung/budgets', tag: 'budget' };
}

function reminderRule(db, s, t) {
  if (!s.notify_reminder) return null;
  const now = toMinutes(t.time);
  const at = toMinutes(s.notify_reminder_time);
  if (now < at || now > at + 240) return null;
  const booked = db.prepare('SELECT 1 FROM transactions WHERE date = ? AND recurring_id IS NULL LIMIT 1').get(t.date);
  if (booked) return null;
  return { keys: [`reminder:${t.date}`], title: 'Schon alles eingetragen?', body: 'Heute wurde noch keine Buchung erfasst. Trag deine Ausgaben kurz ein.', url: '/?action=new', tag: 'reminder' };
}

function weeklyRule(db, s, t, cur) {
  if (!s.notify_weekly || t.weekday !== 1 || toMinutes(t.time) < toMinutes(s.notify_time)) return null;
  const from = addDays(t.date, -7);
  const to = addDays(t.date, -1);
  const sums = db.prepare(`SELECT kind, SUM(amount_cents) AS s, COUNT(*) AS n FROM transactions
    WHERE date BETWEEN ? AND ? AND kind IN ('income','expense') GROUP BY kind`).all(from, to);
  if (!sums.length) return null;
  const income = sums.find((r) => r.kind === 'income')?.s ?? 0;
  const expense = sums.find((r) => r.kind === 'expense')?.s ?? 0;
  const top = db.prepare(`SELECT c.name, c.icon, SUM(t.amount_cents) AS s FROM transactions t JOIN categories c ON c.id = t.category_id
    WHERE t.kind = 'expense' AND t.date BETWEEN ? AND ? GROUP BY c.id ORDER BY s DESC LIMIT 1`).get(from, to);
  const body = `Ausgaben ${money(expense, cur)}, Einnahmen ${money(income, cur)}.` + (top ? ` Größter Posten: ${top.icon} ${top.name} (${money(top.s, cur)}).` : '');
  return { keys: [`weekly:${t.date}`], title: 'Deine Woche im Überblick', body, url: '/#/auswertung', tag: 'weekly' };
}

function lowBalanceRule(db, s, t, cur) {
  if (s.notify_lowbalance_cents == null) return null;
  const giro = balances(db, t.date).filter((a) => a.type === 'giro' && !a.archived);
  if (!giro.length) return null;
  const total = giro.reduce((sum, a) => sum + a.balance_cents, 0);
  if (total >= s.notify_lowbalance_cents) return null;
  return { keys: [`low:${t.date}`], title: 'Kontostand niedrig', body: `Auf deinen Girokonten sind nur noch ${money(total, cur)} (Grenze ${money(s.notify_lowbalance_cents, cur)}).`, url: '/#/', tag: 'lowbalance' };
}

/** Prüft alle Regeln und sendet fällige Meldungen. Gibt die gesendeten Titel zurück (hilfreich für Tests). */
export async function runNotifications(db, { pusher, now = new Date(), tz = process.env.TZ } = {}) {
  if (!pusher || pusher.count() === 0) return [];
  const s = getSettings(db);
  const t = localNow(now, tz);
  const done = db.prepare('SELECT 1 FROM notification_log WHERE key = ?');
  const mark = db.prepare('INSERT OR IGNORE INTO notification_log (key, sent_at) VALUES (?, ?)');

  const messages = [upcomingRule, budgetRule, reminderRule, weeklyRule, lowBalanceRule]
    .map((rule) => rule(db, s, t, s.notify_hide_amounts ? hidden : s.currency))
    .filter((m) => m && m.keys.some((k) => !done.get(k)));

  const sentTitles = [];
  for (const m of messages) {
    const r = await pusher.sendAll({ title: m.title, body: m.body, url: m.url, tag: m.tag });
    if (r.sent > 0) {
      for (const k of m.keys) mark.run(k, Date.now());
      sentTitles.push(m.title);
    }
  }
  // Alte Protokolleinträge aufräumen
  db.prepare('DELETE FROM notification_log WHERE sent_at < ?').run(Date.now() - 90 * 86400_000);
  return sentTitles;
}
