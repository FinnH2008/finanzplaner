import { api } from './api.js';
import { localToday, setCurrency, setPrivacy } from './util.js';
import { themeTransition } from './motion.js';

export const state = {
  month: localToday().slice(0, 7),
  accounts: [],
  categories: [],
  settings: {},
  auth: { authRequired: false, authenticated: true },
  filters: { account: '', category: '', kind: '', q: '' },
  suggestions: [],
};

/** Verbindet Formulare/Ansichten mit dem Neuzeichnen, ohne zirkuläre Importe. */
export const hooks = { refresh: async () => {} };
export const refresh = () => hooks.refresh();

export async function loadRefs() {
  [state.accounts, state.categories] = await Promise.all([api('/api/accounts'), api('/api/categories')]);
}
export async function loadSettings() {
  state.settings = await api('/api/settings');
  setCurrency(state.settings.currency);
  return state.settings;
}
export async function loadSuggestions() {
  try { state.suggestions = await api('/api/suggestions'); } catch { state.suggestions = []; }
}
export async function saveSettings(patch) {
  state.settings = await api('/api/settings', { method: 'PUT', body: patch });
  setCurrency(state.settings.currency);
  return state.settings;
}

export const activeAccounts = () => state.accounts.filter((a) => !a.archived);
export const catsOf = (kind) => state.categories.filter((c) => c.kind === kind && !c.archived);

// ---------- Darstellung (pro Gerät) ----------
const get = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* privater Modus */ } };
export const getTheme = () => get('fp_theme', 'system');
export const getAccent = () => get('fp_accent', 'teal');
export const getPrivacy = () => get('fp_privacy', '0') === '1';
export const storePrivacy = (on) => set('fp_privacy', on ? '1' : '0');
export const getRevealAsk = () => get('fp_reveal_ask', '1') === '1'; // Passwort beim Einblenden (pro Gerät)
export const storeRevealAsk = (on) => set('fp_reveal_ask', on ? '1' : '0');
setPrivacy(getPrivacy()); // vor dem ersten Zeichnen
export function setTheme(v) { set('fp_theme', v); themeTransition(() => window.fpApplyTheme?.()); }
export function setAccent(v) { set('fp_accent', v); themeTransition(() => window.fpApplyTheme?.()); }
