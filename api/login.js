import { readJson, send } from '../lib/http.js';
import { issueToken, passwordMatches } from '../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  if (!process.env.APP_PASSWORD) {
    return send(res, 500, { error: 'APP_PASSWORD environment variable is not set on the server.' });
  }
  const { password } = await readJson(req);
  if (!passwordMatches(password)) {
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return send(res, 401, { error: 'Wrong password' });
  }
  return send(res, 200, { token: issueToken() });
}
