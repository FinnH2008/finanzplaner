// Auswertungen und Schnellbuchungs-Vorschläge.
import { monthRange, shiftMonth, today, addDays } from './dates.js';
import { balances, TX_SELECT } from './service.js';

function sumByKind(db, from, to) {
  const rows = db.prepare(`SELECT kind, SUM(amount_cents) AS s FROM transactions
    WHERE date BETWEEN ? AND ? AND kind IN ('income','expense') GROUP BY kind`).all(from, to);
  return { income: rows.find((r) => r.kind === 'income')?.s ?? 0, expense: rows.find((r) => r.kind === 'expense')?.s ?? 0 };
}

function expenseByCategory(db, from, to) {
  return db.prepare(`SELECT t.category_id AS id, c.name, c.icon, c.color, SUM(t.amount_cents) AS cents
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.kind = 'expense' AND t.date BETWEEN ? AND ? GROUP BY t.category_id`).all(from, to);
}

/** Auswertung über `months` Monate, die mit `month` enden, verglichen mit dem Zeitraum davor. */
export function reports(db, { month, months }) {
  const first = shiftMonth(month, -(months - 1));
  const from = `${first}-01`;
  const to = monthRange(month)[1];
  const prevFirst = shiftMonth(first, -months);
  const prevFrom = `${prevFirst}-01`;
  const prevTo = monthRange(shiftMonth(first, -1))[1];

  const totals = sumByKind(db, from, to);
  const prev = sumByKind(db, prevFrom, prevTo);

  const monthly = db.prepare(`SELECT substr(date,1,7) AS m, kind, SUM(amount_cents) AS s FROM transactions
    WHERE date BETWEEN ? AND ? AND kind IN ('income','expense') GROUP BY m, kind`).all(from, to);
  const series = [];
  const now = today();
  for (let i = 0; i < months; i++) {
    const m = shiftMonth(first, i);
    const end = monthRange(m)[1];
    const total = balances(db, end < now ? end : now).filter((a) => !a.archived).reduce((s, a) => s + a.balance_cents, 0);
    series.push({
      month: m,
      income: monthly.find((r) => r.m === m && r.kind === 'income')?.s ?? 0,
      expense: monthly.find((r) => r.m === m && r.kind === 'expense')?.s ?? 0,
      net_worth: total,
    });
  }

  const prevCats = new Map(expenseByCategory(db, prevFrom, prevTo).map((c) => [c.id, c.cents]));
  const categories = expenseByCategory(db, from, to)
    .map((c) => ({
      id: c.id, name: c.name ?? 'Ohne Kategorie', icon: c.icon ?? '❔', color: c.color ?? '#94a3b8',
      cents: c.cents, prev_cents: prevCats.get(c.id) ?? 0,
      share: totals.expense ? c.cents / totals.expense : 0,
    }))
    .sort((a, b) => b.cents - a.cents);

  const topExpenses = db.prepare(`${TX_SELECT} WHERE t.kind = 'expense' AND t.date BETWEEN ? AND ?
    ORDER BY t.amount_cents DESC, t.date DESC LIMIT 5`).all(from, to);

  const fixed = db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS s FROM transactions
    WHERE kind = 'expense' AND recurring_id IS NOT NULL AND date BETWEEN ? AND ?`).get(from, to).s;

  // Nur Monate bis heute zählen für den Durchschnitt (laufender Monat gilt als voller Monat)
  const elapsed = Math.max(1, series.filter((s) => `${s.month}-01` <= now).length);
  return {
    month, months, from, to,
    totals: { ...totals, saldo: totals.income - totals.expense },
    prev,
    average: { income: Math.round(totals.income / elapsed), expense: Math.round(totals.expense / elapsed) },
    savingsRate: totals.income > 0 ? (totals.income - totals.expense) / totals.income : null,
    fixed: { cents: fixed, share: totals.expense ? fixed / totals.expense : 0 },
    series, categories, topExpenses,
  };
}

/** Häufig genutzte Buchungen der letzten Monate – für Schnellbuchung und automatische Kategorie. */
export function suggestions(db) {
  const since = addDays(today(), -120);
  return db.prepare(`
    SELECT t.kind, t.category_id, t.account_id, t.note, COUNT(*) AS n, MAX(t.date) AS last_date,
      c.name AS category_name, c.icon AS category_icon, c.color AS category_color,
      (SELECT t2.amount_cents FROM transactions t2
        WHERE t2.kind = t.kind AND IFNULL(t2.category_id, 0) = IFNULL(t.category_id, 0) AND t2.note = t.note AND t2.account_id = t.account_id
        ORDER BY t2.date DESC, t2.id DESC LIMIT 1) AS last_amount
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.recurring_id IS NULL AND t.kind IN ('income','expense') AND t.date >= ? AND (t.note != '' OR t.category_id IS NOT NULL)
    GROUP BY t.kind, t.category_id, t.account_id, t.note
    ORDER BY n DESC, last_date DESC LIMIT 30`).all(since);
}
