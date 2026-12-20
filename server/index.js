import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import { matchRoute, HttpError } from './api.js';
import { runRecurring } from './service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const PORT = Number(process.env.PORT) || 8080;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const PASSWORD = process.env.APP_PASSWORD || '';
const COOKIE_SECURE = /^(1|true|yes)$/i.test(process.env.COOKIE_SECURE || '');
const SESSION_DAYS = Number(process.env.SESSION_DAYS) || 30;
const MAX_BODY = 20 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

export function createServer({ db, password = PASSWORD, cookieSecure = COOKIE_SECURE } = {}) {
  const passwordHash = password ? crypto.createHash('sha256').update(password).digest() : null;
  const failed = new Map(); // IP -> { count, until }

  function cookie(req, name) {
    const m = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
    return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
  }
  function isAuthed(req) {
    if (!passwordHash) return true;
    const token = cookie(req, 'fp_session');
    if (!token) return false;
    const s = db.prepare('SELECT expires_at FROM sessions WHERE token = ?').get(hashToken(token));
    return !!s && s.expires_at > Date.now();
  }
  function setSessionCookie(res, token, maxAge) {
    res.setHeader('Set-Cookie', `fp_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${cookieSecure ? '; Secure' : ''}`);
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

  async function handleApi(req, res, url) {
    const method = req.method;
    const ip = req.socket.remoteAddress || '';

    if (url.pathname === '/api/session' && method === 'GET') {
      return send(res, 200, { authRequired: !!passwordHash, authenticated: isAuthed(req) });
    }
    if (url.pathname === '/api/login' && method === 'POST') {
      if (!passwordHash) return send(res, 200, { ok: true });
      const f = failed.get(ip);
      if (f && f.until > Date.now()) return send(res, 429, { error: 'Zu viele Fehlversuche – bitte kurz warten.' });
      const body = await readBody(req);
      const given = crypto.createHash('sha256').update(String(body.password ?? '')).digest();
      if (!crypto.timingSafeEqual(given, passwordHash)) {
        const count = (f?.count || 0) + 1;
        failed.set(ip, { count, until: count >= 5 ? Date.now() + Math.min(2 ** (count - 5), 60) * 60000 / 4 : 0 });
        await new Promise((r) => setTimeout(r, 400));
        return send(res, 401, { error: 'Falsches Passwort' });
      }
      failed.delete(ip);
      const token = crypto.randomBytes(32).toString('base64url');
      const maxAge = SESSION_DAYS * 86400;
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
      db.prepare('INSERT INTO sessions (token, expires_at) VALUES (?, ?)').run(hashToken(token), Date.now() + maxAge * 1000);
      setSessionCookie(res, token, maxAge);
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/logout' && method === 'POST') {
      const token = cookie(req, 'fp_session');
      if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(token));
      setSessionCookie(res, '', 0);
      return send(res, 200, { ok: true });
    }

    if (!isAuthed(req)) return send(res, 401, { error: 'Nicht angemeldet' });

    const match = matchRoute(method, url.pathname);
    if (!match) return send(res, 404, { error: 'Unbekannter Endpunkt' });

    let body = {};
    if (method === 'POST' || method === 'PUT') {
      // Nur JSON akzeptieren – schützt zusätzlich vor Cross-Site-Formularen
      if (!/^application\/json/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Content-Type muss application/json sein');
      body = await readBody(req);
      if (typeof body !== 'object' || body === null) throw new HttpError(400, 'Ungültiger Inhalt');
    }
    const result = match.handler({ db, body, params: match.params, query: url.searchParams });
    if (result && result.raw !== undefined) {
      return send(res, 200, result.raw, {
        'Content-Type': result.type,
        'Content-Disposition': `attachment; filename="${result.filename}"`,
      });
    }
    return send(res, method === 'POST' && !url.pathname.endsWith('/deposit') && !url.pathname.endsWith('/restore') ? 201 : 200, result);
  }

  function serveStatic(req, res, url) {
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || !path.extname(rel)) rel = '/index.html'; // SPA-Fallback
    const file = path.resolve(PUBLIC_DIR, '.' + rel);
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Verboten', { 'Content-Type': 'text/plain' });
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return send(res, 404, 'Nicht gefunden', { 'Content-Type': 'text/plain; charset=utf-8' });
      const ext = path.extname(file);
      const noCache = ext === '.html' || rel === '/sw.js' || ext === '.webmanifest';
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': noCache ? 'no-cache' : 'public, max-age=3600',
        ...(rel === '/sw.js' ? { 'Service-Worker-Allowed': '/' } : {}),
      });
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

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Direkt gestartet (nicht als Modul in Tests importiert)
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  dropPrivileges();
  const db = openDatabase(path.join(DATA_DIR, 'finanzplaner.db'));
  const created = runRecurring(db);
  if (created) console.log(`${created} Buchung(en) aus Daueraufträgen angelegt.`);
  setInterval(() => { try { runRecurring(db); } catch (e) { console.error('Dauerauftrags-Lauf fehlgeschlagen:', e); } }, 60 * 60 * 1000).unref();

  const server = createServer({ db });
  server.listen(PORT, () => {
    console.log(`Finanzplaner läuft auf http://0.0.0.0:${PORT}  (Daten: ${DATA_DIR})`);
    if (!PASSWORD) console.warn('Hinweis: APP_PASSWORD ist nicht gesetzt – die App ist ohne Anmeldung erreichbar.');
  });
  const shutdown = () => { server.close(() => { db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
