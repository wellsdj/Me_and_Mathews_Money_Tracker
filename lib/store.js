// Storage: one private JSON file in Vercel Blob (Vercel → Storage → Blob, free on Hobby).
// Writes are conditional on the file's ETag, so two people saving at the same moment
// can never overwrite each other — the loser simply retries on the fresh copy.
// Without BLOB_READ_WRITE_TOKEN it falls back to in-memory storage (local dev only).

import { get, put, del, BlobPreconditionFailedError, BlobNotFoundError } from '@vercel/blob';

const PATH = 'slate-coasters/ledger.json';
const MAX_TX = 2000;
const ACCESS = process.env.BLOB_ACCESS === 'public' ? 'public' : 'private';

export const persistent = Boolean(process.env.BLOB_READ_WRITE_TOKEN);

const EMPTY = () => ({ config: null, balance: 0, tx: [] });

// ---- in-memory fallback ----
const mem = globalThis.__scMem || (globalThis.__scMem = { doc: EMPTY(), etag: '0' });

async function read() {
  if (!persistent) return { doc: structuredClone(mem.doc), etag: mem.etag };
  let res;
  try {
    res = await get(PATH, { access: ACCESS, useCache: false });
  } catch (e) {
    if (e instanceof BlobNotFoundError) return { doc: EMPTY(), etag: null };
    throw e;
  }
  if (!res || res.statusCode !== 200) return { doc: EMPTY(), etag: null };
  const text = await new Response(res.stream).text();
  return { doc: JSON.parse(text), etag: res.blob.etag };
}

async function write(doc, etag) {
  if (!persistent) {
    if (etag !== mem.etag) throw new BlobPreconditionFailedError();
    mem.doc = structuredClone(doc);
    mem.etag = String(Number(mem.etag) + 1);
    return;
  }
  await put(PATH, JSON.stringify(doc), {
    access: ACCESS,
    contentType: 'application/json',
    addRandomSuffix: false,
    cacheControlMaxAge: 60,
    // First write must create the file; later writes must match the version we read.
    ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }),
  });
}

// Read → change → conditional write, retrying if someone else saved in between.
async function mutate(fn) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { doc, etag } = await read();
    const result = fn(doc);
    if (result === false) return false;
    try {
      await write(doc, etag);
      return doc;
    } catch (e) {
      const conflict = e instanceof BlobPreconditionFailedError || /already exists/i.test(e?.message || '');
      if (!conflict) throw e;
      await new Promise((r) => setTimeout(r, 80 + Math.random() * 200));
    }
  }
  throw new Error('Too many people saving at once — try again');
}

export async function load(limit = MAX_TX) {
  const { doc } = await read();
  return { config: doc.config, balance: doc.balance, tx: doc.tx.slice(0, limit) };
}

// Create the ledger. Returns false if it already exists.
export async function init(config, startMinor, firstTx) {
  const doc = await mutate((d) => {
    if (d.config) return false;
    d.config = config;
    d.balance = startMinor;
    d.tx = [{ ...firstTx, balanceAfter: startMinor }];
  });
  return Boolean(doc);
}

// Apply a balance change (may be 0 for log-only events). Returns the new balance.
export async function apply(deltaMinor, tx) {
  const doc = await mutate((d) => {
    if (!d.config) return false;
    d.balance += deltaMinor;
    d.tx.unshift({ ...tx, balanceAfter: d.balance });
    if (d.tx.length > MAX_TX) d.tx.length = MAX_TX;
  });
  if (!doc) throw new Error('Not set up yet');
  return doc.balance;
}

export async function saveConfig(config) {
  await mutate((d) => { d.config = config; });
}

export async function reset() {
  if (!persistent) { mem.doc = EMPTY(); mem.etag = String(Number(mem.etag) + 1); return; }
  await del(PATH);
}
