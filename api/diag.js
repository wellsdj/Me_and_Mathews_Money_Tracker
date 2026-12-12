// TEMPORARY diagnostics for Blob consistency. Removed right after use.
import { doc } from '../lib/store.js';
const KEY = 'c7c91ac79802df2602c297e43f490831';
export default async function handler(req, res) {
  if (!String(req.url).includes(KEY)) { res.statusCode = 404; return res.end(); }
  const out = {};
  try {
    const t = doc('slate-coasters/diag/big.json', () => ({ n: 0, pad: 'x'.repeat(4000) }));
    for (let i = 0; i < 4; i++) out['mutate' + i] = (await t.mutate((d) => { d.n++; })).n;
    out.parallel = (await Promise.all([1, 2, 3].map(() => t.mutate((d) => { d.n++; })))).map((d) => d.n);
    out.final = (await t.read()).n;
    await t.remove();
  } catch (e) { out.error = e.message; }
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out));
}
