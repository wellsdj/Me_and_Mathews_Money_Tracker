// Storage: small private JSON files in Vercel Blob (Vercel → Storage → Blob, free on Hobby).
// Every write is conditional on the file's ETag, so two people saving at the same moment
// can never overwrite each other — the loser retries on the fresh copy.
// Without BLOB_READ_WRITE_TOKEN or BLOB_STORE_ID it falls back to in-memory storage (local dev only).

import { get, put, del, list, BlobPreconditionFailedError, BlobNotFoundError } from '@vercel/blob';

const ACCESS = process.env.BLOB_ACCESS === 'public' ? 'public' : 'private';
const MAX_TX = 2000;

export const persistent = Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID); // token, or a store connected with OIDC

const memFiles = globalThis.__scFiles || (globalThis.__scFiles = new Map());

class Conflict extends Error {}

export function doc(path, empty) {
  async function read() {
    if (!persistent) {
      const f = memFiles.get(path);
      return f ? { data: structuredClone(f.data), etag: f.etag } : { data: empty(), etag: null };
    }
    let res;
    try {
      res = await get(path, { access: ACCESS, useCache: false });
    } catch (e) {
      if (e instanceof BlobNotFoundError) return { data: empty(), etag: null };
      throw e;
    }
    if (!res || res.statusCode !== 200) return { data: empty(), etag: null };
    // Downloads over ~1 KB come back compressed with a weak ETag (W/"..."), which a conditional
    // write never matches. The hash inside is the same, so strip the W/ to compare like with like.
    return { data: JSON.parse(await new Response(res.stream).text()), etag: String(res.blob.etag || '').replace(/^W\//, '') || null };
  }

  async function write(data, etag) {
    if (!persistent) {
      const cur = memFiles.get(path);
      if ((cur?.etag ?? null) !== etag) throw new Conflict();
      memFiles.set(path, { data: structuredClone(data), etag: String(Math.random()) });
      return;
    }
    try {
      await put(path, JSON.stringify(data), {
        access: ACCESS,
        contentType: 'application/json',
        addRandomSuffix: false,
        cacheControlMaxAge: 60,
        ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }),
      });
    } catch (e) {
      if (e instanceof BlobPreconditionFailedError || /already exists/i.test(e?.message || '')) throw new Conflict();
      throw e;
    }
  }

  // Read → change → conditional write, retrying if someone else saved in between.
  // fn may return false to abort without writing.
  async function mutate(fn) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const { data, etag } = await read();
      if (fn(data) === false) return null;
      try {
        await write(data, etag);
        return data;
      } catch (e) {
        if (!(e instanceof Conflict)) throw e;
        await new Promise((r) => setTimeout(r, 60 + Math.random() * 200));
      }
    }
    throw new Error('Busy — please try again');
  }

  async function remove() {
    if (!persistent) { memFiles.delete(path); return; }
    await del(path);
  }

  return { read: async () => (await read()).data, mutate, remove };
}

// ------------------------------------------------------------------ ledger
const ledger = doc('slate-coasters/ledger.json', () => ({ config: null, balance: 0, tx: [] }));

export async function load(limit = MAX_TX) {
  const d = await ledger.read();
  return { config: d.config, balance: d.balance, tx: d.tx.slice(0, limit) };
}

export async function init(config, startMinor, firstTx) {
  const d = await ledger.mutate((d) => {
    if (d.config) return false;
    d.config = config;
    d.balance = startMinor;
    d.tx = [{ ...firstTx, balanceAfter: startMinor }];
  });
  return Boolean(d);
}

export async function apply(deltaMinor, tx) {
  const d = await ledger.mutate((d) => {
    if (!d.config) return false;
    d.balance += deltaMinor;
    d.tx.unshift({ ...tx, balanceAfter: d.balance });
    if (d.tx.length > MAX_TX) d.tx.length = MAX_TX;
  });
  if (!d) throw new Error('Not set up yet');
  return d.balance;
}

export async function updateConfig(fn) {
  await ledger.mutate((d) => { if (!d.config) return false; d.config = fn(d.config); });
}

