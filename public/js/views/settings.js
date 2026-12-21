// Einstellungen: Profil, Darstellung, Benachrichtigungen, Verwaltung, Sicherheit, Daten.
import { api } from '../api.js';
import { state, loadSettings, saveSettings, refresh, getTheme, setTheme, getAccent, setAccent, getRevealAsk, storeRevealAsk } from '../state.js';
import {
  html, raw, render, $, fmt, fmtDate, parseAmount, amountInput, currencySymbol, ACCOUNT_TYPES, ACCOUNT_ICONS, ACCENTS, isIOS, isStandalone,
  isPrivacy,
} from '../util.js';
import { icon } from '../icons.js';
import { openSheet, closeSheet, askConfirm, toast, toastError, row, segmented, switchEl } from '../ui.js';
import { accountForm, categoryForm } from '../forms.js';
import { pushSupport, isRegistered, enablePush, disablePush, sendTest } from '../push.js';
import { runOnboarding } from '../onboarding.js';
import { emptyState } from './common.js';

export const SETTINGS_TITLES = { '': 'Einstellungen', konten: 'Konten', kategorien: 'Kategorien', benachrichtigungen: 'Benachrichtigungen' };
export const installPrompt = { event: null };

const group = (title, ...rows) => html`${title ? html`<div class="group-title">${title}</div>` : ''}<div class="group">${rows}</div>`;
const CURRENCY_NAMES = { EUR: 'Euro (€)', CHF: 'Schweizer Franken (CHF)', USD: 'US-Dollar ($)', GBP: 'Britisches Pfund (£)', PLN: 'Złoty (zł)', CZK: 'Tschechische Krone (Kč)', SEK: 'Schwedische Krone (kr)', NOK: 'Norwegische Krone (kr)', DKK: 'Dänische Krone (kr)' };

export async function settings(el, sub = '') {
  if (sub === 'konten') return renderAccounts(el);
  if (sub === 'kategorien') return renderCategories(el);
  if (sub === 'benachrichtigungen') return renderNotifications(el);
  return renderRoot(el);
}

