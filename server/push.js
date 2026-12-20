// Web-Push ohne externe Abhängigkeiten: VAPID (RFC 8292) + Nachrichtenverschlüsselung aes128gcm (RFC 8291).
import crypto from 'node:crypto';
import { getMeta, setMeta } from './db.js';

const b64u = (b) => Buffer.from(b).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s), 'base64url');

// Nur die Push-Dienste der gängigen Browser-Hersteller zulassen (verhindert, dass der Server beliebige URLs anfragt).
const ALLOWED_SUFFIXES = ['.googleapis.com', '.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];

export function isAllowedEndpoint(endpoint, extraHosts = (process.env.PUSH_EXTRA_HOSTS || '').split(',').map((h) => h.trim()).filter(Boolean)) {
  let u;
  try { u = new URL(endpoint); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  if (extraHosts.includes(u.hostname)) return true;
  return ALLOWED_SUFFIXES.some((s) => u.hostname.endsWith(s));
}

// ---------- VAPID ----------
export function ensureVapid(db) {
  let priv = getMeta(db, 'vapid_private');
  let pub = getMeta(db, 'vapid_public');
  if (!priv || !pub) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = publicKey.export({ format: 'jwk' });
    pub = b64u(Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)]));
    priv = privateKey.export({ type: 'pkcs8', format: 'pem' });
    setMeta(db, 'vapid_private', priv);
    setMeta(db, 'vapid_public', pub);
  }
  return { publicKey: pub, privateKeyPem: priv };
}

function vapidJwt(audience, privateKeyPem, subject) {
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = b64u(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(`${header}.${payload}`), { key: privateKeyPem, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${b64u(sig)}`;
}

// ---------- Verschlüsselung (RFC 8291, ein einzelner Datensatz) ----------
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
/** HKDF mit SHA-256 für Ausgaben bis 32 Byte. */
const hkdf = (salt, ikm, info, len) => hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, len);

export function encryptPayload({ p256dh, auth }, plaintext) {
  const uaPublic = fromB64u(p256dh);
  const authSecret = fromB64u(auth);
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPublic);
  const salt = crypto.randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = hkdf(authSecret, secret, keyInfo, 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

// ---------- Versand ----------
async function deliver(sub, payload, vapid, subject, fetchImpl) {
  const json = Buffer.from(JSON.stringify(payload));
  if (json.length > 3000) throw new Error('Nachricht zu groß');
  const endpoint = new URL(sub.endpoint);
  const jwt = vapidJwt(endpoint.origin, vapid.privateKeyPem, subject);
  const res = await fetchImpl(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(12 * 3600),
      Urgency: 'normal',
      Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
    },
    body: encryptPayload(sub, json),
    signal: AbortSignal.timeout(10_000),
  });
  return res.status;
}

export function createPusher(db, { fetchImpl = globalThis.fetch, subject = process.env.VAPID_SUBJECT || 'mailto:finanzplaner@example.com' } = {}) {
  const vapid = ensureVapid(db);
  const list = () => db.prepare('SELECT * FROM push_subscriptions').all();
  return {
    publicKey: vapid.publicKey,
    count: () => db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n,
    has: (endpoint) => !!db.prepare('SELECT 1 FROM push_subscriptions WHERE endpoint = ?').get(endpoint),
    add(sub, userAgent = '') {
      db.prepare(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent) VALUES (?, ?, ?, ?)
        ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent`)
        .run(sub.endpoint, sub.p256dh, sub.auth, String(userAgent).slice(0, 200));
    },
    remove: (endpoint) => db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint).changes > 0,
    /** Sendet an alle Geräte. Abgelaufene Anmeldungen (404/410) werden entfernt. */
    async sendAll(payload) {
      const subs = list();
      const result = { total: subs.length, sent: 0, removed: 0, failed: 0 };
      await Promise.all(subs.map(async (s) => {
        try {
          const status = await deliver(s, payload, vapid, subject, fetchImpl);
          if (status >= 200 && status < 300) {
            result.sent++;
            db.prepare("UPDATE push_subscriptions SET last_ok = datetime('now') WHERE endpoint = ?").run(s.endpoint);
          } else if (status === 404 || status === 410) {
            result.removed++;
            db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(s.endpoint);
          } else {
            result.failed++;
            console.warn(`Push abgelehnt (HTTP ${status}) von ${new URL(s.endpoint).hostname}`);
          }
        } catch (e) {
          result.failed++;
          console.warn(`Push fehlgeschlagen (${new URL(s.endpoint).hostname}): ${e.message}`);
        }
      }));
      return result;
    },
  };
}
