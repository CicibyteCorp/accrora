import { test } from 'node:test';
import assert from 'node:assert/strict';
import { difference, signedAmount, splitAmount } from '../lib/amount.ts';

test('a debit stays positive and a credit becomes negative', () => {
  assert.equal(signedAmount('12.50', ''), '12.50');
  assert.equal(signedAmount('', '12,50'), '-12.50');
});

test('exactly one side must be filled with a plain decimal', () => {
  assert.equal(signedAmount('', ''), null);
  assert.equal(signedAmount('1', '1'), null);
  assert.equal(signedAmount('1e3', ''), null);
  assert.equal(signedAmount('-5', ''), null);
});

test('signed amounts split back into columns', () => {
  assert.deepEqual(splitAmount('-3.00'), { debit: '', credit: '3.00' });
  assert.deepEqual(splitAmount('3.00'), { debit: '3.00', credit: '' });
});

test('the difference is exact in minor units, with no floating point', () => {
  assert.equal(difference(['0.10', '0.20', '-0.30'], 'USD'), '0.00');
  assert.equal(difference(['100', '-99.99'], 'USD'), '0.01');
  assert.equal(difference(['1.5'], 'JPY'), null);
});
