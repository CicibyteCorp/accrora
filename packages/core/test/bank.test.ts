// M5 banka ekstresi (K201–K203): TR/EN sayı ve tarih biçimi, belirsizlikte sorma (tahmin yok), parmak izi ve mutabakat farkı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BANK_MATCH_WINDOW_DAYS,
  detectDateFormat,
  detectNumberFormat,
  parseStatementAmount,
  parseStatementDate,
  reconciliationDifference,
  statementFingerprint,
} from '../src/bank.ts';

test('parses Turkish (1.234,56) and English (1,234.56) amounts into exact minor units', () => {
  assert.equal(parseStatementAmount('1.234,56', 'comma', 'TRY'), 123456n);
  assert.equal(parseStatementAmount('1,234.56', 'dot', 'USD'), 123456n);
  assert.equal(parseStatementAmount('12,5', 'comma', 'TRY'), 1250n);
  assert.equal(parseStatementAmount('12.5', 'dot', 'USD'), 1250n);
  assert.equal(parseStatementAmount('1 234 567,89', 'comma', 'EUR'), 123456789n);
  assert.equal(parseStatementAmount('1 234.00', 'dot', 'USD'), 123400n);
  assert.equal(parseStatementAmount('0,01', 'comma', 'TRY'), 1n);
  assert.equal(parseStatementAmount('1.000.000', 'comma', 'TRY'), 100000000n);
  assert.equal(parseStatementAmount('1,000,000', 'dot', 'USD'), 100000000n);
});

test('the wrong decimal separator is never silently accepted', () => {
  // TR biçimiyle okunursa 12.50 → binlik grubu üç hane değil: geçersiz (12 50 kuruş değil, 1250 de değil).
  assert.equal(parseStatementAmount('12.50', 'comma', 'TRY'), null);
  assert.equal(parseStatementAmount('12,50', 'dot', 'USD'), null);
  // İki basamaklı para biriminde 1.234 EN biçimiyle üç kesir basamağıdır: reddedilir.
  assert.equal(parseStatementAmount('1.234', 'dot', 'TRY'), null);
  assert.equal(parseStatementAmount('1,234', 'comma', 'TRY'), null);
  assert.equal(parseStatementAmount('1.234', 'dot', 'KWD'), 1234n);
  assert.equal(parseStatementAmount('1.234', 'comma', 'KWD'), 1234000n);
  for (const bad of ['', 'abc', '1,2,3', '1..2', '12,34,56', '1.23.4', '--5', '1e5', '0x10', '1.234,5.6', ',5', '5,']) {
    assert.equal(parseStatementAmount(bad, 'comma', 'TRY'), null, bad);
    assert.equal(parseStatementAmount(bad, 'dot', 'USD'), null, bad);
  }
});

test('signs: leading minus, unicode minus, trailing minus, parentheses, plus; currency marks', () => {
  assert.equal(parseStatementAmount('-1.234,56', 'comma', 'TRY'), -123456n);
  assert.equal(parseStatementAmount('−1.234,56', 'comma', 'TRY'), -123456n);
  assert.equal(parseStatementAmount('1.234,56-', 'comma', 'TRY'), -123456n);
  assert.equal(parseStatementAmount('(1,234.56)', 'dot', 'USD'), -123456n);
  assert.equal(parseStatementAmount('+50.00', 'dot', 'USD'), 5000n);
  assert.equal(parseStatementAmount('1.234,56 TL', 'comma', 'TRY'), 123456n);
  assert.equal(parseStatementAmount('₺1.234,56', 'comma', 'TRY'), 123456n);
  assert.equal(parseStatementAmount('$12.00', 'dot', 'USD'), 1200n);
  assert.equal(parseStatementAmount('12.00 USD', 'dot', 'USD'), 1200n);
  assert.equal(parseStatementAmount('12.00 EUR', 'dot', 'USD'), null, 'another currency code is rejected');
  assert.equal(parseStatementAmount('-(5.00)', 'dot', 'USD'), null);
  assert.equal(parseStatementAmount('100', 'dot', 'JPY'), 100n);
  assert.equal(parseStatementAmount('100.00', 'dot', 'JPY'), 100n, 'trailing zero decimals are allowed');
  assert.equal(parseStatementAmount('100.50', 'dot', 'JPY'), null);
  assert.equal(parseStatementAmount('99999999999999999999', 'dot', 'USD'), null, 'out of 64-bit range');
});

test('number format detection: one format fits → chosen; both fit with different values → ask; same values → no question', () => {
  assert.deepEqual(detectNumberFormat(['1.234,56', '-12,00', '5'], 'TRY'), { selected: 'comma', candidates: ['comma'], required: false });
  assert.deepEqual(detectNumberFormat(['1,234.56', '-12.00'], 'USD'), { selected: 'dot', candidates: ['dot'], required: false });
  // 1.500 KWD: EN 1,500 fils; TR 1500 dinar. İkisi de geçerli ve farklı: kullanıcıya sorulur.
  assert.deepEqual(detectNumberFormat(['1.500', '2.250'], 'KWD'), { selected: null, candidates: ['dot', 'comma'], required: true });
  // Yalnız tam sayılar: iki biçim de aynı değeri verir; soru gerekmez.
  assert.deepEqual(detectNumberFormat(['100', '-25', ''], 'TRY'), { selected: 'dot', candidates: ['dot', 'comma'], required: false });
  // Çoğunluk: hatalı satır biçimi değiştirmez; TR biçimi daha çok değeri okur, kalan satır hata olur.
  assert.deepEqual(detectNumberFormat(['1.234,56', '-12,00', '12.50'], 'TRY'), { selected: 'comma', candidates: ['comma'], required: false });
  // Eşit sayıda ve farklı değerler: kullanıcı seçer.
  assert.deepEqual(detectNumberFormat(['12.50', '1.234,56'], 'TRY'), { selected: null, candidates: ['dot', 'comma'], required: true });
  assert.deepEqual(detectNumberFormat(['x', ''], 'TRY'), { selected: null, candidates: [], required: true });
});

