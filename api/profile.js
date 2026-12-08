// Profile pictures and their colours. GET: everyone's. POST: set your own.
import { readJson, send } from '../lib/http.js';
import { session, renew } from '../lib/auth.js';
import { profiles } from '../lib/store.js';

const MAX_AVATAR = 80 * 1024; // the browser shrinks pictures to ~10–30 KB before upload

export default async function handler(req, res) {
  try {
    const sess = await session(req);
    if (!sess) return send(res, 401, { error: 'Your session has ended. Please log on again.' });
    const fresh = await renew(sess);
    if (fresh) res.setHeader('X-Session-Token', fresh);

    if (req.method === 'GET') return send(res, 200, { profiles: await profiles.read() });
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
    if (!sess.pid) return send(res, 409, { error: 'Open the pot first' });

    const { avatar, color, text, remove } = await readJson(req);
    if (remove) {
      await profiles.remove(sess.pid);
      const all = await profiles.read(); delete all[sess.pid]; // listing can lag a moment behind
      return send(res, 200, { profiles: all });
    }
    if (typeof avatar !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar) || avatar.length > MAX_AVATAR) {
      return send(res, 400, { error: 'That picture could not be used. Try a JPEG or PNG photo.' });
    }
    if (!/^#[0-9a-f]{6}$/i.test(color || '') || !['light', 'dark'].includes(text)) {
      return send(res, 400, { error: 'Bad colour' });
    }
    const mine = { avatar, color, text, at: Date.now() };
    await profiles.set(sess.pid, mine);
    return send(res, 200, { profiles: { ...(await profiles.read()), [sess.pid]: mine } });
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: 'Something went wrong on the server' });
  }
}
