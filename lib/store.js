// Storage: Upstash Redis over its REST API (what Vercel's Storage → Upstash integration provides).
// Falls back to in-memory storage when no Redis env vars are present (local dev only —
// on Vercel that would NOT persist, so the API reports it).

const K = { config: 'sc:config', balance: 'sc:balance', tx: 'sc:tx' };
const MAX_TX = 2000;

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export const persistent = Boolean(REDIS_URL && REDIS_TOKEN);

// Atomically move the balance and log the transaction with the resulting balance.
const APPLY_LUA = `
local b = redis.call('INCRBY', KEYS[1], ARGV[1])
local tx = string.gsub(ARGV[2], '"__BAL__"', tostring(b))
redis.call('LPUSH', KEYS[2], tx)
redis.call('LTRIM', KEYS[2], 0, ${MAX_TX - 1})
return b
`;

async function redis(path, body) {
  const r = await fetch(REDIS_URL.replace(/\/$/, '') + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok || data.error) throw new Error(`Redis: ${data.error || r.status}`);
  return data;
}
const cmd = async (...args) => (await redis('', args)).result;
const pipeline = async (cmds) => (await redis('/pipeline', cmds)).map((x) => {
  if (x.error) throw new Error(`Redis: ${x.error}`);
  return x.result;
});

// ---- in-memory fallback ----
const mem = globalThis.__scMem || (globalThis.__scMem = { config: null, balance: 0, tx: [] });

export async function load(limit = 300) {
  if (!persistent) {
    return { config: mem.config, balance: mem.balance, tx: mem.tx.slice(0, limit) };
  }
  const [config, balance, tx] = await pipeline([
    ['GET', K.config],
    ['GET', K.balance],
    ['LRANGE', K.tx, 0, limit - 1],
  ]);
  return {
    config: config ? JSON.parse(config) : null,
    balance: Number(balance || 0),
    tx: (tx || []).map((s) => JSON.parse(s)),
  };
}

// Create the ledger. Returns false if it already exists.
export async function init(config, startMinor, firstTx) {
  if (!persistent) {
    if (mem.config) return false;
    mem.config = config;
    mem.balance = startMinor;
    mem.tx = [{ ...firstTx, balanceAfter: startMinor }];
    return true;
  }
  const ok = await cmd('SET', K.config, JSON.stringify(config), 'NX');
  if (!ok) return false;
  await pipeline([
    ['SET', K.balance, String(startMinor)],
    ['DEL', K.tx],
    ['LPUSH', K.tx, JSON.stringify({ ...firstTx, balanceAfter: startMinor })],
  ]);
  return true;
}

// Apply a balance change (may be 0 for log-only events). Returns the new balance.
export async function apply(deltaMinor, tx) {
  if (!persistent) {
    mem.balance += deltaMinor;
    mem.tx.unshift({ ...tx, balanceAfter: mem.balance });
    mem.tx.length = Math.min(mem.tx.length, MAX_TX);
    return mem.balance;
  }
  const template = JSON.stringify({ ...tx, balanceAfter: '__BAL__' });
  const b = await cmd('EVAL', APPLY_LUA, 2, K.balance, K.tx, String(deltaMinor), template);
  return Number(b);
}

export async function saveConfig(config) {
  if (!persistent) { mem.config = config; return; }
  await cmd('SET', K.config, JSON.stringify(config));
}

export async function reset() {
  if (!persistent) { mem.config = null; mem.balance = 0; mem.tx = []; return; }
  await cmd('DEL', K.config, K.balance, K.tx);
}
