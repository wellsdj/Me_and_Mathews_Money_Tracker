// TEMPORARY diagnostics for Blob consistency. Removed right after use.
import { get, put, head, del } from '@vercel/blob';
const KEY = 'c7c91ac79802df2602c297e43f490831';
const P = 'slate-coasters/diag/test.json';
const opts = { access: 'private' };
async function rd(path) {
  const r = await get(path, { ...opts, useCache: false });
  if (!r) return { missing: true };
  return { etag: r.blob.etag, body: await new Response(r.stream).text() };
}
async function hd(path) { try { const h = await head(path); return h.etag; } catch (e) { return 'ERR ' + e.message; } }
const tryPut = async (body, o) => { try { const r = await put(P, body, { ...opts, contentType: 'application/json', addRandomSuffix: false, ...o }); return 'ok ' + r.etag; } catch (e) { return 'FAIL ' + e.constructor.name + ': ' + e.message; } };
export default async function handler(req, res) {
  if (!String(req.url).includes(KEY)) { res.statusCode = 404; return res.end(); }
  const out = {};
  try {
    out.put1 = await tryPut('{"v":1}', { allowOverwrite: true, cacheControlMaxAge: 60 });
    out.read1 = await rd(P); out.head1 = await hd(P);
    out.put2_getEtag = await tryPut('{"v":2}', { allowOverwrite: true, ifMatch: out.read1.etag, cacheControlMaxAge: 60 });
    out.read2 = await rd(P); out.head2 = await hd(P);
    out.put3_headEtag = await tryPut('{"v":3}', { allowOverwrite: true, ifMatch: out.head2, cacheControlMaxAge: 60 });
    out.read3 = await rd(P); out.head3 = await hd(P);
    out.createOnly = await tryPut('{"v":4}', { allowOverwrite: false });
    await del(P).catch(() => {});
    for (const f of ['ledger', 'security', 'profiles']) {
      const r = await rd('slate-coasters/' + f + '.json');
      out[f] = { getEtag: r.etag, headEtag: await hd('slate-coasters/' + f + '.json'), size: r.body?.length };
      if (f === 'ledger' && r.body) { const d = JSON.parse(r.body); out.ledgerInfo = { people: d.config?.people?.map((p) => p.name), host: d.config?.host && d.config.people.find((p) => p.id === d.config.host)?.name, tx: d.tx.length, balance: d.balance }; }
    }
  } catch (e) { out.error = e.stack; }
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out, null, 1));
}
