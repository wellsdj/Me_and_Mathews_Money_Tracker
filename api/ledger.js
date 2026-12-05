import crypto from 'node:crypto';
import { readJson, send } from '../lib/http.js';
import { session, renew, rotateSecret } from '../lib/auth.js';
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

async function state() {
  const { config, balance, tx } = await store.load();
  return { configured: Boolean(config), config, balance, tx, currency: currency(), persistent: store.persistent };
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

    if (req.method === 'GET') return send(res, 200, await state());
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });

    const body = await readJson(req);
    const action = body.action;
    const now = Date.now();

    if (action === 'setup') {
      const names = (Array.isArray(body.people) ? body.people : []).map((n) => clean(n, 24)).filter(Boolean);
      if (names.length < 1) return send(res, 400, { error: 'Add at least one person' });
      if (names.length > MAX_PEOPLE) return send(res, 400, { error: `Max ${MAX_PEOPLE} people` });
      let start;
      try { start = toMinor(body.start); } catch (e) { return send(res, 400, { error: `Starting amount: ${e.message}` }); }
      if (start < 0) return send(res, 400, { error: "Starting amount can't be negative" });
      const people = names.map((name) => ({ id: id(), name }));
      const hostIdx = Number.isInteger(body.host) && people[body.host] ? body.host : 0;
      const config = { people, host: people[hostIdx].id, start, createdAt: now };
      const ok = await store.init(config, start, {
        id: id(), kind: 'start', amount: start, expr: clean(body.start, 200), note: 'Opening balance',
        by: people[hostIdx].id, at: now,
      });
      if (!ok) return send(res, 409, { error: 'Already set up' });
      return send(res, 200, await state());
    }

    const { config } = await store.load(1);
    if (!config) return send(res, 409, { error: 'Not set up yet' });
    const by = personIn(config, body.by);
    if (!by) return send(res, 400, { error: 'Pick who you are first' });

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
      return send(res, 200, await state());
    }

    if (action === 'host') {
      const host = personIn(config, body.host);
      if (!host) return send(res, 400, { error: 'Unknown person' });
      if (config.host === host.id) return send(res, 200, await state());
      if (config.host !== by.id) return send(res, 403, { error: 'Only the current host can hand over hosting' });
      await store.updateConfig((c) => ({ ...c, host: host.id }));
      await store.apply(0, { id: id(), kind: 'host', amount: 0, note: `${host.name} is now the host`, target: host.id, by: by.id, at: now });
      return send(res, 200, await state());
    }

    if (action === 'people') {
      const incoming = Array.isArray(body.people) ? body.people : [];
      const people = [];
      for (const p of incoming.slice(0, MAX_PEOPLE)) {
        const name = clean(p?.name, 24);
        if (!name) continue;
        const existing = p?.id && personIn(config, p.id);
        people.push({ id: existing ? existing.id : id(), name });
      }
      if (!people.some((p) => p.id === config.host)) return send(res, 400, { error: "You can't remove the host" });
      if (config.host !== by.id) return send(res, 403, { error: 'Only the host can edit people' });
      await store.updateConfig((c) => ({ ...c, people }));
      return send(res, 200, await state());
    }

    if (action === 'logoffAll') {
      if (config.host !== by.id) return send(res, 403, { error: 'Only the host can log off all devices' });
      await rotateSecret();
      return send(res, 200, { ok: true });
    }

    if (action === 'reset') {
      if (config.host !== by.id) return send(res, 403, { error: 'Only the host can reset' });
      if (body.confirm !== 'RESET') return send(res, 400, { error: 'Type RESET to confirm' });
      await store.reset();
      return send(res, 200, await state());
    }

    return send(res, 400, { error: 'Unknown action' });
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: 'Something went wrong on the server' });
  }
}
