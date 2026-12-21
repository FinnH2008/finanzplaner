// Einführung beim ersten Start: Name & Währung, Konten, Budgets, feste Posten, Sparziel, Passwort, Benachrichtigungen.
import { api } from './api.js';
import { state, loadRefs, loadSettings, saveSettings } from './state.js';
import { html, raw, render, $, parseAmount, amountInput, currencySymbol, localToday, pad, ACCOUNT_TYPES, ACCOUNT_ICONS, ACCENTS } from './util.js';
import { icon } from './icons.js';
import { toast } from './ui.js';
import { pushSupport, enablePush } from './push.js';
import { setAccent, getAccent } from './state.js';
import { morphSvg, SHAPE_NAMES } from './morph.js';
import { enhance, confetti } from './motion.js';

const CURRENCIES = { EUR: 'Euro (€)', CHF: 'Franken (CHF)', USD: 'US-Dollar ($)', GBP: 'Pfund (£)', PLN: 'Złoty (zł)', CZK: 'Krone (Kč)', SEK: 'Krone (kr)', NOK: 'Krone (kr)', DKK: 'Krone (kr)' };
const BUDGET_SUGGESTIONS = [['Lebensmittel', 35000], ['Restaurant & Café', 8000], ['Freizeit', 8000], ['Mobilität', 12000], ['Kleidung', 5000], ['Haushalt', 5000]];
const GOAL_PRESETS = [['🛟', 'Notgroschen', 100000], ['🏖️', 'Urlaub', 200000], ['🚗', 'Auto', 500000], ['💻', 'Neuer Laptop', 150000], ['🎁', 'Geschenke', 30000]];

