import crypto from 'node:crypto';
import { readJson, send } from '../lib/http.js';
import { attemptLogin, configuredPassword, issueToken, MIN_PASSWORD_LENGTH, isOwnerName, ownerPassword } from '../lib/auth.js';
import * as store from '../lib/store.js';

const MAX_PEOPLE = 8;
const mins = (ms) => Math.max(1, Math.ceil(ms / 60000));
const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 24);

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  try {
    const pw = configuredPassword();
    if (!pw) {
      return send(res, 503, {
        error: 'This service is not set up yet: APP_PASSWORD is missing on the server. Add it in Vercel (Settings → Environment Variables, Production) and redeploy.',
      });
    }
    if (pw.length < MIN_PASSWORD_LENGTH) {
      return send(res, 503, { error: `APP_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters. Change it in Vercel and redeploy.` });
    }

    // On Vercel each API route runs in its own instance, so without shared storage the
    // signing key and the pot itself would differ between them and every log on would fail.
    if (process.env.VERCEL && !store.persistent) {
      return send(res, 503, {
        error: 'Storage is not connected. In Vercel, open Storage, create a Blob store, connect it to this project, then redeploy.',
      });
    }

    const body = await readJson(req);
    const name = cleanName(body.name);
    if (!name) return send(res, 400, { error: 'Enter your name.' });
    if (!/^[\p{L}\p{N}][\p{L}\p{N} .'\-]*$/u.test(name)) return send(res, 400, { error: 'Names can only use letters, numbers, spaces, apostrophes and hyphens.' });

    const expected = isOwnerName(name) && ownerPassword() ? ownerPassword() : pw;
    const r = await attemptLogin(req, body.password, name.toLowerCase(), expected);
    if (!r.ok) {
      await new Promise((ok) => setTimeout(ok, 700 + Math.random() * 400)); // slow down guessing
      if (r.status === 429) {
        return send(res, 429, { error: `Too many incorrect attempts. For your security, logging on is locked for ${mins(r.retryAfter)} minute${mins(r.retryAfter) === 1 ? '' : 's'}.` });
      }
      return send(res, 401, {
        error: r.remaining <= 2
          ? `The password is incorrect. ${r.remaining} attempt${r.remaining === 1 ? '' : 's'} left before logging on is locked.`
          : 'The password is incorrect. Please try again.',
      });
    }

    // Password is right: work out who this is from their name.
    let person = null, joined = false;
    // a brand-new name typed all in lower case gets capitalised: "mathew" -> "Mathew"
    const display = name === name.toLowerCase() ? name.replace(/(^|[\s'-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : name;
    const j = await store.joinPerson(display, crypto.randomBytes(6).toString('hex'), Date.now(), MAX_PEOPLE, body.join === true);
    if (j?.full) return send(res, 403, { error: `This pot already has ${MAX_PEOPLE} people. Ask Wells to remove someone first.` });
    // A name we haven't seen: check they aren't already in the pot under a slightly different spelling.
    if (j?.unknown) return send(res, 200, { needsJoin: true, name: display, people: j.names });
    if (j) ({ person, joined } = j);

    const claims = person ? { pid: person.id, name: person.name } : { pid: null, name: display }; // no pid yet: pot not set up
    return send(res, 200, {
      token: await issueToken(Date.now(), claims),
      me: claims.pid, name: claims.name, joined,
      lastLogon: r.lastLogon, failedSince: r.failedSince,
    });
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: 'We could not log you on just now. Please try again.' });
  }
}