test('dates: dd.mm.yyyy, mm/dd/yyyy and yyyy-mm-dd; optional time; calendar checked', () => {
  assert.equal(parseStatementDate('07.12.2026', 'dmy'), '2026-12-07');
  assert.equal(parseStatementDate('7/12/2026', 'dmy'), '2026-12-07');
  assert.equal(parseStatementDate('07.12.2026', 'mdy'), '2026-07-12');
  assert.equal(parseStatementDate('12/31/2026', 'mdy'), '2026-12-31');
  assert.equal(parseStatementDate('2026-12-07', 'ymd'), '2026-12-07');
  assert.equal(parseStatementDate('2026/12/07', 'ymd'), '2026-12-07');
  assert.equal(parseStatementDate('07.12.2026 14:32:05', 'dmy'), '2026-12-07');
  assert.equal(parseStatementDate('2026-12-07T09:00:00Z', 'ymd'), '2026-12-07');
  for (const bad of ['31.02.2026', '2026-13-01', '00.01.2026', '07.12.26', '07-12/2026', '2026-12-07', 'yesterday', '', '1.1.1899']) {
    assert.equal(parseStatementDate(bad, 'dmy'), null, bad);
  }
  assert.equal(parseStatementDate('31.12.2026', 'mdy'), null);
});

test('date format detection never guesses between day-first and month-first', () => {
  assert.deepEqual(detectDateFormat(['15.11.2026', '03.12.2026']), { selected: 'dmy', candidates: ['dmy'], required: false });
  assert.deepEqual(detectDateFormat(['11/15/2026', '12/03/2026']), { selected: 'mdy', candidates: ['mdy'], required: false });
  assert.deepEqual(detectDateFormat(['2026-11-15']), { selected: 'ymd', candidates: ['ymd'], required: false });
  assert.deepEqual(detectDateFormat(['03.12.2026', '04.12.2026']), { selected: null, candidates: ['dmy', 'mdy'], required: true });
  // Gün = ay: iki biçim de aynı tarihi verir; soru gerekmez.
  assert.deepEqual(detectDateFormat(['05.05.2026', '12.12.2026']), { selected: 'dmy', candidates: ['dmy', 'mdy'], required: false });
  assert.deepEqual(detectDateFormat(['bad']), { selected: null, candidates: [], required: true });
  // Tek bir satır günü 12'den büyükse gün önce okunur; geçersiz satır hata olarak kalır.
  assert.deepEqual(detectDateFormat(['04.11.2026', '30.11.2026', '31.02.2026']), { selected: 'dmy', candidates: ['dmy'], required: false });
});

test('fingerprint ignores case, spacing and Unicode form of the description, not the amount or date', () => {
  const a = statementFingerprint('2026-12-01', -1500n, '  POS  Market\tİstanbul ');
  assert.equal(statementFingerprint('2026-12-01', -1500n, 'pos market istanbul'), a);
  assert.equal(statementFingerprint('2026-12-01', -1500n, 'POS MARKET İSTANBUL'), a);
  assert.notEqual(statementFingerprint('2026-12-01', -1501n, 'POS MARKET İSTANBUL'), a);
  assert.notEqual(statementFingerprint('2026-12-02', -1500n, 'POS MARKET İSTANBUL'), a);
});

test('reconciliation difference, worked by hand', () => {
  // Ekstre açılışı 1.000,00; defter: açılış 1.000,00 (ekstre öncesi, eşleşmemiş), tahsilat 500,00 (eşleşti),
  // çek −200,00 (bankaya henüz düşmedi). Ekstre: +500,00 (eşleşti), masraf −15,00 (defterde yok). Kapanış 1.485,00.
  // Defter bakiyesi 1.300,00; fark 185,00 = −15,00 bankada olup defterde olmayan − (−200,00) defterde olup bankada olmayan.
  const r = reconciliationDifference({
    statementBalance: 148500n, ledgerBalance: 130000n, openingBalance: 100000n,
    unmatchedStatement: -1500n, outstandingLedger: -20000n, preStatementLedger: 100000n,
  });
  assert.deepEqual(r, { difference: 18500n, unexplained: 0n });
  // Aynı satır iki kez içe aktarılırsa (−15,00 iki kez) kapanış tutmaz: açıklanamayan fark −15,00 kalır.
  assert.deepEqual(reconciliationDifference({
    statementBalance: 148500n, ledgerBalance: 130000n, openingBalance: 100000n,
    unmatchedStatement: -3000n, outstandingLedger: -20000n, preStatementLedger: 100000n,
  }), { difference: 18500n, unexplained: 1500n });
  // Açılış bakiyesi bilinmiyorsa açıklanamayan fark hesaplanmaz (tahmin yok).
  assert.deepEqual(reconciliationDifference({
    statementBalance: 148500n, ledgerBalance: 130000n, openingBalance: null,
    unmatchedStatement: -1500n, outstandingLedger: -20000n, preStatementLedger: 100000n,
  }), { difference: 18500n, unexplained: null });
  assert.equal(BANK_MATCH_WINDOW_DAYS, 7);
});
