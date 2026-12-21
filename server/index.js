import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDatabase, getMeta, setMeta } from './db.js';
import { matchRoute, HttpError } from './api.js';
import { runRecurring } from './service.js';
import { createPusher } from './push.js';
import { runNotifications } from './notify.js';
import { hashPassword, verifyPasswordHash, storedPasswordHash } from './settings.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const PORT = Number(process.env.PORT) || 8080;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
// Der Platzhalter aus älteren Beispiel-Dateien gilt nicht als Passwort – dann startet die Einrichtung in der App.
const PLACEHOLDERS = new Set(['bitte-aendern', 'changeme', 'change-me']);
const PASSWORD = PLACEHOLDERS.has(process.env.APP_PASSWORD || '') ? '' : process.env.APP_PASSWORD || '';
const COOKIE_SECURE = /^(1|true|yes)$/i.test(process.env.COOKIE_SECURE || '');
const SESSION_DAYS = Number(process.env.SESSION_DAYS) || 30;
const MAX_BODY = 20 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

const sha = (s) => crypto.createHash('sha256').update(s).digest();
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export function createServer({ db, password = PASSWORD, cookieSecure = COOKIE_SECURE, pusher = createPusher(db) } = {}) {
  const envHash = password ? sha(password) : null;
  const failed = new Map(); // IP -> { count, until }

  /** Passwort: ein in der App festgelegtes hat Vorrang vor APP_PASSWORD. */
  const auth = {
    source: () => (storedPasswordHash(db) ? 'app' : envHash ? 'env' : null),
    required: () => auth.source() !== null,
    verify(pw) {
      const stored = storedPasswordHash(db);
      if (stored) return verifyPasswordHash(pw, stored);
      return !!envHash && crypto.timingSafeEqual(sha(pw), envHash);
    },
  };

  function throttled(ip) { const f = failed.get(ip); return !!f && f.until > Date.now(); }
  function registerFailure(ip) {
    const count = (failed.get(ip)?.count || 0) + 1;
    failed.set(ip, { count, until: count >= 5 ? Date.now() + Math.min(2 ** (count - 5), 60) * 15_000 : 0 });
  }

  function cookie(req, name) {
    const m = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
    return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
  }
  function isAuthed(req) {
    if (!auth.required()) return true;
    const token = cookie(req, 'fp_session');
    if (!token) return false;
    const s = db.prepare('SELECT expires_at FROM sessions WHERE token = ?').get(hashToken(token));
    return !!s && s.expires_at > Date.now();
  }
  function setSessionCookie(res, token, maxAge) {
    res.setHeader('Set-Cookie', `fp_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${cookieSecure ? '; Secure' : ''}`);
  }
  function startSession(res) {
    const token = crypto.randomBytes(32).toString('base64url');
    const maxAge = SESSION_DAYS * 86400;
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO sessions (token, expires_at) VALUES (?, ?)').run(hashToken(token), Date.now() + maxAge * 1000);
    setSessionCookie(res, token, maxAge);
    return token;
  }

  function send(res, status, data, headers = {}) {
    const body = typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(body);
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) throw new HttpError(413, 'Anfrage zu groß');
      chunks.push(c);
    }
    if (!size) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Ungültiges JSON'); }
  }

  async function jsonBody(req) {
    // Nur JSON akzeptieren – schützt zusätzlich vor Cross-Site-Formularen
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Content-Type muss application/json sein');
    const body = await readBody(req);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, 'Ungültiger Inhalt');
    return body;
  }

  async function handleApi(req, res, url) {
    const method = req.method;
    const ip = req.socket.remoteAddress || '';

    if (url.pathname === '/api/session' && method === 'GET') {
      return send(res, 200, { authRequired: auth.required(), authenticated: isAuthed(req) });
    }
    if (url.pathname === '/api/login' && method === 'POST') {
      if (!auth.required()) return send(res, 200, { ok: true });
      if (throttled(ip)) return send(res, 429, { error: 'Zu viele Fehlversuche – bitte kurz warten.' });
      const body = await jsonBody(req);
      if (!auth.verify(String(body.password ?? ''))) {
        registerFailure(ip);
        await new Promise((r) => setTimeout(r, 400));
        return send(res, 401, { error: 'Falsches Passwort' });
      }
      failed.delete(ip);
      startSession(res);
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/logout' && method === 'POST') {
      const token = cookie(req, 'fp_session');
      if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(token));
      setSessionCookie(res, '', 0);
      return send(res, 200, { ok: true });
    }

    if (!isAuthed(req)) return send(res, 401, { error: 'Nicht angemeldet' });

    // Passwort nur prüfen (z. B. bevor der Anonym-Modus endet) – ändert nichts und startet keine neue Sitzung
    if (url.pathname === '/api/verify' && method === 'POST') {
      if (!auth.required()) return send(res, 200, { ok: true });
      if (throttled(ip)) throw new HttpError(429, 'Zu viele Fehlversuche – bitte kurz warten.');
      const body = await jsonBody(req);
      if (!auth.verify(String(body.password ?? ''))) {
        registerFailure(ip);
        await new Promise((r) => setTimeout(r, 400));
        throw new HttpError(403, 'Falsches Passwort');
      }
      failed.delete(ip);
      return send(res, 200, { ok: true });
    }

    if (url.pathname === '/api/password' && method === 'PUT') {
      const body = await jsonBody(req);
      const next = typeof body.password === 'string' ? body.password : '';
      if (next.length < 6) throw new HttpError(400, 'Das Passwort muss mindestens 6 Zeichen lang sein');
      if (next.length > 200) throw new HttpError(400, 'Das Passwort ist zu lang');
      if (auth.required()) {
        if (throttled(ip)) throw new HttpError(429, 'Zu viele Fehlversuche – bitte kurz warten.');
        if (!auth.verify(String(body.current ?? ''))) { registerFailure(ip); throw new HttpError(403, 'Das aktuelle Passwort ist falsch'); }
        failed.delete(ip);
      }
      setMeta(db, 'password_hash', hashPassword(next));
      // Alle bisherigen Anmeldungen beenden, das aktuelle Gerät bleibt angemeldet
      db.prepare('DELETE FROM sessions').run();
      startSession(res);
      return send(res, 200, { ok: true });
    }

    const match = matchRoute(method, url.pathname);
    if (!match) return send(res, 404, { error: 'Unbekannter Endpunkt' });

    const body = method === 'POST' || method === 'PUT' ? await jsonBody(req) : {};
    const result = await match.handler({ db, body, params: match.params, query: url.searchParams, pusher, auth, req });
    if (result && result.raw !== undefined) {
      return send(res, 200, result.raw, {
        'Content-Type': result.type,
        'Content-Disposition': `attachment; filename="${result.filename}"`,
      });
    }
    return send(res, match.created ? 201 : 200, result);
  }

  function serveStatic(req, res, url) {
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || !path.extname(rel)) rel = '/index.html'; // SPA-Fallback
    const file = path.resolve(PUBLIC_DIR, '.' + rel);
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Verboten', { 'Content-Type': 'text/plain' });
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return send(res, 404, 'Nicht gefunden', { 'Content-Type': 'text/plain; charset=utf-8' });
      const ext = path.extname(file);
      const lastModified = new Date(Math.floor(st.mtimeMs / 1000) * 1000).toUTCString();
      const headers = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Last-Modified': lastModified,
        // Code immer gegenprüfen (billig dank 304), Bilder dürfen einen Tag im Cache bleiben
        'Cache-Control': ext === '.png' || ext === '.svg' ? 'public, max-age=86400' : 'no-cache',
        ...(rel === '/sw.js' ? { 'Service-Worker-Allowed': '/' } : {}),
      };
      const since = Date.parse(req.headers['if-modified-since'] || '');
      if (!Number.isNaN(since) && since >= Date.parse(lastModified)) { res.writeHead(304, headers); return res.end(); }
      res.writeHead(200, { ...headers, 'Content-Length': st.size });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  }

  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/healthz') return send(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Methode nicht erlaubt' });
      return serveStatic(req, res, url);
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message });
      console.error(e);
      if (!res.headersSent) send(res, 500, { error: 'Interner Fehler' });
      else res.end();
    }
  });
}

