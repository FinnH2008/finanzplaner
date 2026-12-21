export class ApiError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

// Zwischenspeicher der zuletzt geladenen Lesezugriffe: Der Anonym-Modus ändert nur die Anzeige und braucht keinen Server.
const reads = new Map();
let cachedOnly = false;
export const clearReadCache = () => reads.clear();
/** Führt fn aus; Lesezugriffe nehmen dabei, wenn möglich, die zuletzt geladenen Daten. */
export async function withCachedReads(fn) {
  cachedOnly = true;
  try { return await fn(); } finally { cachedOnly = false; }
}

let onAuthLost = () => { reads.clear(); };
export const setAuthLostHandler = (fn) => { onAuthLost = () => { reads.clear(); fn(); }; };

export async function api(path, { method = 'GET', body } = {}) {
  const hasBody = method === 'POST' || method === 'PUT';
  if (method === 'GET' && cachedOnly && reads.has(path)) return structuredClone(reads.get(path));
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: hasBody ? { 'Content-Type': 'application/json' } : {},
      body: hasBody ? JSON.stringify(body ?? {}) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'Keine Verbindung zum Server');
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json().catch(() => ({})) : {};
  if (res.status === 401 && path !== '/api/login' && path !== '/api/session') { onAuthLost(); throw new ApiError(401, 'Bitte anmelden'); }
  if (!res.ok) throw new ApiError(res.status, data.error || `Fehler ${res.status}`);
  if (method === 'GET' && res.headers.get('content-type')?.includes('json')) {
    if (reads.size > 60) reads.clear();
    reads.set(path, structuredClone(data));
  }
  return data;
}