// ---------- Startseite ----------
function renderRoot(el) {
  const s = state.settings;
  const theme = getTheme();
  const accent = getAccent();
  const canInstall = !!installPrompt.event;
  render(el, html`
    <div class="group-title">Profil</div>
    <div class="group">
      ${row({ ic: 'user', title: 'Name', value: s.display_name || 'Nicht festgelegt', action: 'edit-name' })}
      ${row({ ic: 'coins', color: '#d97706', title: 'Währung', value: s.currency, action: 'edit-currency' })}
    </div>

    <div class="group-title">Darstellung</div>
    <div class="group">
      ${row({ ic: isPrivacy() ? 'eye-off' : 'eye', color: '#16140e', title: 'Anonym-Modus', sub: 'Alle Beträge als Sterne anzeigen', value: isPrivacy() ? 'An' : 'Aus', action: 'toggle-privacy' })}
      ${state.auth.authRequired ? row({ ic: 'lock', color: '#16140e', title: 'Passwort beim Einblenden', sub: 'Beim Beenden des Anonym-Modus nachfragen (dieses Gerät)', control: switchEl('reveal_ask', getRevealAsk(), 'data-local="reveal_ask"') }) : ''}
      ${row({ ic: 'palette', color: '#8b5cf6', title: 'Design', control: html`<span></span>` })}
      <div class="row-extra">${segmented('theme', [['system', 'System'], ['light', 'Hell'], ['dark', 'Dunkel']], theme)}</div>
      ${row({ ic: 'sparkle', color: '#ec4899', title: 'Akzentfarbe', control: html`<span></span>` })}
      <div class="swatches">${Object.entries(ACCENTS).map(([k, c]) => html`<button type="button" class="swatch ${k === accent ? 'on' : ''}" style="--c:${c}" data-action="set-accent" data-accent="${k}" aria-label="${k}" aria-pressed="${k === accent}">${k === accent ? raw(icon('check', { size: 18 })) : ''}</button>`)}</div>
    </div>

    <div class="group-title">Benachrichtigungen</div>
    <div class="group">
      ${row({ ic: 'bell', color: '#ef4444', title: 'Push-Benachrichtigungen', sub: 'Fällige Zahlungen, Budgets, Erinnerungen', value: s.devices ? `${s.devices} Gerät${s.devices === 1 ? '' : 'e'}` : 'Aus', action: 'goto', data: { to: '#/einstellungen/benachrichtigungen' } })}
    </div>

    <div class="group-title">Verwaltung</div>
    <div class="group">
      ${row({ ic: 'wallet', color: '#2563eb', title: 'Konten', value: String(state.accounts.filter((a) => !a.archived).length), action: 'goto', data: { to: '#/einstellungen/konten' } })}
      ${row({ ic: 'tag', color: '#0ea5e9', title: 'Kategorien & Budgets', value: String(state.categories.filter((c) => !c.archived).length), action: 'goto', data: { to: '#/einstellungen/kategorien' } })}
    </div>

    <div class="group-title">Sicherheit</div>
    <div class="group">
      ${row({ ic: 'lock', color: '#16a34a', title: s.passwordSet ? 'Passwort ändern' : 'Passwort festlegen', sub: s.passwordSet ? (s.passwordSource === 'env' ? 'Aktuell aus der docker-compose.yml' : 'Schützt den Zugriff auf deine Finanzen') : 'Ohne Passwort kann jeder im Netzwerk die App öffnen', action: 'edit-password' })}
      ${s.passwordSet ? row({ ic: 'logout', color: '#64748b', title: 'Abmelden', action: 'logout', chevron: false }) : ''}
    </div>

    <div class="group-title">Daten</div>
    <div class="group">
      ${row({ ic: 'download', color: '#0d9488', title: 'Sicherung herunterladen', sub: 'Alles als JSON-Datei', href: '/api/backup', download: true })}
      ${row({ ic: 'upload', color: '#0d9488', title: 'Sicherung einspielen', sub: 'Ersetzt alle aktuellen Daten', action: 'restore' })}
      ${row({ ic: 'list', color: '#0d9488', title: 'Buchungen exportieren (CSV)', sub: 'Für Excel & Co.', action: 'export-csv' })}
      ${row({ ic: 'trash', color: '#dc2626', title: 'Alle Daten löschen', action: 'reset-data' })}
    </div>
    <input type="file" id="restore-file" accept="application/json,.json" hidden>

    <div class="group-title">App</div>
    <div class="group">
      ${canInstall ? row({ ic: 'phone', color: '#7c3aed', title: 'App installieren', sub: 'Auf dem Startbildschirm hinzufügen', action: 'install' }) : ''}
      ${!canInstall && !isStandalone() ? row({ ic: 'phone', color: '#7c3aed', title: 'Als App installieren', sub: isIOS() ? 'Teilen → „Zum Home-Bildschirm“' : 'Browser-Menü → „App installieren“', chevron: false, action: 'noop' }) : ''}
      ${row({ ic: 'sparkle', color: '#f59e0b', title: 'Einführung wiederholen', action: 'replay-onboarding' })}
      ${row({ ic: 'info', color: '#64748b', title: 'Finanzplaner', value: 'Version 2.0', chevron: false, action: 'noop' })}
    </div>`);
}

// ---------- Konten & Kategorien ----------
function renderAccounts(el) {
  render(el, html`
    <div class="group">
      ${state.accounts.map((a) => row({ ic: 'wallet', color: a.color, title: `${ACCOUNT_ICONS[a.type]} ${a.name}`, sub: `${ACCOUNT_TYPES[a.type]}${a.archived ? ' · archiviert' : ''}`, value: fmt(a.balance_cents), action: 'edit-account', data: { id: a.id } }))}
    </div>
    <div style="margin-top:14px"><button class="btn primary block" data-action="new-account">Konto hinzufügen</button></div>
    <p class="group-note">Tippe auf ein Konto, um es umzubenennen, den Kontostand abzugleichen oder es zu archivieren.</p>`);
}

function renderCategories(el) {
  const list = (kind) => html`<div class="group">${state.categories.filter((c) => c.kind === kind).map((c) => html`
    <button type="button" class="row" data-action="edit-cat" data-id="${c.id}" style="${c.archived ? 'opacity:.5' : ''}">
      <span class="row-ic" style="--c:${c.color};font-size:18px">${c.icon}</span>
      <span class="row-body"><span class="row-title">${c.name}</span>${c.budget_cents ? html`<span class="row-sub">Budget ${fmt(c.budget_cents)} / Monat</span>` : ''}</span>
      ${c.archived ? html`<span class="pill">archiviert</span>` : ''}<span class="row-chev">${raw(icon('chev-r', { size: 18 }))}</span></button>`)}</div>`;
  render(el, html`
    <div class="card-head" style="margin:0 6px 8px"><h2 class="group-title" style="margin:0">Ausgaben</h2><button class="btn small" data-action="new-cat" data-kind="expense">${raw(icon('plus', { size: 16 }))} Neu</button></div>
    ${list('expense')}
    <div class="card-head" style="margin:24px 6px 8px"><h2 class="group-title" style="margin:0">Einnahmen</h2><button class="btn small" data-action="new-cat" data-kind="income">${raw(icon('plus', { size: 16 }))} Neu</button></div>
    ${list('income')}`);
}

