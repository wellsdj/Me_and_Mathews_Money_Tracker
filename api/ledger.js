import crypto from 'node:crypto';
import { readJson, send } from '../lib/http.js';
import { session, renew, rotateSecret, issueToken, isOwnerName } from '../lib/auth.js';
import * as store from '../lib/store.js';
import { toMinor, CalcError } from '../public/calc.js';

const MAX_PEOPLE = 8;
const id = () => crypto.randomBytes(6).toString('hex');
const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function currency() {
  return {
    name: process.env.CURRENCY_NAME || 'Slate Coasters',
    symbol: process.env.CURRENCY_SYMBOL || 'S',
  };
}

async function state(sess) {
  const { config, balance, tx } = await store.load();
  const me = config && sess?.pid && config.people.some((p) => p.id === sess.pid) ? sess.pid : null;
  const owner = Boolean(me) && isOwnerName(config.people.find((p) => p.id === me).name);
  return { configured: Boolean(config), config, balance, tx, me, owner, currency: currency(), persistent: store.persistent };
}

function personIn(config, pid) {
  return config.people.find((p) => p.id === pid) || null;
}

export default async function handler(req, res) {
  try {
    const sess = await session(req);
    if (!sess) return send(res, 401, { error: 'Your session has ended. Please log on again.' });
    const fresh = await renew(sess);
    if (fresh) res.setHeader('X-Session-Token', fresh);

    if (req.method === 'GET') return send(res, 200, await state(sess));
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });

    const body = await readJson(req);
    const action = body.action;
    const now = Date.now();

    if (action === 'setup') {
      // The pot is opened by whoever logs on first; they become the host.
      const name = clean(sess.name, 24);
      if (!name) return send(res, 400, { error: 'Log on again with your name' });
      let start;
      try { start = toMinor(body.start); } catch (e) { return send(res, 400, { error: `Check the opening balance: ${e.message.toLowerCase()}` }); }
      if (start < 0) return send(res, 400, { error: "The opening balance can't be negative" });
      const person = { id: id(), name };
      const config = { people: [person], host: person.id, start, createdAt: now };
      const ok = await store.init(config, start, {
        id: id(), kind: 'start', amount: start, expr: clean(body.start, 200), note: 'Opening balance', by: person.id, at: now,
      });
      let me = person;
      if (!ok) { // someone else opened it a moment ago: join theirs instead
        const j = await store.joinPerson(name, id(), now, MAX_PEOPLE);
        if (!j || j.full) return send(res, 409, { error: 'The pot was just opened by someone else and is full' });
        me = j.person;
      }
      const claims = { pid: me.id, name: me.name };
      const token = await issueToken(sess.iat, claims);
      res.setHeader('X-Session-Token', token);
      return send(res, 200, await state(claims));
    }

    const { config } = await store.load(1);
    if (!config) return send(res, 409, { error: 'Not set up yet' });
    const by = personIn(config, sess.pid);
    if (!by) return send(res, 403, { error: "You're not part of this pot any more. Log off and log on again." });

    if (action === 'tx') {
      const type = body.type === 'out' ? 'out' : body.type === 'in' ? 'in' : null;
      if (!type) return send(res, 400, { error: 'Bad type' });
      let minor;
      try { minor = toMinor(body.expr); } catch (e) {
        if (e instanceof CalcError) return send(res, 400, { error: e.message });
        throw e;
      }
      if (minor <= 0) return send(res, 400, { error: 'Amount must be more than zero' });
      const delta = type === 'in' ? minor : -minor;
      await store.apply(delta, {
        id: id(), kind: type, amount: delta, expr: clean(body.expr, 200), note: clean(body.note, 60), by: by.id, at: now,
      });
      return send(res, 200, await state(sess));
    }

    if (action === 'host') {
      const host = personIn(config, body.host);
      if (!host) return send(res, 400, { error: 'Unknown person' });
      if (config.host === host.id) return send(res, 200, await state(sess));
      if (!isOwnerName(by.name)) return send(res, 403, { error: 'Only Wells can change the host' });
      await store.updateConfig((c) => ({ ...c, host: host.id }));
      await store.apply(0, { id: id(), kind: 'host', amount: 0, note: `${host.name} is now the host`, target: host.id, by: by.id, at: now });
      return send(res, 200, await state(sess));
    }

    if (action === 'people') {
      const incoming = Array.isArray(body.people) ? body.people : [];
      const people = [];
      for (const p of incoming.slice(0, MAX_PEOPLE)) {
        const name = clean(p?.name, 24);
        if (!name) continue;
        const existing = p?.id && personIn(config, p.id);
        people.push(existing ? { ...existing, name } : { id: id(), name });
      }
      const keys = people.map((p) => store.nameKey(p.name));
      if (new Set(keys).size !== keys.length) return send(res, 400, { error: 'Two people have the same name. Use Merge to combine them instead.' });
      const meAfter = people.find((p) => p.id === by.id);
      if (!meAfter || !isOwnerName(meAfter.name)) return send(res, 400, { error: "You can't rename or remove yourself" });
      if (!people.some((p) => p.id === config.host)) return send(res, 400, { error: "You can't remove the host" });
      if (!isOwnerName(by.name)) return send(res, 403, { error: 'Only Wells can edit people' });
      await store.updateConfig((c) => ({ ...c, people }));
      return send(res, 200, await state(sess));
    }

    if (action === 'merge') {
      if (!isOwnerName(by.name)) return send(res, 403, { error: 'Only Wells can merge people' });
      const from = personIn(config, body.from), into = personIn(config, body.into);
      if (!from || !into || from.id === into.id) return send(res, 400, { error: 'Choose two different people' });
      if (from.id === by.id) return send(res, 400, { error: "You can't merge yourself into someone else" });
      await store.mergePeople(from.id, into.id);
      const pics = await store.profiles.read().catch(() => ({}));
      if (pics[from.id]) {
        if (!pics[into.id]) await store.profiles.set(into.id, pics[from.id]);
        await store.profiles.remove(from.id);
      }
      return send(res, 200, await state(sess));
    }

    if (action === 'logoffAll') {
      if (!isOwnerName(by.name)) return send(res, 403, { error: 'Only Wells can log off all devices' });
      await rotateSecret();
      return send(res, 200, { ok: true });
    }

    if (action === 'reset') {
      if (!isOwnerName(by.name)) return send(res, 403, { error: 'Only Wells can close the pot' });
      if (body.confirm !== 'RESET') return send(res, 400, { error: 'Type RESET to confirm' });
      await store.reset();
      return send(res, 200, await state(sess));
    }

    return send(res, 400, { error: 'Unknown action' });
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: 'Something went wrong on the server' });
  }
}