// Names match ignoring case, spaces and punctuation: "mathew", "Mathew " and "MATHEW" are one person.
export const nameKey = (n) => String(n || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');

// Find a person by name, or add them if allowNew. Records when they last logged on.
// Returns { person, joined }, { unknown: true, names } (new name, not allowed yet), { full: true }, or null (no pot yet).
export async function joinPerson(name, newId, now, maxPeople, allowNew = true) {
  let result;
  await ledger.mutate((d) => {
    if (!d.config) { result = null; return false; }
    const existing = d.config.people.find((p) => nameKey(p.name) === nameKey(name));
    if (existing) { existing.seen = now; result = { person: existing, joined: false }; return; }
    if (!allowNew) { result = { unknown: true, names: d.config.people.map((p) => p.name) }; return false; }
    if (d.config.people.length >= maxPeople) { result = { full: true }; return false; }
    const person = { id: newId, name, seen: now };
    d.config.people.push(person);
    d.tx.unshift({ id: newId + 'j', kind: 'join', amount: 0, note: `${name} joined the pot`, by: person.id, at: now, balanceAfter: d.balance });
    result = { person, joined: true };
  });
  return result;
}

// Fold a duplicate person into another: their transactions are re-labelled, the balance is untouched.
export async function mergePeople(fromId, intoId) {
  let ok = false;
  await ledger.mutate((d) => {
    if (!d.config) return false;
    const from = d.config.people.find((p) => p.id === fromId);
    const into = d.config.people.find((p) => p.id === intoId);
    if (!from || !into || from === into) return false;
    for (const t of d.tx) {
      if (t.by === fromId) t.by = intoId;
      if (t.target === fromId) t.target = intoId;
    }
    d.tx = d.tx.filter((t) => !(t.kind === 'join' && t.by === intoId && t.id === fromId + 'j'));
    if (d.config.host === fromId) d.config.host = intoId;
    into.seen = Math.max(into.seen || 0, from.seen || 0) || undefined;
    d.config.people = d.config.people.filter((p) => p.id !== fromId);
    ok = true;
  });
  return ok;
}

export async function reset() {
  await ledger.remove();
}

// ------------------------------------------------------------------ profiles (pictures + colours)
// One file per person, so two people saving pictures at once never get in each other's way.
const PROFILE_DIR = 'slate-coasters/profiles/';
const legacyProfiles = doc('slate-coasters/profiles.json', () => ({})); // older single-file format, still read

async function readBlobJson(pathname) {
  const res = await get(pathname, { access: ACCESS, useCache: false }).catch((e) => { if (e instanceof BlobNotFoundError) return null; throw e; });
  if (!res || res.statusCode !== 200) return null;
  return JSON.parse(await new Response(res.stream).text());
}

export const profiles = {
  async read() {
    if (!persistent) {
      const out = { ...(await legacyProfiles.read()) };
      for (const [k, f] of memFiles) if (k.startsWith(PROFILE_DIR)) out[k.slice(PROFILE_DIR.length, -5)] = structuredClone(f.data);
      return out;
    }
    const out = { ...(await legacyProfiles.read().catch(() => ({}))) };
    let cursor;
    const paths = [];
    do {
      const page = await list({ prefix: PROFILE_DIR, cursor, limit: 100 });
      paths.push(...page.blobs.map((b) => b.pathname));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    const files = await Promise.all(paths.map((p) => readBlobJson(p).catch(() => null)));
    paths.forEach((p, i) => { if (files[i]) out[p.slice(PROFILE_DIR.length, -5)] = files[i]; });
    return out;
  },
  async set(pid, data) {
    const path = `${PROFILE_DIR}${pid}.json`;
    if (!persistent) { memFiles.set(path, { data: structuredClone(data), etag: String(Math.random()) }); return; }
    await put(path, JSON.stringify(data), { access: ACCESS, contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 });
  },
  async remove(pid) {
    const path = `${PROFILE_DIR}${pid}.json`;
    if (!persistent) memFiles.delete(path); else await del(path).catch(() => {});
    const legacy = await legacyProfiles.read().catch(() => ({}));
    if (legacy[pid]) await legacyProfiles.mutate((d) => { delete d[pid]; }).catch(() => {});
  },
};

// ------------------------------------------------------------------ security
// { secret, failures: { [ipHash]: { n, first, until } }, recent: [ts...], lastLogon, lastFailed }
export const security = doc('slate-coasters/security.json', () => ({ secret: null, failures: {}, recent: [], lastLogon: null }));