// ---------- Benachrichtigungen ----------
async function renderNotifications(el) {
  await loadSettings();
  const s = state.settings;
  const sup = pushSupport();
  const registered = await isRegistered();
  const permDenied = sup.permission === 'denied';

  let statusTitle, statusText, button = '';
  if (!sup.secure) { statusTitle = 'HTTPS nötig'; statusText = 'Browser erlauben Push-Benachrichtigungen nur über eine verschlüsselte Verbindung (HTTPS) oder auf localhost. Richte z. B. einen Reverse Proxy ein – siehe README.'; }
  else if (!sup.supported && !sup.needsInstall) { statusTitle = 'Nicht unterstützt'; statusText = 'Dieser Browser kann keine Push-Benachrichtigungen empfangen.'; }
  else if (sup.needsInstall) { statusTitle = 'App installieren'; statusText = 'Auf dem iPhone und iPad funktionieren Benachrichtigungen nur, wenn du die App zum Home-Bildschirm hinzufügst (Teilen → „Zum Home-Bildschirm“) und von dort öffnest. Erfordert iOS 16.4 oder neuer.'; }
  else if (permDenied) { statusTitle = 'Blockiert'; statusText = 'Du hast Benachrichtigungen für diese App blockiert. Erlaube sie in den Browser- oder Systemeinstellungen und lade die Seite neu.'; }
  else if (registered) {
    statusTitle = 'Auf diesem Gerät aktiv'; statusText = 'Du bekommst die gewählten Hinweise als Push-Nachricht.';
    button = html`<div class="btn-row" style="margin-top:12px"><button class="btn small primary" data-action="push-test">Testnachricht senden</button><button class="btn small" data-action="push-off">Deaktivieren</button></div>`;
  } else {
    statusTitle = 'Auf diesem Gerät aus'; statusText = 'Aktiviere Benachrichtigungen, um an Zahlungen und Budgets erinnert zu werden.';
    button = html`<div class="btn-row" style="margin-top:12px"><button class="btn small primary" data-action="push-on">Aktivieren</button></div>`;
  }
  const off = !registered;
  const low = s.notify_lowbalance_cents != null;

  render(el, html`
    <div class="card"><div class="status-card ${off ? 'off' : ''}"><div class="st-ic">${raw(icon('bell'))}</div>
      <div class="grow"><h3>${statusTitle}</h3><p class="muted" style="font-size:14px;margin-top:2px">${statusText}</p>${button}
        ${s.devices ? html`<p class="muted small" style="margin-top:10px">${s.devices} Gerät${s.devices === 1 ? '' : 'e'} angemeldet</p>` : ''}</div></div></div>

    <div class="group-title">Hinweise</div>
    <div class="group">
      ${row({ ic: 'calendar', color: '#2563eb', title: 'Fällige Zahlungen', sub: 'Daueraufträge, die bald anstehen', control: switchEl('notify_upcoming', s.notify_upcoming, 'data-setting="notify_upcoming"') })}
      ${s.notify_upcoming ? html`<div class="row-extra"><label class="field">Vorlauf<select data-setting="notify_upcoming_days" data-type="number">
        ${[[1, '1 Tag vorher'], [2, '2 Tage vorher'], [3, '3 Tage vorher'], [7, '1 Woche vorher']].map(([v, l]) => html`<option value="${v}" ${s.notify_upcoming_days === v ? 'selected' : ''}>${l}</option>`)}</select></label></div>` : ''}
      ${row({ ic: 'target', color: '#f59e0b', title: 'Budget-Warnung', sub: 'Bei 80 % und 100 % eines Budgets', control: switchEl('notify_budget', s.notify_budget, 'data-setting="notify_budget"') })}
      ${row({ ic: 'edit', color: '#16a34a', title: 'Tägliche Erinnerung', sub: 'Wenn heute noch nichts gebucht wurde', control: switchEl('notify_reminder', s.notify_reminder, 'data-setting="notify_reminder"') })}
      ${s.notify_reminder ? html`<div class="row-extra"><label class="field">Uhrzeit<input type="time" value="${s.notify_reminder_time}" data-setting="notify_reminder_time"></label></div>` : ''}
      ${row({ ic: 'chart', color: '#8b5cf6', title: 'Wochenübersicht', sub: 'Montags: Einnahmen, Ausgaben, größter Posten', control: switchEl('notify_weekly', s.notify_weekly, 'data-setting="notify_weekly"') })}
      ${row({ ic: 'wallet', color: '#dc2626', title: 'Kontostand niedrig', sub: 'Wenn die Girokonten unter eine Grenze fallen', control: switchEl('low', low, 'data-setting="notify_lowbalance_cents" data-type="lowtoggle"') })}
      ${low ? html`<div class="row-extra"><label class="field">Grenze (${currencySymbol()})<input inputmode="decimal" value="${amountInput(s.notify_lowbalance_cents)}" data-setting="notify_lowbalance_cents" data-type="cents"></label></div>` : ''}
      ${row({ ic: 'eye-off', color: '#16140e', title: 'Beträge verbergen', sub: 'Meldungen zeigen ∗∗∗∗ statt Beträgen – sicher auf dem Sperrbildschirm', control: switchEl('notify_hide_amounts', s.notify_hide_amounts, 'data-setting="notify_hide_amounts"') })}
    </div>

    <div class="group-title">Zeitpunkt</div>
    <div class="group">
      <div class="row-extra" style="padding:14px 16px"><label class="field">Hinweise zu Zahlungen &amp; Woche senden um
        <input type="time" value="${s.notify_time}" data-setting="notify_time"></label></div>
    </div>
    <p class="group-note">Der Server prüft jede Minute, ob etwas zu melden ist, und sendet jede Meldung nur einmal. Die Zeitzone ist die des Docker-Containers (Standard: Europe/Berlin).</p>`);
}

