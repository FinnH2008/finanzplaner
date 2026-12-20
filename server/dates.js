// Datumshilfen. Alle Daten werden als 'YYYY-MM-DD' (lokale Kalendertage) behandelt.

const pad = (n) => String(n).padStart(2, '0');

export function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

export function isMonth(s) {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

export function today(tz = process.env.TZ) {
  // en-CA liefert ISO-ähnliches Format YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Addiert Monate und hält dabei den Ankertag (z. B. 31.) so gut es geht ein. */
export function addMonths(date, n, anchorDay) {
  const [y, m, d] = date.split('-').map(Number);
  const day = anchorDay ?? d;
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${pad(nm)}-${pad(Math.min(day, daysInMonth(ny, nm)))}`;
}

const MONTH_STEPS = { monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12 };

/** n-tes Vorkommen (0-basiert) einer Serie ab Startdatum. */
export function occurrence(startDate, interval, n) {
  if (interval === 'weekly') return addDays(startDate, 7 * n);
  const step = MONTH_STEPS[interval];
  if (!step) throw new Error(`Unbekanntes Intervall: ${interval}`);
  return addMonths(startDate, step * n, Number(startDate.slice(8, 10)));
}

/** Monatlicher Gegenwert eines Betrags in Cent. */
export function monthlyEquivalent(cents, interval) {
  switch (interval) {
    case 'weekly': return Math.round((cents * 52) / 12);
    case 'monthly': return cents;
    case 'quarterly': return Math.round(cents / 3);
    case 'halfyearly': return Math.round(cents / 6);
    case 'yearly': return Math.round(cents / 12);
    default: return cents;
  }
}

export function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  return [`${month}-01`, `${month}-${pad(daysInMonth(y, m))}`];
}

export function shiftMonth(month, n) {
  return addMonths(`${month}-01`, n).slice(0, 7);
}

export function weekdayOf(date) {
  const [y, m, d] = date.split('-').map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return w === 0 ? 7 : w; // Mo=1 … So=7
}

/** Aktuelles Datum und Uhrzeit in der Zeitzone des Servers. */
export function localNow(now = new Date(), tz = process.env.TZ) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz || undefined, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, time: `${parts.hour}:${parts.minute}`, weekday: weekdayOf(date) };
}

export const toMinutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
