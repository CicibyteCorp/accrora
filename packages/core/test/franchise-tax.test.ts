// Delaware franchise vergisi hesaplayıcısı (K212, A55). Kural ve örnekler Delaware Division of Corporations
// "How to Calculate Franchise Taxes" sayfasından (corp.delaware.gov/frtaxcalc, 2026-12-15 UTC'de okundu).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { delawareFranchiseTax, FranchiseTaxInputError } from '../src/franchise-tax.ts';

const one = (shares: string, par: string) => [{ shares, par }];

test('A55 authorized shares method: 5,000 or less 175; 5,001–10,000 250; each further 10,000 or part 85 (page examples)', () => {
  const t = (n: string) => delawareFranchiseTax({ classes: one(n, '0.01') }).authorizedShares.tax;
  assert.equal(t('1'), '175.00');
  assert.equal(t('5000'), '175.00');
  assert.equal(t('5001'), '250.00');
  assert.equal(t('10000'), '250.00');
  assert.equal(t('10005'), '335.00'); // sayfadaki örnek
  assert.equal(t('100000'), '1015.00'); // sayfadaki örnek: 250 + 9 × 85
  assert.equal(t('20001'), '420.00');
});

test('A55 both methods are capped at 200,000', () => {
  const r = delawareFranchiseTax({ classes: one('1000000000000', '0.0001') });
  assert.equal(r.authorizedShares.tax, '200000.00');
});

test('A55 assumed par value capital method: page example (two classes, 485,000 issued, 1,000,000 assets) is 1,600', () => {
  const r = delawareFranchiseTax({
    classes: [{ shares: '1000000', par: '1' }, { shares: '250000', par: '5' }],
    issuedShares: '485000',
    grossAssets: '1000000',
  });
  assert.ok(r.assumedParValue);
  assert.equal(r.assumedParValue.assumedPar, '2.061856');
  assert.equal(r.assumedParValue.capital, '3311856.00');
  assert.equal(r.assumedParValue.tax, '1600.00');
});

test('A55 under 1,000,000 capital the tax is proportional, but never below the 400 minimum', () => {
  const r = delawareFranchiseTax({ classes: one('1000000', '0.10'), issuedShares: '1000000', grossAssets: '5000000' });
  // varsayılan nominal 5,000000 > 0,10 → 1.000.000 × 5 = 5.000.000 sermaye → 5 milyon × 400 = 2.000
  assert.equal(r.assumedParValue?.tax, '2000.00');
  const small = delawareFranchiseTax({ classes: one('1000000', '0.10'), issuedShares: '1000000', grossAssets: '1500000' });
  assert.equal(small.assumedParValue?.capital, '1500000.00');
  assert.equal(small.assumedParValue?.tax, '800.00'); // 2 milyona yuvarlanır
  const tiny = delawareFranchiseTax({ classes: one('1000', '1'), issuedShares: '1000', grossAssets: '10' });
  assert.equal(tiny.assumedParValue?.tax, '400.00');
});

test('A55 CiciByte example: 10,000,000 authorized at 0.00001, 9,000,000 issued, 90 assets → 85,165 vs 400; the lesser is chosen', () => {
  const r = delawareFranchiseTax({ classes: one('10000000', '0.00001'), issuedShares: '9000000', grossAssets: '90' });
  assert.equal(r.authorizedShares.tax, '85165.00');
  assert.equal(r.assumedParValue?.assumedPar, '0.000010');
  assert.equal(r.assumedParValue?.capital, '100.00');
  assert.equal(r.assumedParValue?.tax, '400.00');
  assert.equal(r.lesser, 'assumed_par_value');
  assert.equal(r.lesserTax, '400.00');
});

test('A55 without issued shares and assets only the authorized shares method is computed; no-par stock has no assumed par method', () => {
  const a = delawareFranchiseTax({ classes: one('10000000', '0.00001') });
  assert.equal(a.assumedParValue, null);
  assert.equal(a.assumedParValueMissing, 'issued_and_assets');
  assert.equal(a.lesser, 'authorized_shares');
  const b = delawareFranchiseTax({ classes: one('1000', '0'), issuedShares: '1000', grossAssets: '100' });
  assert.equal(b.assumedParValue, null);
  assert.equal(b.assumedParValueMissing, 'no_par');
});

test('A55 invalid input is refused with a reason, never guessed', () => {
  const bad: [string, Parameters<typeof delawareFranchiseTax>[0]][] = [
    ['no classes', { classes: [] }],
    ['zero shares', { classes: one('0', '1') }],
    ['fractional shares', { classes: one('10.5', '1') }],
    ['negative par', { classes: one('10', '-1') }],
    ['par with 7 decimals', { classes: one('10', '0.0000001') }],
    ['issued above authorized', { classes: one('10', '1'), issuedShares: '11', grossAssets: '1' }],
    ['issued without assets', { classes: one('10', '1'), issuedShares: '5' }],
    ['negative assets', { classes: one('10', '1'), issuedShares: '5', grossAssets: '-1' }],
    ['assets with 3 decimals', { classes: one('10', '1'), issuedShares: '5', grossAssets: '1.001' }],
  ];
  for (const [name, input] of bad) assert.throws(() => delawareFranchiseTax(input), FranchiseTaxInputError, name);
});
