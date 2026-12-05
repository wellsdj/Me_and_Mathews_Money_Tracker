import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../lib/store.js';

test('concurrent saves never lose a transaction', async () => {
  await store.reset();
  assert.equal(await store.init({ people: [], host: 'a', start: 0 }, 1000, { id: 's', kind: 'start', amount: 1000 }), true);
  assert.equal(await store.init({ people: [], host: 'a', start: 0 }, 5, { id: 's2' }), false);
  await Promise.all(Array.from({ length: 20 }, (_, i) => store.apply(100, { id: 't' + i, kind: 'in', amount: 100 })));
  const { balance, tx } = await store.load();
  assert.equal(balance, 3000);
  assert.equal(tx.length, 21);
  assert.deepEqual(tx.map((t) => t.balanceAfter).sort((a, b) => a - b).slice(-1), [3000]);
});
