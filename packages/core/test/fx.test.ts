// G4 çoklu para birimi (K179–K186): çevrim ve kur farkı tek kuralla çekirdekte (A4, A33). Beklenen değerler elle hesaplandı:
// kur = belgenin 1 biriminin ana para birimindeki karşılığı (ör. 1 USD = 34.5 TRY); ana tutar = tutar × kur, ana para biriminin
// en küçük biriminde, yarım yukarı (sıfırdan uzağa, G3 vergi kuralıyla aynı); kayan nokta yok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MoneyError } from '../src/money.ts';
import { FX_ROUNDING, convertToBase, parseExchangeRate, realizedFx, settlementBase } from '../src/fx.ts';

test('A33 the conversion rounding rule is named in one place and matches the tax rule (half-up, away from zero)', () => {
  assert.equal(FX_ROUNDING, 'half-up');
});

test('A33 a rate is an exact positive decimal string (at most 12 integer and 10 fraction digits); it is normalised', () => {
  assert.equal(parseExchangeRate('34.5'), '34.5');
  assert.equal(parseExchangeRate('34.5000'), '34.5');
  assert.equal(parseExchangeRate('034.50'), '34.5');
  assert.equal(parseExchangeRate('1'), '1');
  assert.equal(parseExchangeRate('0.0000000001'), '0.0000000001');
  assert.equal(parseExchangeRate('999999999999.9999999999'), '999999999999.9999999999');
  for (const bad of ['0', '0.0', '-1', '1e3', '34,5', '', ' 1', '1.', '.5', '0.00000000001', '1000000000000', 'NaN', 'Infinity']) {
    assert.throws(() => parseExchangeRate(bad), MoneyError, JSON.stringify(bad));
  }
});

test('A33 convertToBase, hand-computed (USD → TRY, 2 → 2 decimals)', () => {
  // 100.00 USD × 34.5 = 3,450.00 TRY
  assert.equal(convertToBase(10000n, 'USD', 'TRY', '34.5'), 345000n);
  // 0.01 USD × 34.5678 = 0.345678 → 0.35
  assert.equal(convertToBase(1n, 'USD', 'TRY', '34.5678'), 35n);
  // 0.05 × 0.5 = 0.025 → 0.03 (yarım yukarı; yarım çifte 0.02 olurdu)
  assert.equal(convertToBase(5n, 'USD', 'TRY', '0.5'), 3n);
  // 0.03 × 0.5 = 0.015 → 0.02
  assert.equal(convertToBase(3n, 'USD', 'TRY', '0.5'), 2n);
  // Negatif tutar sıfırdan uzağa: −0.05 × 0.5 = −0.025 → −0.03
  assert.equal(convertToBase(-5n, 'USD', 'TRY', '0.5'), -3n);
  // 1,234.56 USD × 32.1234 = 39,658.264704 → 39,658.26 (123456 × 321234 / 10^4 = 3965826.4704)
  assert.equal(convertToBase(123456n, 'USD', 'TRY', '32.1234'), 3965826n);
});

test('A33 convertToBase respects both currency exponents (JPY 0, KWD 3)', () => {
  // 125 JPY × 0.2275 TRY = 28.4375 → 28.44 TRY
  assert.equal(convertToBase(125n, 'JPY', 'TRY', '0.2275'), 2844n);
  // 100.00 USD × 151.25 JPY = 15,125 JPY (0 basamak)
  assert.equal(convertToBase(10000n, 'USD', 'JPY', '151.25'), 15125n);
  // 0.01 USD × 151.25 = 1.5125 → 2 JPY
  assert.equal(convertToBase(1n, 'USD', 'JPY', '151.25'), 2n);
  // 1.234 KWD × 3.2567 USD = 4.0187678 → 4.02 USD
  assert.equal(convertToBase(1234n, 'KWD', 'USD', '3.2567'), 402n);
  // 10.00 USD × 0.3071 KWD = 3.071 KWD (3 basamak, tam)
  assert.equal(convertToBase(1000n, 'USD', 'KWD', '0.3071'), 3071n);
});

test('A33 the base currency converts at exactly 1; any other rate is refused', () => {
  assert.equal(convertToBase(12345n, 'TRY', 'TRY', '1'), 12345n);
  assert.throws(() => convertToBase(12345n, 'TRY', 'TRY', '1.5'), MoneyError);
  assert.throws(() => convertToBase(1n, 'XXX', 'TRY', '1'), MoneyError);
});

test('A34 settlement: a partial application carries its share of the base; the final one carries the rest exactly', () => {
  // Fatura 100.00 USD, ana karşılığı 3,450.00 TRY (kur 34.5). 33.33 USD kısmi: 3333 × 345000 / 10000 = 114,988.5 → 114,989
  const invoice = { totalMinor: 10000n, baseTotalMinor: 345000n };
  const first = settlementBase({ ...invoice, amountMinor: 3333n, openBeforeMinor: 10000n, settledBaseBeforeMinor: 0n });
  assert.equal(first, 114989n);
  const second = settlementBase({ ...invoice, amountMinor: 3333n, openBeforeMinor: 6667n, settledBaseBeforeMinor: first });
  assert.equal(second, 114989n);
  // Son 33.34 USD açık bakiyeyi kapatır: kalan taşınan tutar 345,000 − 229,978 = 115,022 (orantılı 115,023 olurdu)
  const last = settlementBase({ ...invoice, amountMinor: 3334n, openBeforeMinor: 3334n, settledBaseBeforeMinor: first + second });
  assert.equal(last, 115022n);
  assert.equal(first + second + last, invoice.baseTotalMinor, 'the control account ends at exactly zero in base');
});

test('A34 realised exchange difference: receipt gain/loss and supplier payment gain/loss (base minor units)', () => {
  // Tahsilat: fatura 34.5'ten taşındı (3,450.00), tahsilat kuru 35 → kasa 3,500.00 → kazanç +50.00
  assert.equal(realizedFx('receipt', 350000n, 345000n), 5000n);
  // Kur 34 → kasa 3,400.00 → kayıp −50.00
  assert.equal(realizedFx('receipt', 340000n, 345000n), -5000n);
  // Tedarikçi ödemesi: borç 3,450.00 taşındı, ödeme 3,500.00 → kayıp −50.00; 3,400.00 → kazanç +50.00
  assert.equal(realizedFx('payment', 350000n, 345000n), -5000n);
  assert.equal(realizedFx('payment', 340000n, 345000n), 5000n);
  assert.equal(realizedFx('receipt', 345000n, 345000n), 0n);
});

test('K194 a partial settlement that would carry the whole remaining base amount strands the invoice', async () => {
  const { strandsForeignBalance } = await import('../src/fx.ts');
  // 10 JPY = 0.01 TRY; 6 JPY taşır 0.01 (kalan ana tutarın tamamı), 4 JPY kalır → kapanamaz.
  assert.equal(strandsForeignBalance({ amountMinor: 6n, openBeforeMinor: 10n, settledMinor: 1n, remainingBaseMinor: 1n }), true);
  // Kapatan uygulama kalanın tamamını taşır: sorun değil.
  assert.equal(strandsForeignBalance({ amountMinor: 10n, openBeforeMinor: 10n, settledMinor: 1n, remainingBaseMinor: 1n }), false);
  // Olağan kısmi uygulama: 500 / 1000 JPY = 0.50 / 1.00 TRY.
  assert.equal(strandsForeignBalance({ amountMinor: 500n, openBeforeMinor: 1000n, settledMinor: 50n, remainingBaseMinor: 100n }), false);
});
