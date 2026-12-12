import crypto from 'node:crypto';
import { security, persistent } from './store.js';

const SESSION_MINUTES = 30;          // a token lasts 30 min, renewed while you use the app
const SESSION_MAX_HOURS = 8;         // …but never beyond 8 hours from logging on
const MAX_TRIES_PER_DEVICE = 5;      // then locked out (15 min, doubling each further failure)
const MAX_TRIES_GLOBAL = 25;         // failures from anywhere within 15 min → everyone waits
const WINDOW = 15 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 8;

const b64 = (s) => Buffer.from(s).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

// The owner (OWNER_NAME, default Wells) is the only one who can do anything drastic.
export const ownerName = () => (process.env.OWNER_NAME || 'Wells').trim();
export const isOwnerName = (name) => String(name || '').trim().toLowerCase() === ownerName().toLowerCase();
// Optional: OWNER_PASSWORD makes logging on as the owner need its own password.
export const ownerPassword = () => (process.env.OWNER_PASSWORD ?? '').trim() || null;

export function configuredPassword() {
  const p = (process.env.APP_PASSWORD ?? '').trim();
  return p || null;
}

// ---- signing secret: SESSION_SECRET if given, otherwise a random one kept in private storage.
// It is never derived from the password, so a token can't be used to guess the password offline.
let cache = { secret: null, at: 0 };
async function secret() {
  const env = process.env.SESSION_SECRET;
  if (env && env.length >= 32) return env;
  if (cache.secret && Date.now() - cache.at < 5 * 60_000) return cache.secret; // fewer storage reads
  let doc = await security.read();
  if (!doc.secret) {
    doc = await security.mutate((d) => { if (!d.secret) d.secret = crypto.randomBytes(32).toString('hex'); });
  }
  cache = { secret: doc.secret, at: Date.now() };
  return doc.secret;
}

export async function rotateSecret() {
  await security.mutate((d) => { d.secret = crypto.randomBytes(32).toString('hex'); });
  cache = { secret: null, at: 0 };
}

const hmac = async (data) => crypto.createHmac('sha256', await secret()).update(data).digest('base64url');

// claims: { pid, name } — who this session belongs to
export async function issueToken(iat = Date.now(), claims = {}) {
  const exp = Math.min(Date.now() + SESSION_MINUTES * 60e3, iat + SESSION_MAX_HOURS * 3600e3);
  const payload = b64(JSON.stringify({ iat, exp, pid: claims.pid || null, name: claims.name || null, n: crypto.randomBytes(6).toString('hex') }));
  return `${payload}.${await hmac(payload)}`;
}

// Returns the session payload, or null.
export async function session(req) {
  const header = req.headers['authorization'] || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const [payload, sig] = token.split('.');
  if (!payload || !sig || token.length > 400) return null;
  if (!safeEqual(sig, await hmac(payload))) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof p.exp === 'number' && p.exp > Date.now() ? p : null;
  } catch {
    return null;
  }
}

// Sliding renewal: hand back a fresh token once the current one is half used.
export async function renew(sess) {
  if (sess.exp - Date.now() > (SESSION_MINUTES * 60e3) / 2) return null;
  if (Date.now() > sess.iat + SESSION_MAX_HOURS * 3600e3) return null;
  return issueToken(sess.iat, sess);
}

function clientId(req) {
  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '?').split(',')[0].trim();
  return sha('sc-ip:' + ip).toString('hex').slice(0, 24); // never store raw IPs
}

// Checks the password with brute-force protection. Returns { ok, status, error, retryAfter, lastLogon }.
export async function attemptLogin(req, password, nameKey, expected = configuredPassword()) {
  const id = clientId(req);
  const now = Date.now();
  const correct = typeof password === 'string' && password.length <= 200 && safeEqual(password, expected);
  let outcome;

  await security.mutate((d) => {
    d.failures ||= {};
    d.recent = (d.recent || []).filter((t) => now - t < WINDOW);
    for (const [k, f] of Object.entries(d.failures)) if (now - f.last > 24 * 3600e3 && (f.until || 0) < now) delete d.failures[k];

    const f = d.failures[id];
    if (f?.until > now) { outcome = { ok: false, status: 429, retryAfter: f.until - now }; return false; }
    if (d.recent.length >= MAX_TRIES_GLOBAL) {
      outcome = { ok: false, status: 429, retryAfter: d.recent[0] + WINDOW - now };
      return false;
    }

    if (correct) {
      d.logons ||= {};
      outcome = { ok: true, lastLogon: d.logons[nameKey] || null, failedSince: d.failedSinceLogon || 0 };
      delete d.failures[id];
      d.lastLogon = now;
      d.logons[nameKey] = now;
      d.failedSinceLogon = 0;
      return;
    }

    const n = (f?.n || 0) + 1;
    const lock = n >= MAX_TRIES_PER_DEVICE ? Math.min(15 * 60e3 * 2 ** (n - MAX_TRIES_PER_DEVICE), 24 * 3600e3) : 0;
    d.failures[id] = { n, last: now, until: lock ? now + lock : 0 };
    d.recent.push(now);
    d.failedSinceLogon = (d.failedSinceLogon || 0) + 1;
    outcome = lock
      ? { ok: false, status: 429, retryAfter: lock }
      : { ok: false, status: 401, remaining: MAX_TRIES_PER_DEVICE - n };
  });

  return outcome;
}

export { persistent };
