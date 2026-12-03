// G1 küresel temel (K125–K131): ISO 4217 para birimleri ve basamakları, ISO 3166-1 ülkeleri, ülke önerileri,
// IANA saat dilimi doğrulaması ve dile göre metin tabanlı biçimlendirme.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  countryCodes,
  currencyExponent,
  formatDecimal,
  formatInstant,
  formatMinor,
  isCountryCode,
  isSupportedCurrency,
  isUiLanguage,
  isValidTimeZone,
  regionSuggestion,
  supportedCurrencies,
} from '../src/index.ts';

test('K125 currency exponents follow ISO 4217 (A2)', () => {
  const expected: Record<string, number> = {
    USD: 2, EUR: 2, TRY: 2, GBP: 2, CHF: 2, CNY: 2, INR: 2, BRL: 2, IDR: 2,
    JPY: 0, KRW: 0, VND: 0, CLP: 0, ISK: 0, PYG: 0, UGX: 0, XAF: 0, XOF: 0, XPF: 0, BIF: 0, DJF: 0, GNF: 0, KMF: 0, RWF: 0, VUV: 0, UYI: 0,
    KWD: 3, BHD: 3, OMR: 3, TND: 3, JOD: 3, LYD: 3, IQD: 3,
    CLF: 4, UYW: 4,
  };
  for (const [code, exponent] of Object.entries(expected)) assert.equal(currencyExponent(code), exponent, code);
});

test('K125 the list holds only active ISO 4217 codes', () => {
  for (const c of supportedCurrencies) assert.match(c, /^[A-Z]{3}$/);
  // Çekilmiş, değerli maden, fon dışı ve test kodları yok.
  for (const gone of ['HRK', 'SLL', 'ZWL', 'MRO', 'STD', 'VEF', 'ANG', 'BGN', 'CUC', 'XAU', 'XAG', 'XDR', 'XTS', 'XXX']) {
    assert.equal(isSupportedCurrency(gone), false, gone);
  }
  for (const added of ['XCG', 'ZWG', 'SLE', 'VED', 'MRU', 'STN', 'VES']) assert.equal(isSupportedCurrency(added), true, added);
  assert.equal(new Set(supportedCurrencies).size, supportedCurrencies.length);
});

test('K126 countries are the full ISO 3166-1 alpha-2 list', () => {
  assert.equal(countryCodes.length, 249);
  assert.deepEqual([...countryCodes], [...countryCodes].sort());
  for (const c of ['TR', 'US', 'JP', 'KW', 'DE', 'GB', 'AQ', 'BQ', 'SS', 'CW', 'SX']) assert.equal(isCountryCode(c), true, c);
  for (const c of ['XK', 'EU', 'UK', 'tr', 'TUR', '', 'T1']) assert.equal(isCountryCode(c), false, c);
});

test('K127 country suggestions: currency and time zone from a bundled map', () => {
  assert.deepEqual(regionSuggestion('TR'), { currency: 'TRY', timeZone: 'Europe/Istanbul' });
  assert.deepEqual(regionSuggestion('US'), { currency: 'USD', timeZone: 'America/New_York' });
  assert.deepEqual(regionSuggestion('JP'), { currency: 'JPY', timeZone: 'Asia/Tokyo' });
  assert.deepEqual(regionSuggestion('KW'), { currency: 'KWD', timeZone: 'Asia/Kuwait' });
  assert.deepEqual(regionSuggestion('DE'), { currency: 'EUR', timeZone: 'Europe/Berlin' });
  assert.deepEqual(regionSuggestion('BG'), { currency: 'EUR', timeZone: 'Europe/Sofia' });
  assert.equal(regionSuggestion('ZZ'), null);
  for (const c of countryCodes) {
    const s = regionSuggestion(c);
    assert.ok(s, c);
    if (s.currency !== null) assert.equal(isSupportedCurrency(s.currency), true, `${c} ${s.currency}`);
    assert.ok(s.timeZone && isValidTimeZone(s.timeZone), `${c} ${s.timeZone}`);
  }
});

