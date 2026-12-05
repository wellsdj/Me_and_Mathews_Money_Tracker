import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, toMinor } from '../public/calc.js';

test('BODMAS', () => {
  assert.equal(evaluate('2+3*4'), 14);
  assert.equal(evaluate('(2+3)*4'), 20);
  assert.equal(evaluate('10-4-3'), 3);
  assert.equal(evaluate('100/10/2'), 5);
  assert.equal(evaluate('2^3^2'), 512);
  assert.equal(evaluate('-2^2'), -4);
  assert.equal(evaluate('2(3+4)'), 14);
  assert.equal(evaluate('50% * 200'), 100);
  assert.equal(evaluate('1,000 + 5'), 1005);
  assert.equal(evaluate('6 ÷ 2 × (1 + 2)'), 9);
  assert.equal(evaluate('5 × −2'), -10);
  assert.equal(evaluate('20 x 50 + 1000'), 2000);
});
test('minor units', () => {
  assert.equal(toMinor('0.1+0.2'), 30);
  assert.equal(toMinor('10/3'), 333);
});
test('errors', () => {
  for (const s of ['', '2+', '(2', '2)', '1/0', 'abc', '1..2', 'process.exit()']) {
    assert.throws(() => evaluate(s), s);
  }
});
