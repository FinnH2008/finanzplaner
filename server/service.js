// Fachlogik: Daueraufträge ausführen, Salden berechnen, Übersicht zusammenstellen.
import { transaction } from './db.js';
import { occurrence, today, addDays, monthRange, shiftMonth, monthlyEquivalent, daysInMonth } from './dates.js';

const MAX_GENERATE = 2000;

/** Index des ersten Termins einer Serie, der >= minDate liegt. */
export function firstIndexOnOrAfter(startDate, interval, minDate) {
  if (startDate >= minDate) return 0;
  let n = 0;
  // grobe Schätzung, dann linear nachjustieren
  const days = (Date.parse(minDate) - Date.parse(startDate)) / 86400000;
  const approxStep = { weekly: 7, monthly: 30.44, quarterly: 91.3, halfyearly: 182.6, yearly: 365.25 }[interval];
  n = Math.max(0, Math.floor(days / approxStep) - 2);
  while (occurrence(startDate, interval, n) < minDate) n++;
  return n;
}

/** Legt alle fälligen Buchungen aus Daueraufträgen bis einschließlich `until` an. */
export function runRecurring(db, until = today()) {
  const due = db.prepare('SELECT * FROM recurring WHERE active = 1 AND next_date <= ?').all(until);
  if (!due.length) return 0;
  const insTx = db.prepare(`INSERT INTO transactions (date, kind, amount_cents, category_id, account_id, to_account_id, note, recurring_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const upd = db.prepare('UPDATE recurring SET next_date = ?, occurrences = ?, active = ? WHERE id = ?');
  let created = 0;
  transaction(db, () => {
    for (const r of due) {
      let n = r.occurrences;
      let next = r.next_date;
      let active = 1;
      let guard = 0;
      while (next <= until && guard++ < MAX_GENERATE) {
        if (r.end_date && next > r.end_date) break;
        insTx.run(next, r.kind, r.amount_cents, r.category_id, r.account_id, r.to_account_id, r.note || r.name, r.id);
        created++;
        n++;
        next = occurrence(r.start_date, r.interval, n);
      }
      if (r.end_date && next > r.end_date) active = 0;
      upd.run(next, n, active, r.id);
    }
  });
  return created;
}

/** Kommende Termine aller aktiven Daueraufträge zwischen from und to (inklusive). */
export function upcoming(db, from, to) {
  const rows = db.prepare(`SELECT r.*, c.name AS category_name, c.icon AS category_icon, c.color AS category_color
    FROM recurring r LEFT JOIN categories c ON c.id = r.category_id WHERE r.active = 1`).all();
  const out = [];
  for (const r of rows) {
    let n = r.occurrences;
    let d = r.next_date;
    if (d < from) { n = firstIndexOnOrAfter(r.start_date, r.interval, from); d = occurrence(r.start_date, r.interval, n); }
    let guard = 0;
    while (d <= to && guard++ < 400) {
      if (r.end_date && d > r.end_date) break;
      out.push({ date: d, recurring_id: r.id, name: r.name, kind: r.kind, amount_cents: r.amount_cents,
        account_id: r.account_id, to_account_id: r.to_account_id,
        category_name: r.category_name, category_icon: r.category_icon, category_color: r.category_color });
      n++;
      d = occurrence(r.start_date, r.interval, n);
    }
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  return out;
}

/** Kontostände je Konto bis einschließlich Stichtag. */
export function balances(db, asOf = today()) {
  return db.prepare(`
    SELECT a.*,
      a.initial_cents
      + COALESCE((SELECT SUM(amount_cents) FROM transactions WHERE account_id = a.id AND kind = 'income' AND date <= :d), 0)
      - COALESCE((SELECT SUM(amount_cents) FROM transactions WHERE account_id = a.id AND kind IN ('expense','transfer') AND date <= :d), 0)
      + COALESCE((SELECT SUM(amount_cents) FROM transactions WHERE to_account_id = a.id AND kind = 'transfer' AND date <= :d), 0)
      AS balance_cents
    FROM accounts a ORDER BY a.archived, a.sort, a.name`).all({ d: asOf });
}

function delta(item, accountIds) {
  // Wirkung einer Buchung auf die Summe der gegebenen Konten
  const from = accountIds.has(item.account_id);
  const to = item.to_account_id != null && accountIds.has(item.to_account_id);
  if (item.kind === 'income') return from ? item.amount_cents : 0;
  if (item.kind === 'expense') return from ? -item.amount_cents : 0;
  return (to ? item.amount_cents : 0) - (from ? item.amount_cents : 0);
}

export function dashboard(db, month) {
  const now = today();
  const [mStart, mEnd] = monthRange(month);

  const accounts = balances(db, now);
  const activeAccounts = accounts.filter((a) => !a.archived);
  const totalBalance = activeAccounts.reduce((s, a) => s + a.balance_cents, 0);

  const sums = db.prepare(`SELECT kind, SUM(amount_cents) AS s FROM transactions
    WHERE date BETWEEN ? AND ? AND kind IN ('income','expense') GROUP BY kind`).all(mStart, mEnd);
  const income = sums.find((r) => r.kind === 'income')?.s ?? 0;
  const expense = sums.find((r) => r.kind === 'expense')?.s ?? 0;

  const byCategory = db.prepare(`
    SELECT c.id, c.name, c.icon, c.color, c.kind, c.budget_cents,
      COALESCE(SUM(t.amount_cents), 0) AS spent_cents
    FROM categories c
    LEFT JOIN transactions t ON t.category_id = c.id AND t.date BETWEEN ? AND ? AND t.kind = c.kind
    WHERE c.archived = 0
    GROUP BY c.id ORDER BY spent_cents DESC, c.name`).all(mStart, mEnd);
  const uncategorized = db.prepare(`SELECT COALESCE(SUM(amount_cents),0) AS s FROM transactions
    WHERE date BETWEEN ? AND ? AND kind = 'expense' AND category_id IS NULL`).get(mStart, mEnd).s;

  const expenseCategories = byCategory.filter((c) => c.kind === 'expense' && c.spent_cents > 0);
  if (uncategorized) expenseCategories.push({ id: null, name: 'Ohne Kategorie', icon: '❔', color: '#94a3b8', spent_cents: uncategorized });
  const incomeCategories = byCategory.filter((c) => c.kind === 'income' && c.spent_cents > 0);
  const budgets = byCategory.filter((c) => c.kind === 'expense' && c.budget_cents > 0)
    .map((c) => ({ ...c, ratio: c.spent_cents / c.budget_cents }));

  // Restbudget: wie viel darf bis Monatsende pro Tag noch ausgegeben werden?
  let budgetSummary = null;
  if (budgets.length) {
    const total = budgets.reduce((s, b) => s + b.budget_cents, 0);
    const spent = budgets.reduce((s, b) => s + b.spent_cents, 0);
    const [by, bm] = month.split('-').map(Number);
    const daysLeft = month === now.slice(0, 7) ? daysInMonth(by, bm) - Number(now.slice(8)) + 1 : 0;
    budgetSummary = { total, spent, remaining: total - spent, daysLeft, perDay: daysLeft > 0 && total > spent ? Math.floor((total - spent) / daysLeft) : null };
  }

  // 12-Monats-Verlauf
  const firstMonth = shiftMonth(month, -11);
  const seriesRows = db.prepare(`SELECT substr(date,1,7) AS m, kind, SUM(amount_cents) AS s FROM transactions
    WHERE date BETWEEN ? AND ? AND kind IN ('income','expense') GROUP BY m, kind`).all(`${firstMonth}-01`, mEnd);
  const series = [];
  for (let i = 0; i < 12; i++) {
    const m = shiftMonth(firstMonth, i);
    series.push({
      month: m,
      income: seriesRows.find((r) => r.m === m && r.kind === 'income')?.s ?? 0,
      expense: seriesRows.find((r) => r.m === m && r.kind === 'expense')?.s ?? 0,
    });
  }

  // Prognose: aktueller Stand + noch anstehende Daueraufträge bis Monatsende
  const activeIds = new Set(activeAccounts.map((a) => a.id));
  let forecast = null;
  if (mEnd >= now) {
    const futureTx = db.prepare('SELECT kind, amount_cents, account_id, to_account_id FROM transactions WHERE date > ? AND date <= ?').all(now, mEnd);
    const futureRec = upcoming(db, addDays(now, 1), mEnd);
    forecast = totalBalance + [...futureTx, ...futureRec].reduce((s, it) => s + delta(it, activeIds), 0);
  }

  // Fixkosten-Übersicht (monatlicher Gegenwert aktiver Daueraufträge)
  const rec = db.prepare("SELECT kind, amount_cents, interval FROM recurring WHERE active = 1 AND kind != 'transfer'").all();
  const fixedIncome = rec.filter((r) => r.kind === 'income').reduce((s, r) => s + monthlyEquivalent(r.amount_cents, r.interval), 0);
  const fixedExpense = rec.filter((r) => r.kind === 'expense').reduce((s, r) => s + monthlyEquivalent(r.amount_cents, r.interval), 0);

  const goals = db.prepare('SELECT * FROM goals ORDER BY deadline IS NULL, deadline, name').all();
  const recent = db.prepare(`${TX_SELECT} ORDER BY t.date DESC, t.id DESC LIMIT 8`).all();

  return {
    month, today: now,
    totalBalance, forecast,
    income, expense, saldo: income - expense,
    accounts, expenseCategories, incomeCategories, budgets, budgetSummary, series,
    upcoming: upcoming(db, now > mStart ? now : mStart, addDays(now > mStart ? now : mStart, 30)).slice(0, 10),
    fixed: { income: fixedIncome, expense: fixedExpense, free: fixedIncome - fixedExpense },
    goals: goals.map((g) => withGoalPlan(g, now)),
    recent,
  };
}

export const TX_SELECT = `SELECT t.*, c.name AS category_name, c.icon AS category_icon, c.color AS category_color,
  a.name AS account_name, ta.name AS to_account_name
  FROM transactions t
  LEFT JOIN categories c ON c.id = t.category_id
  LEFT JOIN accounts a ON a.id = t.account_id
  LEFT JOIN accounts ta ON ta.id = t.to_account_id`;

export function withGoalPlan(g, now = today()) {
  const remaining = Math.max(0, g.target_cents - g.saved_cents);
  let monthsLeft = null;
  let monthlyRate = null;
  if (g.deadline && remaining > 0) {
    const [y1, m1] = now.split('-').map(Number);
    const [y2, m2] = g.deadline.split('-').map(Number);
    // Anzahl noch möglicher Monatsraten (aktueller Monat zählt mit, solange die Frist nicht vorbei ist)
    monthsLeft = g.deadline < now ? 0 : Math.max(1, (y2 - y1) * 12 + (m2 - m1));
    monthlyRate = monthsLeft > 0 ? Math.ceil(remaining / monthsLeft) : remaining;
  }
  return { ...g, remaining_cents: remaining, progress: Math.min(1, g.saved_cents / g.target_cents), months_left: monthsLeft, monthly_rate_cents: monthlyRate };
}
