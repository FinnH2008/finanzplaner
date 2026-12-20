export class ApiError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

let onAuthLost = () => {};
export const setAuthLostHandler = (fn) => { onAuthLost = fn; };

export async function api(path, { method = 'GET', body } = {}) {
  const hasBody = method === 'POST' || method === 'PUT';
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
  return data;
}
