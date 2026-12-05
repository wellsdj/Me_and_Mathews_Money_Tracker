import { readJson, send } from '../lib/http.js';
import { attemptLogin, configuredPassword, issueToken, MIN_PASSWORD_LENGTH } from '../lib/auth.js';

const mins = (ms) => Math.max(1, Math.ceil(ms / 60000));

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

    const { password } = await readJson(req);
    const r = await attemptLogin(req, password);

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

    return send(res, 200, { token: await issueToken(), lastLogon: r.lastLogon, failedSince: r.failedSince });
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: 'We could not log you on just now. Please try again.' });
  }
}
