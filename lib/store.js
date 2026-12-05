// Storage: small private JSON files in Vercel Blob (Vercel → Storage → Blob, free on Hobby).
// Every write is conditional on the file's ETag, so two people saving at the same moment
// can never overwrite each other — the loser retries on the fresh copy.
// Without BLOB_READ_WRITE_TOKEN or BLOB_STORE_ID it falls back to in-memory storage (local dev only).

import { get, put, del, BlobPreconditionFailedError, BlobNotFoundError } from '@vercel/blob';

const ACCESS = process.env.BLOB_ACCESS === 'public' ? 'public' : 'private';
const MAX_TX = 2000;

export const persistent = Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID); // token, or a store connected with OIDC

const memFiles = globalThis.__scFiles || (globalThis.__scFiles = new Map());

class Conflict extends Error {}

function doc(path, empty) {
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
    return { data: JSON.parse(await new Response(res.stream).text()), etag: res.blob.etag };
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

// Find a person by name (any case), adding them if new. Returns { person, joined } or { full: true }.
export async function joinPerson(name, newId, now, maxPeople) {
  let result;
  await ledger.mutate((d) => {
    if (!d.config) { result = null; return false; }
    const existing = d.config.people.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existing) { result = { person: existing, joined: false }; return false; }
    if (d.config.people.length >= maxPeople) { result = { full: true }; return false; }
    const person = { id: newId, name };
    d.config.people.push(person);
    d.tx.unshift({ id: newId + 'j', kind: 'join', amount: 0, note: `${name} joined the pot`, by: person.id, at: now, balanceAfter: d.balance });
    result = { person, joined: true };
  });
  return result;
}

export async function reset() {
  await ledger.remove();
}

// ------------------------------------------------------------------ profiles (pictures + colours)
export const profiles = doc('slate-coasters/profiles.json', () => ({}));

// ------------------------------------------------------------------ security
// { secret, failures: { [ipHash]: { n, first, until } }, recent: [ts...], lastLogon, lastFailed }
export const security = doc('slate-coasters/security.json', () => ({ secret: null, failures: {}, recent: [], lastLogon: null }));