// ---------- Änderungen (Eingabefelder) ----------
export async function settingsChange(e) {
  const t = e.target;
  if (t.name === 'theme') { setTheme(t.value); return true; }
  if (t.dataset?.local === 'reveal_ask') { storeRevealAsk(t.checked); toast(t.checked ? 'Passwort wird abgefragt' : 'Keine Abfrage mehr'); return true; }
  const key = t.dataset?.setting;
  if (!key) return false;
  let value;
  if (t.type === 'checkbox') value = t.checked;
  else if (t.dataset.type === 'number') value = Number(t.value);
  else if (t.dataset.type === 'lowtoggle') value = t.checked ? 10000 : null;
  else if (t.dataset.type === 'cents') {
    value = t.value.trim() === '' ? null : parseAmount(t.value);
    if (Number.isNaN(value) || (value != null && value < 0)) { toast('Betrag ist ungültig', { error: true }); return true; }
  } else value = t.value;
  try {
    await saveSettings({ [key]: value });
    toast('Gespeichert');
    if (t.type === 'checkbox' || t.dataset.type === 'cents') refresh();
  } catch (err) { toastError(err); refresh(); }
  return true;
}

// ---------- Aktionen ----------
function nameSheet() {
  openSheet({
    title: 'Name',
    body: html`<label class="field">Wie sollen wir dich nennen?<input name="name" value="${state.settings.display_name}" maxlength="40" placeholder="Dein Vorname" autocomplete="given-name"></label>`,
    onSubmit: async (form) => { await saveSettings({ display_name: form.elements.name.value }); toast('Gespeichert'); refresh(); },
  });
}
function currencySheet() {
  openSheet({
    title: 'Währung',
    body: html`<label class="field">Währung für alle Beträge<select name="currency">${Object.entries(CURRENCY_NAMES).map(([k, v]) => html`<option value="${k}" ${k === state.settings.currency ? 'selected' : ''}>${v}</option>`)}</select>
      <span class="hint">Es wird nur die Darstellung geändert – vorhandene Beträge werden nicht umgerechnet.</span></label>`,
    onSubmit: async (form) => { await saveSettings({ currency: form.elements.currency.value }); toast('Gespeichert'); refresh(); },
  });
}
export function passwordSheet({ onDone } = {}) {
  const has = state.settings.passwordSet;
  openSheet({
    title: has ? 'Passwort ändern' : 'Passwort festlegen',
    body: html`
      ${has ? html`<label class="field">Aktuelles Passwort<input type="password" name="current" autocomplete="current-password" required></label>` : html`<p class="muted">Mit einem Passwort ist die App im Heimnetz geschützt. Du bleibst auf diesem Gerät 30 Tage angemeldet.</p>`}
      <label class="field">Neues Passwort<input type="password" name="password" autocomplete="new-password" minlength="6" required><span class="hint">Mindestens 6 Zeichen</span></label>
      <label class="field">Wiederholen<input type="password" name="repeat" autocomplete="new-password" required></label>`,
    onSubmit: async (form) => {
      if (form.elements.password.value !== form.elements.repeat.value) throw new Error('Die Passwörter stimmen nicht überein');
      await api('/api/password', { method: 'PUT', body: { current: form.elements.current?.value, password: form.elements.password.value } });
      await loadSettings();
      state.auth.authRequired = true;
      toast('Passwort gespeichert');
      onDone?.();
      refresh();
    },
  });
}
function csvSheet() {
  const y = new Date().getFullYear();
  openSheet({
    title: 'Buchungen exportieren',
    body: html`<p class="muted">Die CSV-Datei lässt sich in Excel, Numbers und LibreOffice öffnen.</p>
      <div class="btn-row">${[['Alle Jahre', ''], [String(y), `?year=${y}`], [String(y - 1), `?year=${y - 1}`]].map(([l, q]) => html`<a class="btn" href="/api/export.csv${q}" download>${l}</a>`)}</div>`,
  });
}
function resetSheet() {
  openSheet({
    title: 'Alle Daten löschen',
    body: html`<p>Alle Buchungen, Daueraufträge, Konten, Kategorien und Sparziele werden gelöscht. Passwort und Benachrichtigungs-Geräte bleiben bestehen. <b>Das kann nicht rückgängig gemacht werden.</b></p>
      <p class="muted small">Tipp: Lade vorher eine Sicherung herunter.</p>
      <label class="field">Zur Bestätigung „LÖSCHEN“ eintippen<input name="confirm" autocomplete="off" autocapitalize="characters"></label>`,
    submitLabel: 'Endgültig löschen',
    onSubmit: async (form) => {
      if (form.elements.confirm.value.trim() !== 'LÖSCHEN') throw new Error('Bitte „LÖSCHEN“ eintippen');
      await api('/api/reset', { method: 'POST', body: { confirm: 'LÖSCHEN' } });
      closeSheet();
      await loadSettings();
      location.hash = '#/';
      location.reload();
      return true;
    },
  });
}

