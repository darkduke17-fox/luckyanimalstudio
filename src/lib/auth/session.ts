export const SESSION_COOKIE = 'las_admin_session';
const MAX_AGE = 86_400;
const encoder = new TextEncoder();

function importKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function base64url(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function passwordMatches(input: string, password: string, secret: string): Promise<boolean> {
  const key = await importKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode('password:' + password));
  return crypto.subtle.verify('HMAC', key, signature, encoder.encode('password:' + input));
}

export async function createSession(secret: string, now = Date.now()): Promise<string> {
  const expiry = String(now + MAX_AGE * 1000);
  const signature = await crypto.subtle.sign('HMAC', await importKey(secret), encoder.encode(expiry));
  return expiry + '.' + base64url(signature);
}

export async function hasValidSession(cookie: string | null, secret: string | undefined, now = Date.now()): Promise<boolean> {
  if (!cookie || !secret) return false;
  const name = SESSION_COOKIE + '=';
  const value = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(name))?.slice(name.length);
  if (!value || !/^\d{1,16}\.[A-Za-z0-9_-]{43}$/.test(value)) return false;
  const separator = value.indexOf('.');
  const expiry = value.slice(0, separator);
  const expirationTime = Number(expiry);
  if (!Number.isSafeInteger(expirationTime) || expirationTime <= now || expirationTime > now + MAX_AGE * 1000) return false;
  const encoded = value.slice(separator + 1);
  const bytes = Uint8Array.from(atob(encoded.replaceAll('-', '+').replaceAll('_', '/') + '='), (c) => c.charCodeAt(0));
  if (base64url(bytes.buffer) !== encoded) return false;
  return crypto.subtle.verify('HMAC', await importKey(secret), bytes, encoder.encode(expiry));
}

export function sessionCookie(request: Request, value: string): string {
  const hostname = new URL(request.url).hostname;
  const secure = hostname !== 'localhost' && hostname !== '127.0.0.1';
  return SESSION_COOKIE + '=' + value + '; HttpOnly; Path=/; SameSite=Lax; Max-Age='
    + (value ? MAX_AGE : 0) + (secure ? '; Secure' : '');
}
