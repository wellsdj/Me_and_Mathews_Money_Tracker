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

test('names match whatever the case or spacing, and new names need a yes', async () => {
  await store.reset();
  await store.init({ people: [{ id: 'w', name: 'Wells' }], host: 'w', start: 0 }, 0, { id: 's', kind: 'start', amount: 0, by: 'w' });
  assert.equal((await store.joinPerson(' WELLS', 'x', 1, 8)).person.id, 'w');
  const unknown = await store.joinPerson('Mathew', 'm', 2, 8, false);
  assert.deepEqual(unknown, { unknown: true, names: ['Wells'] });
  assert.equal((await store.joinPerson('Mathew', 'm', 3, 8, true)).joined, true);
  assert.equal((await store.joinPerson('mathew', 'z', 4, 8, true)).person.id, 'm');
  assert.equal((await store.load()).config.people.length, 2);
});

test('merging two people keeps the balance and moves their payments', async () => {
  await store.reset();
  await store.init({ people: [{ id: 'w', name: 'Wells' }, { id: 'm', name: 'Mathew' }, { id: 'd', name: 'Matt' }], host: 'w', start: 500 }, 500, { id: 's', kind: 'start', amount: 500, by: 'w' });
  await store.apply(200, { id: 'a', kind: 'in', amount: 200, by: 'd' });
  await store.apply(-50, { id: 'b', kind: 'out', amount: 50, by: 'm' });
  assert.equal(await store.mergePeople('d', 'm'), true);
  const { balance, tx, config } = await store.load();
  assert.equal(balance, 650);
  assert.deepEqual(config.people.map((p) => p.id), ['w', 'm']);
  assert.equal(tx.find((t) => t.id === 'a').by, 'm');
});
