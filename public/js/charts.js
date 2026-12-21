// SVG-Diagramme ohne Bibliothek. Farben kommen aus CSS-Variablen und passen sich dem Design an.
import { html, raw, fmt, fmtRound, compactNum, monthName } from './util.js';

function niceCeil(v) {
  if (v <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(v));
  const f = v / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp;
}
// Breite passend zum Platz: Handy = Fensterbreite, Desktop = Inhaltsbreite abzüglich Seitenleiste; span = Anteil der Karte
const chartWidth = (span = 1) => {
  const w = window.innerWidth;
  if (w < 900) return Math.round(Math.max(320, Math.min(640, w - 56)));
  const avail = Math.min(1180, w - 232) - 64 - 34;
  return Math.round(Math.max(360, Math.min(1100, avail * span - (span < 1 ? 12 : 0))));
};

/** Einnahmen/Ausgaben je Monat als Doppelbalken. */
export function barChart(series, current, { span = 1 } = {}) {
  const W = chartWidth(span), H = W < 500 ? 190 : W < 800 ? 220 : 250, P = { l: 38, r: 4, t: 8, b: 24 };
  const max = niceCeil(Math.max(1, ...series.flatMap((s) => [s.income, s.expense])));
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const slot = iw / series.length, bw = Math.max(3, Math.min(16, slot / 2 - 2));
  const y = (v) => P.t + ih - (v / max) * ih;
  const grid = [0, 0.5, 1].map((f) => html`<line class="grid-line" x1="${P.l}" x2="${W - P.r}" y1="${y(max * f)}" y2="${y(max * f)}"/>
    <text x="${P.l - 6}" y="${y(max * f) + 4}" text-anchor="end">${compactNum((max * f) / 100)}</text>`);
  const bars = series.map((s, i) => {
    const cx = P.l + slot * i + slot / 2;
    const label = monthName(s.month, true).replace('.', '');
    return html`<g data-action="goto-month" data-month="${s.month}" style="cursor:pointer">
      <title>${monthName(s.month)}: Einnahmen ${fmt(s.income)}, Ausgaben ${fmt(s.expense)}</title>
      <rect x="${cx - slot / 2}" y="${P.t}" width="${slot}" height="${ih}" fill="transparent"/>
      <rect class="bar-in" style="--i:${i}" x="${cx - bw - 1}" y="${y(s.income)}" width="${bw}" height="${Math.max(0, P.t + ih - y(s.income))}" rx="1"/>
      <rect class="bar-out" style="--i:${i}" x="${cx + 1}" y="${y(s.expense)}" width="${bw}" height="${Math.max(0, P.t + ih - y(s.expense))}" rx="1"/>
      <text x="${cx}" y="${H - 7}" text-anchor="middle" class="${s.month === current ? 'current' : ''}">${series.length > 12 && i % 2 ? '' : label.slice(0, series.length > 6 ? 3 : 5)}</text>
    </g>`;
  });
  return html`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Einnahmen und Ausgaben je Monat">${grid}${bars}</svg>
    <div class="legend"><span><i class="dot" style="--c:var(--income)"></i>Einnahmen</span><span><i class="dot" style="--c:var(--expense)"></i>Ausgaben</span></div>`;
}

/** Linie mit Fläche, z. B. Vermögensverlauf. points: [{ label, value }] */
export function lineChart(points, { id = 'lc', span = 1 } = {}) {
  const W = chartWidth(span), H = W < 800 ? 170 : 200, P = { l: 4, r: 4, t: 14, b: 24 };
  if (points.length < 2) return html`<div class="muted small" style="padding:20px 0;text-align:center">Zu wenig Daten für einen Verlauf.</div>`;
  const vals = points.map((p) => p.value);
  let min = Math.min(...vals), max = Math.max(...vals);
  if (min === max) { min -= 1; max += 1; }
  const pad = (max - min) * 0.15;
  min -= pad; max += pad;
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const x = (i) => P.l + (iw * i) / (points.length - 1);
  const y = (v) => P.t + ih - ((v - min) / (max - min)) * ih;
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ');
  const area = `${line} L${x(points.length - 1).toFixed(1)} ${P.t + ih} L${x(0).toFixed(1)} ${P.t + ih} Z`;
  const last = points.at(-1);
  const step = Math.ceil(points.length / 6);
  return html`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Verlauf">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--accent);stop-opacity:.28"/><stop offset="1" style="stop-color:var(--accent);stop-opacity:0"/></linearGradient></defs>
    <path class="area" d="${area}" fill="url(#${id})"/>
    <path class="line" pathLength="1" d="${line}" fill="none" style="stroke:var(--accent)" stroke-width="2.5" stroke-linejoin="miter" stroke-linecap="square"/>
    ${points.map((p, i) => (i % step === 0 || i === points.length - 1 ? html`<text x="${x(i)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}">${p.label}</text>` : ''))}
    <circle class="end-dot" cx="${x(points.length - 1)}" cy="${y(last.value)}" r="4.5" style="fill:var(--accent);stroke:var(--surface)" stroke-width="2"/>
    ${points.map((p, i) => html`<circle cx="${x(i)}" cy="${y(p.value)}" r="12" fill="transparent"><title>${p.title || p.label}: ${fmt(p.value)}</title></circle>`)}
  </svg>`;
}

/** Ringdiagramm mit Gesamtsumme in der Mitte. items: [{ label, value, color }] */
export function donut(items, total, centerLabel) {
  const R = 54, C = 2 * Math.PI * R;
  let offset = 0, segIndex = 0;
  const segs = items.map((it) => {
    const len = total ? Math.max(0, (it.value / total) * C - (items.length > 1 ? 1.5 : 0)) : 0;
    const s = html`<circle class="donut-seg" style="--i:${segIndex++}" r="${R}" cx="75" cy="75" fill="none" stroke="${it.color}" stroke-width="18"
      stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-offset}" transform="rotate(-90 75 75)"><title>${it.label}: ${fmt(it.value)}</title></circle>`;
    offset += total ? (it.value / total) * C : 0;
    return s;
  });
  return html`<svg viewBox="0 0 150 150" role="img" aria-label="${centerLabel}">
    <circle r="${R}" cx="75" cy="75" fill="none" style="stroke:var(--surface-2)" stroke-width="18"/>
    ${segs}
    <text x="75" y="70" text-anchor="middle" class="donut-center">${centerLabel}</text>
    <text x="75" y="90" text-anchor="middle" class="donut-center-value">${raw(fmtRound(total).replace(/\u00a0/g, '&nbsp;'))}</text>
  </svg>`;
}

/** Kleiner Verlauf ohne Achsen. */
export function sparkline(values, { w = 90, h = 28 } = {}) {
  if (values.length < 2) return '';
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${((w * i) / (values.length - 1)).toFixed(1)},${(h - 3 - ((v - min) / span) * (h - 6)).toFixed(1)}`).join(' ');
  return html`<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter"/></svg>`;
}