export function runOnboarding({ replay = false, onDone } = {}) {
  const root = $('#onboarding');
  const draft = { accounts: null, removed: [], goalIcon: '🎯' };
  let index = 0;
  let steps = [];

  const finish = async () => {
    if (!replay) await saveSettings({ onboarded: true });
    root.hidden = true;
    render(root, '');
    $('#app').hidden = false;
    await onDone?.();
  };

  // ----- Hilfen -----
  const err = (msg) => { const p = $('#onb-error', root); if (p) p.textContent = msg || ''; };
  const readAccounts = () => {
    draft.accounts = [...root.querySelectorAll('.acc-edit')].map((c) => ({
      id: c.dataset.id ? Number(c.dataset.id) : null,
      name: c.querySelector('[name=name]').value,
      type: c.querySelector('[name=type]').value,
      balance: c.querySelector('[name=balance]')?.value ?? '',
      color: c.dataset.color,
    }));
  };

  // ----- Schritte -----
  const welcome = {
    id: 'welcome', cta: 'Los geht’s',
    view: () => html`<div class="onb-art" aria-hidden="true">${raw(morphSvg({ shape: 'blob', size: 104, cycle: 'blob,circle,star,square,hex', every: 2100 }))}</div>
      <h1>Willkommen beim Finanzplaner</h1>
      <p class="lead">In wenigen Minuten ist alles eingerichtet. Du kannst jeden Schritt überspringen und später in den Einstellungen nachholen.</p>
      <div class="feature-list">
        <div class="feature"><span class="row-ic" style="--c:#1d7a3e">${raw(icon('wallet', { size: 22 }))}</span><div><b>Einnahmen & Ausgaben</b><span class="t">In Sekunden erfasst – auch unterwegs.</span></div></div>
        <div class="feature"><span class="row-ic" style="--c:#2b5fb4">${raw(icon('calendar', { size: 22 }))}</span><div><b>Daueraufträge</b><span class="t">Miete, Gehalt & Abos buchen sich selbst.</span></div></div>
        <div class="feature"><span class="row-ic" style="--c:#b86e00">${raw(icon('target', { size: 22 }))}</span><div><b>Budgets & Sparziele</b><span class="t">Behalte den Überblick und erreiche deine Ziele.</span></div></div>
        <div class="feature"><span class="row-ic" style="--c:#16140e">${raw(icon('bell', { size: 22 }))}</span><div><b>Erinnerungen</b><span class="t">Push-Nachrichten vor fälligen Zahlungen.</span></div></div>
      </div>`,
  };

  const profile = {
    id: 'profile', cta: 'Weiter',
    view: () => html`<h1>Fangen wir mit dir an</h1><p class="lead">Wie heißt du, und in welcher Währung rechnest du?</p>
      <div class="stack">
        <label class="field">Dein Name (optional)<input name="name" value="${state.settings.display_name}" maxlength="40" placeholder="Vorname" autocomplete="given-name"></label>
        <label class="field">Währung<select name="currency">${Object.entries(CURRENCIES).map(([k, v]) => html`<option value="${k}" ${k === state.settings.currency ? 'selected' : ''}>${v}</option>`)}</select></label>
        <div><span class="label-sm">Farbe</span><div class="chips" style="gap:12px">${Object.entries(ACCENTS).map(([k, c]) => html`<button type="button" class="swatch ${k === getAccent() ? 'on' : ''}" style="--c:${c}" data-accent="${k}" aria-label="${k}">${k === getAccent() ? raw(icon('check', { size: 18 })) : ''}</button>`)}</div></div>
      </div>`,
    save: async () => { await saveSettings({ display_name: $('[name=name]', root).value, currency: $('[name=currency]', root).value }); },
    wire: () => root.querySelectorAll('[data-accent]').forEach((b) => b.addEventListener('click', () => { setAccent(b.dataset.accent); root.querySelectorAll('[data-accent]').forEach((x) => { x.classList.toggle('on', x === b); x.innerHTML = x === b ? icon('check', { size: 18 }) : ''; }); })),
  };

  const accounts = {
    id: 'accounts', cta: 'Weiter',
    view: () => {
      draft.accounts ||= state.accounts.filter((a) => !a.archived).map((a) => ({ id: a.id, name: a.name, type: a.type, balance: replay ? '' : amountInput(a.initial_cents), color: a.color }));
      return html`<h1>Deine Konten</h1><p class="lead">${replay ? 'Benenne deine Konten um oder füge neue hinzu.' : `Trag ein, wie viel Geld heute auf jedem Konto liegt (${currencySymbol()}). Ab jetzt rechnet die App mit deinen Buchungen weiter.`}</p>
        ${draft.accounts.map((a, i) => html`<div class="acc-edit" data-id="${a.id ?? ''}" data-color="${a.color}">
          <div class="top"><input name="name" value="${a.name}" maxlength="80" placeholder="Kontoname" aria-label="Kontoname">
            ${draft.accounts.length > 1 && !(replay && a.id) ? html`<button type="button" class="icon-btn" data-remove="${i}" aria-label="Entfernen">${raw(icon('trash', { size: 20 }))}</button>` : ''}</div>
          <div class="field-row">
            <select name="type" aria-label="Typ">${Object.entries(ACCOUNT_TYPES).map(([k, v]) => html`<option value="${k}" ${k === a.type ? 'selected' : ''}>${ACCOUNT_ICONS[k]} ${v}</option>`)}</select>
            ${replay && a.id ? '' : html`<input name="balance" inputmode="decimal" placeholder="Stand heute" value="${a.balance}" aria-label="Kontostand">`}
          </div></div>`)}
        <button type="button" class="btn block" id="add-acc" style="margin-top:12px">${raw(icon('plus', { size: 18 }))} Weiteres Konto</button>`;
    },
    wire: () => {
      $('#add-acc', root).onclick = () => { readAccounts(); draft.accounts.push({ id: null, name: '', type: 'savings', balance: '', color: '#9333ea' }); show(); };
      root.querySelectorAll('[data-remove]').forEach((b) => { b.onclick = () => { readAccounts(); const [gone] = draft.accounts.splice(Number(b.dataset.remove), 1); if (gone.id) draft.removed.push(gone.id); show(); }; });
    },
    save: async () => {
      readAccounts();
      const rows = draft.accounts.filter((a) => a.name.trim());
      if (!rows.length) throw new Error('Lege mindestens ein Konto an');
      for (const a of rows) {
        const bal = a.balance === '' ? 0 : parseAmount(a.balance);
        if (Number.isNaN(bal)) throw new Error(`Kontostand von „${a.name}“ ist ungültig`);
        const orig = state.accounts.find((x) => x.id === a.id);
        const body = { name: a.name, type: a.type, color: a.color, archived: false, initial_cents: replay && orig ? orig.initial_cents : bal };
        if (a.id) await api(`/api/accounts/${a.id}`, { method: 'PUT', body });
        else await api('/api/accounts', { method: 'POST', body });
      }
      for (const id of draft.removed) await api(`/api/accounts/${id}`, { method: 'DELETE' }).catch(() => {});
      draft.accounts = null; draft.removed = [];
      await loadRefs();
    },
  };

  const budgets = {
    id: 'budgets', cta: 'Weiter',
    view: () => {
      const cats = BUDGET_SUGGESTIONS.map(([name, sugg]) => ({ cat: state.categories.find((c) => c.name === name && c.kind === 'expense'), sugg })).filter((x) => x.cat);
      return html`<h1>Monatsbudgets</h1><p class="lead">Wie viel möchtest du pro Monat höchstens ausgeben? Die App warnt dich rechtzeitig.</p>
        ${cats.map(({ cat, sugg }) => html`<div class="budget-edit"><span class="badge sm" style="--c:${cat.color}">${cat.icon}</span><span class="grow"><b>${cat.name}</b></span>
          <label class="field"><input data-cat="${cat.id}" data-sugg="${amountInput(sugg)}" inputmode="decimal" placeholder="kein Budget" value="${amountInput(cat.budget_cents)}" aria-label="Budget ${cat.name}"></label></div>`)}
        <button type="button" class="btn block" id="fill-sugg" style="margin-top:12px">${raw(icon('sparkle', { size: 18 }))} Vorschläge übernehmen</button>
        <p class="muted small" style="margin-top:10px">Weitere Kategorien und Budgets findest du später unter Planung → Budgets.</p>`;
    },
    wire: () => { $('#fill-sugg', root).onclick = () => root.querySelectorAll('[data-cat]').forEach((i) => { if (!i.value) i.value = i.dataset.sugg; }); },
    save: async () => {
      for (const input of root.querySelectorAll('[data-cat]')) {
        const cat = state.categories.find((c) => c.id === Number(input.dataset.cat));
        const v = input.value.trim() === '' ? null : parseAmount(input.value);
        if (Number.isNaN(v) || (v != null && v <= 0)) throw new Error(`Budget für „${cat.name}“ ist ungültig`);
        if ((cat.budget_cents ?? null) !== v) await api(`/api/categories/${cat.id}`, { method: 'PUT', body: { ...cat, budget_cents: v, archived: !!cat.archived } });
      }
      await loadRefs();
    },
  };

  const fixed = {
    id: 'fixed', cta: 'Weiter',
    view: () => html`<h1>Feste Posten</h1><p class="lead">Gehalt und Miete buchen sich dann jeden Monat von selbst. Weitere Daueraufträge legst du später unter Planung an.</p>
      <div class="stack">
        ${[['salary', '💼 Gehalt / Einkommen', 'Betrag pro Monat'], ['rent', '🏠 Miete & Nebenkosten', 'Betrag pro Monat']].map(([k, label, ph]) => html`<div class="acc-edit">
          <b>${label}</b>
          <div class="field-row"><input name="${k}-amount" inputmode="decimal" placeholder="${ph}" aria-label="${label} Betrag"><input name="${k}-day" type="number" min="1" max="28" placeholder="Tag im Monat" aria-label="${label} Tag"></div></div>`)}
      </div>`,
    save: async () => {
      const acc = state.accounts.find((a) => a.type === 'giro' && !a.archived) || state.accounts.find((a) => !a.archived);
      const now = new Date();
      for (const [key, kind, catName, name] of [['salary', 'income', 'Gehalt', 'Gehalt'], ['rent', 'expense', 'Miete & Nebenkosten', 'Miete']]) {
        const amountText = $(`[name=${key}-amount]`, root).value.trim();
        if (!amountText) continue;
        const cents = parseAmount(amountText);
        const day = Number($(`[name=${key}-day]`, root).value) || 1;
        if (Number.isNaN(cents) || cents <= 0) throw new Error(`Betrag für „${name}“ ist ungültig`);
        if (day < 1 || day > 28) throw new Error('Der Tag muss zwischen 1 und 28 liegen');
        const cat = state.categories.find((c) => c.name === catName && c.kind === kind);
        await api('/api/recurring', { method: 'POST', body: { name, kind, amount_cents: cents, category_id: cat?.id ?? null, account_id: acc.id, interval: 'monthly',
          start_date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(day)}`, note: '' } });
      }
    },
  };

  const goal = {
    id: 'goal', cta: 'Weiter',
    view: () => html`<h1>Ein Sparziel?</h1><p class="lead">Wofür möchtest du sparen? Die App rechnet dir die nötige Monatsrate aus.</p>
      <div class="chips" style="margin-bottom:14px">${GOAL_PRESETS.map(([ic, n, t]) => html`<button type="button" class="qchip" data-goal="${ic}|${n}|${amountInput(t)}">${ic} ${n}</button>`)}</div>
      <div class="stack">
        <label class="field">Name<input name="goal-name" maxlength="120" placeholder="z. B. Urlaub"></label>
        <div class="field-row"><label class="field">Zielbetrag<input name="goal-target" inputmode="decimal" placeholder="0,00"></label>
          <label class="field">Bis wann?<input name="goal-deadline" type="date"></label></div>
        <label class="field">Schon gespart<input name="goal-saved" inputmode="decimal" placeholder="0,00"></label>
      </div>`,
    wire: () => root.querySelectorAll('[data-goal]').forEach((b) => b.addEventListener('click', () => {
      const [ic, n, t] = b.dataset.goal.split('|');
      draft.goalIcon = ic; $('[name=goal-name]', root).value = n; $('[name=goal-target]', root).value = t;
    })),
    save: async () => {
      const name = $('[name=goal-name]', root).value.trim();
      if (!name) return;
      const target = parseAmount($('[name=goal-target]', root).value);
      const saved = parseAmount($('[name=goal-saved]', root).value) ?? 0;
      if (target == null || Number.isNaN(target) || target <= 0) throw new Error('Zielbetrag ist ungültig');
      if (Number.isNaN(saved) || saved < 0) throw new Error('Gesparter Betrag ist ungültig');
      await api('/api/goals', { method: 'POST', body: { name, icon: draft.goalIcon, target_cents: target, saved_cents: saved, deadline: $('[name=goal-deadline]', root).value || null, color: '#16a34a' } });
    },
  };

  const security = {
    id: 'security', cta: 'Weiter',
    view: () => html`<h1>Schütze deine Daten</h1><p class="lead">Es gibt noch kein Passwort – wer im Heimnetz die Adresse kennt, könnte sonst deine Finanzen sehen. Lege jetzt dein eigenes fest – du bleibst auf diesem Gerät 30 Tage angemeldet.</p>
      <div class="stack">
        <label class="field">Passwort<input type="password" name="pw" autocomplete="new-password" minlength="6"><span class="hint">Mindestens 6 Zeichen</span></label>
        <label class="field">Wiederholen<input type="password" name="pw2" autocomplete="new-password"></label>
        <p class="muted small">Du kannst diesen Schritt überspringen und das Passwort später unter Einstellungen → Sicherheit festlegen.</p>
      </div>`,
    save: async () => {
      const pw = $('[name=pw]', root).value;
      if (!pw) return;
      if (pw !== $('[name=pw2]', root).value) throw new Error('Die Passwörter stimmen nicht überein');
      await api('/api/password', { method: 'PUT', body: { password: pw } });
      state.auth.authRequired = true;
      await loadSettings();
    },
  };

  const push = {
    id: 'push', cta: 'Weiter',
    view: () => {
      const s = pushSupport();
      const hint = !s.secure ? 'Dafür braucht die App eine HTTPS-Verbindung (siehe README). Du kannst es später unter Einstellungen aktivieren.'
        : s.needsInstall ? 'Auf dem iPhone füge die App zuerst zum Home-Bildschirm hinzu (Teilen → „Zum Home-Bildschirm“) und aktiviere Benachrichtigungen danach in den Einstellungen.'
          : !s.supported ? 'Dieser Browser unterstützt keine Push-Benachrichtigungen.'
            : s.permission === 'denied' ? 'Benachrichtigungen sind für diese Seite blockiert. Erlaube sie in den Browsereinstellungen.' : '';
      return html`<h1>Erinnerungen</h1><p class="lead">Lass dich benachrichtigen, bevor Geld abgebucht wird oder ein Budget aufgebraucht ist.</p>
        <div class="group"><label class="row"><span class="row-ic" style="--c:#2563eb">${raw(icon('calendar', { size: 20 }))}</span><span class="row-body"><span class="row-title">Fällige Zahlungen</span><span class="row-sub">Am Tag vorher</span></span>
            <span class="switch"><input type="checkbox" name="n-upcoming" ${state.settings.notify_upcoming ? 'checked' : ''}><span></span></span></label>
          <label class="row"><span class="row-ic" style="--c:#f59e0b">${raw(icon('target', { size: 20 }))}</span><span class="row-body"><span class="row-title">Budget-Warnung</span><span class="row-sub">Bei 80 % und 100 %</span></span>
            <span class="switch"><input type="checkbox" name="n-budget" ${state.settings.notify_budget ? 'checked' : ''}><span></span></span></label>
          <label class="row"><span class="row-ic" style="--c:#16a34a">${raw(icon('edit', { size: 20 }))}</span><span class="row-body"><span class="row-title">Tägliche Erinnerung</span><span class="row-sub">Abends, wenn nichts gebucht wurde</span></span>
            <span class="switch"><input type="checkbox" name="n-reminder" ${state.settings.notify_reminder ? 'checked' : ''}><span></span></span></label></div>
        ${hint ? html`<div class="callout" style="margin-top:14px">${hint}</div>` : html`<button type="button" class="btn primary block" id="enable-push" style="margin-top:16px">${raw(icon('bell', { size: 18 }))} Auf diesem Gerät aktivieren</button>`}`;
    },
    wire: () => {
      const b = $('#enable-push', root);
      if (b) b.onclick = async () => {
        try { await enablePush(state.settings.pushPublicKey); b.outerHTML = '<p class="income" style="margin-top:16px;font-weight:650">✓ Benachrichtigungen sind aktiv</p>'; await loadSettings(); }
        catch (e) { err(e.message); }
      };
    },
    save: async () => {
      await saveSettings({ notify_upcoming: $('[name=n-upcoming]', root).checked, notify_budget: $('[name=n-budget]', root).checked, notify_reminder: $('[name=n-reminder]', root).checked });
    },
  };

  const done = {
    id: 'done', cta: 'Zur App', last: true,
    wire: () => setTimeout(() => confetti({ x: innerWidth / 2, y: innerHeight * 0.32 }, 80), 350),
    view: () => html`<div class="onb-art" aria-hidden="true">${raw(morphSvg({ shape: 'star', size: 104, cycle: 'star,hex,star,diamond', every: 1800 }))}</div><h1>Alles bereit${state.settings.display_name ? `, ${state.settings.display_name}` : ''}!</h1>
      <p class="lead">Tippe unten auf das <b>＋</b>, um deine erste Buchung zu erfassen. In den Einstellungen kannst du jederzeit alles anpassen.</p>
      <div class="callout">${raw(icon('phone', { size: 18 }))} Tipp: Installiere die App auf deinem Startbildschirm – dann startet sie wie jede andere App.</div>`,
  };

  steps = replay ? [profile, accounts, budgets, push, done] : [welcome, profile, accounts, budgets, fixed, goal, ...(state.settings.passwordSet ? [] : [security]), push, done];

  function show() {
    const step = steps[index];
    $('#app').hidden = true;
    root.hidden = false;
    render(root, html`
      <div class="onb-top">${raw(morphSvg({ shape: SHAPE_NAMES[index % SHAPE_NAMES.length], size: 30, channel: 'onb' }))}<div class="onb-dots" aria-label="Schritt ${index + 1} von ${steps.length}">${steps.map((_, i) => html`<i class="${i <= index ? 'on' : ''}"></i>`)}</div>
        ${index > 0 && !step.last ? html`<button class="onb-skip" id="onb-skip">${replay ? 'Abbrechen' : 'Überspringen'}</button>` : ''}</div>
      <div class="onb-main" id="onb-main">${step.view()}<p class="error" id="onb-error" role="alert"></p></div>
      <div class="onb-bottom">${index > 0 ? html`<button class="btn ghost" id="onb-back">Zurück</button>` : ''}<button class="btn primary" id="onb-next">${step.cta}</button></div>`);
    enhance(root, { fresh: false, rise: false, key: 'onb' });
    step.wire?.();
    $('#onb-main', root).scrollTop = 0;

    $('#onb-next', root).onclick = async (e) => {
      e.target.disabled = true;
      err('');
      try {
        await step.save?.();
        if (step.last || index === steps.length - 1) return finish();
        index++;
        show();
      } catch (ex) { err(ex.message); e.target.disabled = false; }
    };
    const back = $('#onb-back', root);
    if (back) back.onclick = () => { index--; show(); };
    const skip = $('#onb-skip', root);
    if (skip) skip.onclick = () => {
      if (replay) return finish();
      index = Math.min(index + 1, steps.length - 1);
      draft.accounts = null;
      show();
    };
  }

  show();
}
