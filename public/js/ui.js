// Wiederverwendbare UI-Bausteine: Bottom-Sheet, Bestätigungen, Toasts, Chips, Schalter.
import { $, html, raw, esc, render, haptic } from './util.js';
import { icon } from './icons.js';
import { enhance, sheetOrigin } from './motion.js';

// ---------- Toast ----------
let toastTimer;
export function toast(msg, { error = false, action = null, duration = 2800 } = {}) {
  const t = $('#toast');
  render(t, html`<span>${msg}</span>${action ? html`<button type="button" class="toast-action">${action.label}</button>` : ''}`);
  t.classList.toggle('err', error);
  t.classList.add('show');
  clearTimeout(toastTimer);
  const hide = () => t.classList.remove('show');
  toastTimer = setTimeout(hide, action ? Math.max(duration, 6000) : duration);
  const btn = $('.toast-action', t);
  if (btn) btn.onclick = () => { hide(); action.onClick(); };
}
export const toastError = (err) => toast(err?.message || String(err), { error: true, duration: 4000 });

// ---------- Bottom-Sheet ----------
/**
 * Öffnet das Formular-Sheet. `onSubmit(form)` darf werfen (Fehler erscheint im Sheet);
 * gibt es `true` zurück, bleibt das Sheet offen.
 */
export function openSheet({ title, body, submitLabel = 'Speichern', onSubmit, onDelete, deleteLabel = 'Löschen', extraButtons = [], onInput, onOpen, onClick, wide = false }) {
  const dlg = $('#dialog');
  const form = $('#dialog-form');
  dlg.classList.toggle('wide', wide);
  $('#dialog-title').textContent = title;
  render($('#dialog-body'), body);
  $('#dialog-error').textContent = '';
  render($('#dialog-foot'), html`
    ${onDelete ? html`<button type="button" class="btn danger" data-delete>${deleteLabel}</button>` : ''}
    ${extraButtons.map((b, i) => html`<button type="button" class="btn" data-extra="${i}">${b.label}</button>`)}
    <span class="spacer"></span>
    ${onSubmit ? html`<button type="button" class="btn" data-close>Abbrechen</button><button type="submit" class="btn primary">${submitLabel}</button>`
      : html`<button type="button" class="btn primary" data-close>Fertig</button>`}`);

  const run = async (fn) => {
    $('#dialog-error').textContent = '';
    const buttons = [...form.querySelectorAll('.dialog-foot button')];
    buttons.forEach((b) => (b.disabled = true));
    try {
      const keepOpen = await fn(form);
      if (keepOpen !== true && dlg.open) dlg.close();
    } catch (err) {
      $('#dialog-error').textContent = err.message;
      haptic(30);
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  };
  form.onsubmit = (e) => { e.preventDefault(); if (onSubmit) run(onSubmit); };
  form.onclick = (e) => {
    if (e.target.closest('[data-close]')) dlg.close();
    else if (e.target.closest('[data-delete]')) run(onDelete);
    else if (e.target.closest('[data-extra]')) run(extraButtons[Number(e.target.closest('[data-extra]').dataset.extra)].onClick);
    else onClick?.(e, form);
  };
  const handler = onInput ? (e) => onInput(e, form) : null;
  form.oninput = handler;
  form.onchange = handler;
  dlg._cancelClose?.();
  if (!dlg.open) { dlg.showModal(); sheetOrigin(dlg); }
  $('#dialog-body').scrollTop = 0;
  enhance($('#dialog-body'), { fresh: false, rise: false, key: 'sheet' });
  onOpen?.(form);
  return form;
}
export const closeSheet = () => { const d = $('#dialog'); if (d.open) d.close(); };

// Tipp auf den abgedunkelten Hintergrund schließt das Sheet
export function initSheets() {
  for (const id of ['dialog', 'confirm']) {
    $('#' + id).addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  }
}

/** Eigener Bestätigungsdialog (liegt über dem Sheet). Liefert true/false. */
export function askConfirm({ title, text, label = 'Löschen', danger = true }) {
  return new Promise((resolve) => {
    const dlg = $('#confirm');
    $('#confirm-title').textContent = title;
    $('#confirm-text').textContent = text;
    const ok = $('#confirm-ok');
    ok.textContent = label;
    ok.className = `btn ${danger ? 'danger-fill' : 'primary'}`;
    let result = false;
    const done = () => { dlg.close(); };
    ok.onclick = () => { result = true; done(); };
    $('#confirm-cancel').onclick = done;
    dlg.addEventListener('close', () => resolve(result), { once: true });
    dlg.showModal();
    sheetOrigin(dlg);
  });
}

// ---------- Bausteine für Formulare ----------
export const chip = (name, value, label, checked, extra = '') => html`<label class="chip"><input type="radio" name="${name}" value="${value}" ${checked ? 'checked' : ''} ${extra}><span>${label}</span></label>`;

export const segmented = (name, options, selected) => html`<div class="segmented" role="radiogroup">
  ${options.map(([v, label]) => html`<label><input type="radio" name="${name}" value="${v}" ${v === selected ? 'checked' : ''}><span>${label}</span></label>`)}</div>`;

export const switchEl = (name, checked, attrs = '') => html`<label class="switch"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''} ${raw(attrs)}><span></span></label>`;

/** Zeile einer Einstellungsliste: antippbar (action/href) oder mit eingebautem Bedienelement (control). */
export function row({ ic, color = 'var(--accent)', title, sub = '', value = '', action = '', data = {}, control = null, chevron = true, href = '', download = false }) {
  const attrs = raw(Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' '));
  const inner = html`<span class="row-ic" style="--c:${color}">${raw(icon(ic, { size: 20 }))}</span>
    <span class="row-body"><span class="row-title">${title}</span>${sub ? html`<span class="row-sub">${sub}</span>` : ''}</span>
    ${value ? html`<span class="row-value">${value}</span>` : ''}
    ${control || ''}
    ${!control && chevron ? html`<span class="row-chev">${raw(icon('chev-r', { size: 18 }))}</span>` : ''}`;
  if (control) return html`<label class="row">${inner}</label>`;
  if (href) return html`<a class="row" href="${href}" ${download ? raw('download') : ''}>${inner}</a>`;
  return html`<button type="button" class="row" data-action="${action}" ${attrs}>${inner}</button>`;
}