/** Läuft der Prozess als root (Docker), gehört das Datenverzeichnis danach dem App-Benutzer und die Rechte werden abgegeben. */
function dropPrivileges() {
  if (typeof process.getuid !== 'function' || process.getuid() !== 0) return;
  const uid = Number(process.env.PUID) || 1000;
  const gid = Number(process.env.PGID) || 1000;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const chownAll = (p) => {
    fs.chownSync(p, uid, gid);
    if (fs.statSync(p).isDirectory()) for (const f of fs.readdirSync(p)) chownAll(path.join(p, f));
  };
  chownAll(DATA_DIR);
  process.setgroups?.([gid]);
  process.setgid(gid);
  process.setuid(uid);
}

// Direkt gestartet (nicht als Modul in Tests importiert)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  dropPrivileges();
  const db = openDatabase(path.join(DATA_DIR, 'finanzplaner.db'));
  const pusher = createPusher(db);
  const created = runRecurring(db);
  if (created) console.log(`${created} Buchung(en) aus Daueraufträgen angelegt.`);

  // Jede Minute: fällige Daueraufträge buchen und Benachrichtigungen prüfen
  let ticking = false;
  setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      runRecurring(db);
      await runNotifications(db, { pusher });
    } catch (e) {
      console.error('Hintergrundlauf fehlgeschlagen:', e);
    } finally {
      ticking = false;
    }
  }, 60 * 1000).unref();

  const server = createServer({ db, pusher });
  server.listen(PORT, () => {
    console.log(`Finanzplaner läuft auf http://0.0.0.0:${PORT}  (Daten: ${DATA_DIR})`);
    if (!PASSWORD && !getMeta(db, 'password_hash')) console.warn('Hinweis: Es ist kein Passwort gesetzt – die App ist ohne Anmeldung erreichbar. Du kannst es in der App unter Einstellungen → Sicherheit festlegen.');
  });
  const shutdown = () => { server.close(() => { db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
