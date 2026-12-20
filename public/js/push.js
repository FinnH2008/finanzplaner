// Web-Push im Browser: Anmeldung dieses Geräts für Benachrichtigungen.
import { api } from './api.js';
import { isIOS, isStandalone } from './util.js';

function keyToBytes(base64url) {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const bin = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Was kann dieses Gerät? */
export function pushSupport() {
  const secure = window.isSecureContext;
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  // iPhone/iPad: Push gibt es nur für Web-Apps, die zum Home-Bildschirm hinzugefügt wurden
  const needsInstall = isIOS() && !isStandalone();
  return { secure, supported, needsInstall, permission: supported ? Notification.permission : 'unsupported' };
}

/** Service Worker bereit – gibt nach 4 s auf, statt ewig zu warten. */
function swReady() {
  return Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 4000))]);
}

export async function currentSubscription() {
  if (!pushSupport().supported) return null;
  const reg = await swReady();
  return reg ? reg.pushManager.getSubscription() : null;
}

/** true, wenn dieses Gerät angemeldet und beim Server bekannt ist. */
export async function isRegistered() {
  try {
    const sub = await currentSubscription();
    if (!sub || Notification.permission !== 'granted') return false;
    return (await api(`/api/push/status?endpoint=${encodeURIComponent(sub.endpoint)}`)).registered;
  } catch { return false; }
}

export async function enablePush(publicKey) {
  const s = pushSupport();
  if (!s.secure) throw new Error('Benachrichtigungen brauchen eine HTTPS-Verbindung (oder localhost).');
  if (!s.supported) throw new Error('Dieser Browser unterstützt keine Push-Benachrichtigungen.');
  if (s.needsInstall) throw new Error('Füge die App zuerst zum Home-Bildschirm hinzu (Teilen → „Zum Home-Bildschirm“).');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Benachrichtigungen wurden nicht erlaubt. Du kannst das in den Browser- oder Systemeinstellungen ändern.');
  const reg = await swReady();
  if (!reg) throw new Error('Der Service Worker ist nicht aktiv. Lade die Seite neu und versuche es nochmal.');
  let sub = await reg.pushManager.getSubscription();
  const options = { userVisibleOnly: true, applicationServerKey: keyToBytes(publicKey) };
  try {
    sub = sub || await reg.pushManager.subscribe(options);
  } catch {
    // Alte Anmeldung mit anderem Schlüssel: neu anmelden
    await sub?.unsubscribe();
    sub = await reg.pushManager.subscribe(options);
  }
  await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe();
}

export const sendTest = () => api('/api/push/test', { method: 'POST' });