test('K128 time zones are IANA names checked against the runtime tz database', () => {
  for (const z of ['UTC', 'Europe/Istanbul', 'America/New_York', 'Asia/Tokyo', 'Asia/Kuwait', 'Australia/Lord_Howe', 'America/Argentina/Buenos_Aires', 'Etc/GMT+3']) {
    assert.equal(isValidTimeZone(z), true, z);
  }
  for (const z of ['', 'Mars/Olympus', '+03:00', 'GMT+3', 'utc ', 'Europe/Istanbul\n', '../etc/passwd', 'x'.repeat(65), 'Europe/'.padEnd(80, 'a')]) {
    assert.equal(isValidTimeZone(z), false, JSON.stringify(z));
  }
});

test('K129 UI and document language is a BCP 47 tag, tr or en for now', () => {
  for (const l of ['tr', 'en']) assert.equal(isUiLanguage(l), true, l);
  for (const l of ['de', 'TR', 'en_US', '', 'tr-TR-x']) assert.equal(isUiLanguage(l), false, l);
});

test('K130 money is formatted from bigint minor units by language, with the currency exponent', () => {
  assert.equal(formatMinor(150000n, 'TRY', 'tr'), '1.500,00');
  assert.equal(formatMinor(150000n, 'USD', 'en'), '1,500.00');
  assert.equal(formatMinor(150000n, 'USD', 'en-US'), '1,500.00');
  assert.equal(formatMinor(1500n, 'JPY', 'en'), '1,500');
  assert.equal(formatMinor(1500n, 'JPY', 'tr'), '1.500');
  assert.equal(formatMinor(1500000n, 'KWD', 'en'), '1,500.000');
  assert.equal(formatMinor(1500000n, 'KWD', 'tr'), '1.500,000');
  assert.equal(formatMinor(-5n, 'KWD', 'en'), '-0.005');
  assert.equal(formatMinor(-150n, 'USD', 'tr'), '-1,50');
  assert.equal(formatMinor(0n, 'JPY', 'en'), '0');
  // 2^63 - 1: kayan noktaya hiç girmez.
  assert.equal(formatMinor(9223372036854775807n, 'USD', 'en'), '92,233,720,368,547,758.07');
  assert.equal(formatMinor(9223372036854775807n, 'JPY', 'tr'), '9.223.372.036.854.775.807');
  assert.throws(() => formatMinor(1n, 'XXX', 'en'));
});

test('K130 decimal text keeps every digit and unknown text stays as is', () => {
  assert.equal(formatDecimal('-1250.50', 'tr'), '-1.250,50');
  assert.equal(formatDecimal('-1250.50', 'en'), '-1,250.50');
  assert.equal(formatDecimal('12345678901234567890.123', 'en'), '12,345,678,901,234,567,890.123');
  assert.equal(formatDecimal('abc', 'tr'), 'abc');
  assert.equal(formatDecimal('1e5', 'en'), '1e5');
});

test('K131 instants are shown in the organization time zone', () => {
  const iso = '2026-12-31T22:30:00.000Z';
  assert.equal(formatInstant(iso, 'en', 'UTC'), '2026-12-31 22:30');
  assert.equal(formatInstant(iso, 'tr', 'Europe/Istanbul'), '01.01.2027 01:30');
  assert.equal(formatInstant(iso, 'en', 'America/New_York'), '2026-12-31 17:30');
  assert.equal(formatInstant(iso, 'en', 'Asia/Tokyo'), '2027-01-01 07:30');
  assert.equal(formatInstant('not a date', 'en', 'UTC'), 'not a date');
  assert.equal(formatInstant(iso, 'en', 'Mars/Olympus'), formatInstant(iso, 'en', 'UTC'));
});