export const settingsActions = {
  noop: () => {},
  goto: (ds) => { location.hash = ds.to; },
  'edit-name': nameSheet,
  'edit-currency': currencySheet,
  'edit-password': () => passwordSheet(),
  'set-accent': (ds) => { setAccent(ds.accent); refresh(); },
  'export-csv': csvSheet,
  'reset-data': resetSheet,
  restore: () => $('#restore-file').click(),
  'replay-onboarding': () => runOnboarding({ replay: true }),
  install: async () => {
    const ev = installPrompt.event;
    if (!ev) return;
    ev.prompt();
    await ev.userChoice;
    installPrompt.event = null;
    refresh();
  },
  'push-on': async () => {
    try { await enablePush(state.settings.pushPublicKey); toast('Benachrichtigungen aktiviert'); }
    catch (err) { toastError(err); }
    await loadSettings(); refresh();
  },
  'push-off': async () => {
    try { await disablePush(); toast('Benachrichtigungen deaktiviert'); } catch (err) { toastError(err); }
    await loadSettings(); refresh();
  },
  'push-test': async () => {
    try { await sendTest(); toast('Testnachricht gesendet'); } catch (err) { toastError(err); }
  },
};

export async function restoreFile(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!(await askConfirm({ title: 'Sicherung einspielen?', text: 'Alle aktuellen Daten werden durch den Inhalt der Sicherung ersetzt. Das kann nicht rückgängig gemacht werden.', label: 'Ersetzen' }))) return;
    const r = await api('/api/restore', { method: 'POST', body: data });
    await loadSettings();
    toast(`Wiederhergestellt: ${r.counts.transactions} Buchungen`);
    refresh();
  } catch (err) {
    toastError(err instanceof SyntaxError ? new Error('Datei ist keine gültige JSON-Sicherung') : err);
  }
}

export { accountForm, categoryForm, fmtDate };
