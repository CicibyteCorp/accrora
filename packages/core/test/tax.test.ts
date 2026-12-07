// G3 vergi hesabı (K172–K175): tek yuvarlama kuralı çekirdekte (A4). Beklenen değerler elle hesaplandı:
// vergi = net × oran / 100, en küçük birimde, yarım yukarı (sıfırdan uzağa), satır başına; kayan nokta yok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MoneyError } from '../src/money.ts';
import { TAX_ROUNDING, TAX_ROUNDING_SCOPE, parseTaxRate, taxExclusive, taxForLines, taxInclusive } from '../src/tax.ts';

const minor = (text: string, exp: number) => BigInt(text.replace('.', '').padEnd(text.split('.')[0]!.length + exp, '0'));

test('A27 the rounding rule is fixed and named in one place: half-up, per line', () => {
  assert.equal(TAX_ROUNDING, 'half-up');
  assert.equal(TAX_ROUNDING_SCOPE, 'line');
});

test('A27 exclusive tax, hand-computed (USD, TRY: 2 decimals)', () => {
  // 10.05 × 7.25% = 0.728625 → 0.73
  assert.equal(taxExclusive(1005n, '7.25'), 73n);
  // 0.10 × 5% = 0.005 → 0.01 (yarım yukarı; yarım çifte 0.00 olurdu)
  assert.equal(taxExclusive(10n, '5'), 1n);
  // 0.50 × 5% = 0.025 → 0.03 (yarım çifte 0.02 olurdu)
  assert.equal(taxExclusive(50n, '5'), 3n);
  // 33.33 × 18% = 5.9994 → 6.00
  assert.equal(taxExclusive(3333n, '18'), 600n);
  // 100.00 × 20% = 20.00 (tam)
  assert.equal(taxExclusive(10000n, '20'), 2000n);
  // 19.99 × 8.875% = 1.7741125 → 1.77
  assert.equal(taxExclusive(1999n, '8.875'), 177n);
  // 0.01 × 0.0001% → 0.00
  assert.equal(taxExclusive(1n, '0.0001'), 0n);
  assert.equal(taxExclusive(12345n, '0'), 0n);
  assert.equal(taxExclusive(12345n, '100'), 12345n);
});

test('A27 exclusive tax respects the currency exponent (JPY 0, KWD 3)', () => {
  // JPY: en küçük birim yen. 125 × 10% = 12.5 → 13; 1,999 × 8% = 159.92 → 160; 1 × 10% = 0.1 → 0
  assert.equal(taxExclusive(minor('125', 0), '10'), 13n);
  assert.equal(taxExclusive(minor('1999', 0), '8'), 160n);
  assert.equal(taxExclusive(1n, '10'), 0n);
  // KWD: 3 basamak. 1.234 × 5% = 0.0617 → 0.062; 0.010 × 5% = 0.0005 → 0.001; 12.345 × 15% = 1.85175 → 1.852
  assert.equal(taxExclusive(minor('1.234', 3), '5'), 62n);
  assert.equal(taxExclusive(minor('0.010', 3), '5'), 1n);
  assert.equal(taxExclusive(minor('12.345', 3), '15'), 1852n);
});

test('A27 per-line rounding: three 0.10 lines at 5% are 0.03, not round(0.015) = 0.02', () => {
  const lines = taxForLines([10n, 10n, 10n], '5');
  assert.deepEqual(lines, [1n, 1n, 1n]);
  assert.equal(lines.reduce((s, x) => s + x, 0n), 3n);
});

test('A27 inclusive prices: net is rounded half-up, tax is the remainder, net + tax = gross exactly', () => {
  // 118.00 incl. 18% → net 100.00, vergi 18.00
  assert.deepEqual(taxInclusive(11800n, '18'), { net: 10000n, tax: 1800n });
  // 10.00 incl. 7.25% → net 1000 × 100 / 107.25 = 932.40… → 9.32; vergi 0.68
  assert.deepEqual(taxInclusive(1000n, '7.25'), { net: 932n, tax: 68n });
  // JPY 105 incl. 8% → 97.22… → 97; vergi 8.  JPY 110 incl. 10% → 100 + 10
  assert.deepEqual(taxInclusive(105n, '8'), { net: 97n, tax: 8n });
  assert.deepEqual(taxInclusive(110n, '10'), { net: 100n, tax: 10n });
  // KWD 1.050 incl. 5% → 1.000 + 0.050
  assert.deepEqual(taxInclusive(1050n, '5'), { net: 1000n, tax: 50n });
  // 0% → vergi yok
  assert.deepEqual(taxInclusive(999n, '0'), { net: 999n, tax: 0n });
});

test('A27 large amounts stay exact (bigint, no float)', () => {
  const max = 9223372036854775807n;
  assert.equal(taxExclusive(max, '100'), max);
  // max × 20% = 1844674407370955161.4 → …161
  assert.equal(taxExclusive(max, '20'), 1844674407370955161n);
});

test('A27 a rate is an exact decimal percent 0–100 with at most 4 decimals', () => {
  for (const ok of ['0', '5', '18', '7.25', '8.875', '0.0001', '100', '100.0000', '20.5']) assert.doesNotThrow(() => parseTaxRate(ok), ok);
  assert.equal(parseTaxRate('18.50'), '18.5');
  assert.equal(parseTaxRate('100.0000'), '100');
  assert.equal(parseTaxRate('07.25'), '7.25');
  for (const bad of ['', ' 18', '18 ', '-1', '100.0001', '101', '1.23456', '1e1', '18,5', '0x10', 'NaN', '.5', '5.']) {
    assert.throws(() => parseTaxRate(bad), (e: unknown) => e instanceof MoneyError && e.code === 'INVALID_AMOUNT', bad);
  }
  assert.throws(() => taxExclusive(-1n, '5'), (e: unknown) => e instanceof MoneyError);
});
