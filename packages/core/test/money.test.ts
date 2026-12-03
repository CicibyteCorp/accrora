import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MoneyError,
  add,
  allocate,
  money,
  multiply,
  parseMoney,
  toDecimalString,
} from '../src/money.ts';

const code = (expected: string) => (error: unknown) =>
  error instanceof MoneyError && error.code === expected;

test('parses a decimal string into integer minor units', () => {
  assert.equal(parseMoney('1234.56', 'USD').minor, 123456n);
  assert.equal(parseMoney('-0.05', 'TRY').minor, -5n);
  assert.equal(parseMoney('7', 'EUR').minor, 700n);
});

test('uses the number of decimal places of each currency', () => {
  assert.equal(parseMoney('500', 'JPY').minor, 500n);
  assert.equal(parseMoney('1.234', 'KWD').minor, 1234n);
});

test('rejects more decimal places than the currency allows', () => {
  assert.throws(() => parseMoney('1.005', 'USD'), code('TOO_PRECISE'));
  assert.throws(() => parseMoney('1.5', 'JPY'), code('TOO_PRECISE'));
});

test('rejects text that is not a plain decimal number', () => {
  for (const bad of ['', '1,50', '1e3', ' 1', '.5', '5.', 'NaN', '+1']) {
    assert.throws(() => parseMoney(bad, 'USD'), code('INVALID_AMOUNT'), `accepted "${bad}"`);
  }
});

test('rejects an unknown currency', () => {
  assert.throws(() => money(1n, 'XXX'), code('UNKNOWN_CURRENCY'));
  assert.throws(() => money(1n, 'toString'), code('UNKNOWN_CURRENCY'));
});

test('writes amounts back as decimal strings', () => {
  assert.equal(toDecimalString(money(123456n, 'USD')), '1234.56');
  assert.equal(toDecimalString(money(-5n, 'USD')), '-0.05');
  assert.equal(toDecimalString(money(500n, 'JPY')), '500');
  assert.equal(toDecimalString(money(1n, 'KWD')), '0.001');
});

test('adds exactly where floating point would not', () => {
  const sum = add(parseMoney('0.10', 'USD'), parseMoney('0.20', 'USD'));
  assert.equal(toDecimalString(sum), '0.30');
});

test('keeps precision beyond the safe integer range', () => {
  const big = parseMoney('900719925474099.93', 'USD');
  assert.equal(toDecimalString(add(big, big)), '1801439850948199.86');
});

test('refuses to add two different currencies', () => {
  assert.throws(() => add(money(1n, 'USD'), money(1n, 'EUR')), code('CURRENCY_MISMATCH'));
});

test('money values cannot be modified', () => {
  const value = money(1n, 'USD');
  assert.throws(() => Object.assign(value, { minor: 2n }), TypeError);
});

test('rounds a multiplication half to even', () => {
  assert.equal(multiply(money(5n, 'USD'), '0.5', 'half-even').minor, 2n);
  assert.equal(multiply(money(7n, 'USD'), '0.5', 'half-even').minor, 4n);
  assert.equal(multiply(money(-5n, 'USD'), '0.5', 'half-even').minor, -2n);
});

test('rounds a multiplication half away from zero', () => {
  assert.equal(multiply(money(5n, 'USD'), '0.5', 'half-up').minor, 3n);
  assert.equal(multiply(money(-5n, 'USD'), '0.5', 'half-up').minor, -3n);
});

test('rounds to the nearest unit when not exactly half', () => {
  assert.equal(multiply(money(1000n, 'USD'), '0.18', 'half-even').minor, 180n);
  assert.equal(multiply(money(333n, 'USD'), '0.2', 'half-even').minor, 67n);
});

test('allocates without losing a single minor unit', () => {
  const parts = allocate(money(100n, 'USD'), [1n, 1n, 1n]);
  assert.deepEqual(parts.map((part) => part.minor), [34n, 33n, 33n]);
});

test('allocates negative amounts symmetrically', () => {
  const parts = allocate(money(-100n, 'USD'), [1n, 1n, 1n]);
  assert.deepEqual(parts.map((part) => part.minor), [-34n, -33n, -33n]);
});

test('gives nothing to a zero weight', () => {
  const parts = allocate(money(101n, 'USD'), [0n, 1n, 1n]);
  assert.deepEqual(parts.map((part) => part.minor), [0n, 51n, 50n]);
});

test('rejects weights that cannot share an amount', () => {
  for (const weights of [[], [0n, 0n], [-1n, 2n]]) {
    assert.throws(() => allocate(money(100n, 'USD'), weights), code('INVALID_WEIGHTS'));
  }
});

test('exposes the supported currencies with their decimal places', async () => {
  const { supportedCurrencies, currencyExponent, isSupportedCurrency } = await import('../src/money.ts');
  // G1: ISO 4217'nin etkin listesi (K125); eski altı para birimi hâlâ içinde.
  for (const c of ['EUR', 'GBP', 'JPY', 'KWD', 'TRY', 'USD']) assert.ok(supportedCurrencies.includes(c), c);
  assert.ok(supportedCurrencies.length >= 150, String(supportedCurrencies.length));
  assert.deepEqual([...supportedCurrencies], [...supportedCurrencies].sort());
  assert.equal(currencyExponent('JPY'), 0);
  assert.equal(currencyExponent('KWD'), 3);
  assert.equal(isSupportedCurrency('USD'), true);
  assert.equal(isSupportedCurrency('XXX'), false);
  assert.throws(() => currencyExponent('XXX'), (e: unknown) => e instanceof MoneyError && e.code === 'UNKNOWN_CURRENCY');
});

test('parsing refuses amounts outside the signed 64-bit range of minor units', () => {
  assert.equal(parseMoney('9223372036854775807', 'JPY').minor, 9223372036854775807n);
  assert.equal(parseMoney('-9223372036854775808', 'JPY').minor, -9223372036854775808n);
  assert.throws(() => parseMoney('9223372036854775808', 'JPY'), code('OUT_OF_RANGE'));
  assert.throws(() => parseMoney('999999999999999999.00', 'USD'), code('OUT_OF_RANGE'));
});

test('totals computed from parsed amounts may exceed 64 bits without loss', () => {
  const max = parseMoney('92233720368547758.07', 'USD');
  assert.equal(toDecimalString(add(max, max)), '184467440737095516.14');
});
