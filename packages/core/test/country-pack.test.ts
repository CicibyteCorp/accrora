// Ülke paketi (K187–K193, A38–A41): her öğe resmî kaynağa bağlıdır, paket sürümlüdür, öğeler tarihli önerilerdir.
// Kaynaksız, resmî olmayan adresli, tarihsiz veya bozuk öğe pakete giremez (doğrulayıcı reddeder, API açılışta durur).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountSubtypes } from '../src/chart.ts';
import { isSupportRef } from '../src/support.ts';
import { parseTaxRate } from '../src/tax.ts';
import {
  countryPacks,
  diffPackVersions,
  latestPackVersion,
  packForCountry,
  packItemRef,
  packItemValidOn,
  packVersion,
  validateCountryPack,
  type CountryPack,
  type CountryPackVersion,
} from '../src/country-pack.ts';
import { trPack } from '../src/country-packs/tr.ts';

// Paketteki en son kaynak kontrol günü (US 2026.12.2); "gelecek tarih" denetimi buna göre.
const TODAY = '2026-12-16';
const clone = <T>(v: T): T => structuredClone(v);
/** Testte paket nesnesini bozmak için salt okunur olmayan kopya türü. */
type Mutable<T> = T extends readonly (infer U)[] ? Mutable<U>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;

function tiny(): Mutable<CountryPack> {
  return {
    id: 'tr', country: 'TR', name: { tr: 'Türkiye', en: 'Türkiye' }, officialHostSuffixes: ['.gov.tr'],
    versions: [{
      version: '1', releasedAt: '2026-12-01', changes: [],
      sources: [{ id: 'src', title: 'Resmî metin', publishedIn: 'RG 1', url: 'https://www.resmigazete.gov.tr/x.pdf', effectiveFrom: '1994-01-01', checkedAt: '2026-12-01' }],
      items: [
        { kind: 'tax_rate', id: 'vat-a', name: { tr: 'KDV %20', en: 'VAT 20%' }, taxKind: 'vat', rate: '20', scope: { tr: 'genel', en: 'general' }, sourceId: 'src', validFrom: '2023-07-10', validTo: null },
        { kind: 'account', id: 'account-100', code: '100', name: { tr: 'Kasa', en: 'Cash' }, type: 'asset', subtype: 'cash_bank', sourceId: 'src', validFrom: '1994-01-01', validTo: null },
      ],
      notFound: [],
    }],
  };
}

test('A38 the shipped packs are valid: every item has an official, dated, checked source', () => {
  assert.ok(Object.keys(countryPacks).length >= 1);
  for (const pack of Object.values(countryPacks)) assert.deepEqual(validateCountryPack(pack, TODAY), [], pack.id);
  assert.equal(countryPacks.tr, trPack);
});

test('A38 every source is an https URL on an official host with title, publication, effective and checked dates', () => {
  for (const pack of Object.values(countryPacks)) {
    for (const v of pack.versions) {
      assert.ok(v.sources.length > 0);
      for (const s of v.sources) {
        const u = new URL(s.url);
        assert.equal(u.protocol, 'https:', s.url);
        assert.ok(pack.officialHostSuffixes.some((h) => u.hostname.endsWith(h)), s.url);
        assert.ok(s.title.trim().length > 5, s.id);
        assert.ok(s.publishedIn.trim().length > 2, s.id);
        assert.match(s.effectiveFrom, /^\d{4}-\d{2}-\d{2}$/);
        assert.match(s.checkedAt, /^\d{4}-\d{2}-\d{2}$/);
        assert.ok(s.checkedAt <= TODAY);
      }
      const ids = new Set(v.sources.map((s) => s.id));
      for (const item of v.items) {
        assert.ok(ids.has(item.sourceId), `${item.id} → ${item.sourceId}`);
        assert.ok(isSupportRef(packItemRef(pack.id, v.version, item.id)), item.id);
      }
    }
  }
});

test('A38 the validator refuses a source-less item, an unknown source, an unofficial or http URL and missing dates', () => {
  const cases: [string, (v: Mutable<CountryPackVersion>) => void][] = [
    ['no source id', (v) => { (v.items[0] as { sourceId?: string }).sourceId = ''; }],
    ['unknown source', (v) => { v.items[0]!.sourceId = 'nope'; }],
    ['unofficial host', (v) => { v.sources[0]!.url = 'https://www.example.com/kdv'; }],
    ['look-alike host', (v) => { v.sources[0]!.url = 'https://resmigazete.gov.tr.evil.test/kdv'; }],
    ['http', (v) => { v.sources[0]!.url = 'http://www.resmigazete.gov.tr/x.pdf'; }],
    ['no title', (v) => { v.sources[0]!.title = ' '; }],
    ['no checked date', (v) => { v.sources[0]!.checkedAt = ''; }],
    ['checked in the future', (v) => { v.sources[0]!.checkedAt = '2027-01-01'; }],
    ['no effective date', (v) => { v.sources[0]!.effectiveFrom = 'soon'; }],
    ['no validFrom', (v) => { v.items[0]!.validFrom = ''; }],
    ['validTo before validFrom', (v) => { v.items[0]!.validTo = '2020-01-01'; }],
    ['duplicate item id', (v) => { v.items.push(clone(v.items[0]!)); }],
    ['float rate', (v) => { (v.items[0] as { rate: string }).rate = '20.00001'; }],
    ['rate above 100', (v) => { (v.items[0] as { rate: string }).rate = '120'; }],
    ['bad subtype', (v) => { (v.items[1] as { subtype: string }).subtype = 'sales'; }],
    ['bad code', (v) => { (v.items[1] as { code: string }).code = '1 0'; }],
    ['id breaks the support reference', (v) => { v.items[0]!.id = 'VAT..A'; }],
  ];
  assert.deepEqual(validateCountryPack(tiny(), TODAY), []);
  for (const [name, mutate] of cases) {
    const p = tiny();
    mutate(p.versions[0]!);
    assert.ok(validateCountryPack(p, TODAY).length > 0, name);
  }
  const p = tiny();
  p.versions.push({ ...clone(p.versions[0]!), version: '1' });
  assert.ok(validateCountryPack(p, TODAY).length > 0, 'duplicate version');
});

test('A39 versions are explicit: latest is the last one, a given version is looked up exactly, the diff lists changes', () => {
  const p = tiny();
  const v2 = clone(p.versions[0]!);
  v2.version = '2';
  v2.releasedAt = '2026-12-05';
  (v2.items[0] as { rate: string }).rate = '21';
  v2.items.push({ kind: 'account', id: 'account-102', code: '102', name: { tr: 'Bankalar', en: 'Banks' }, type: 'asset', subtype: 'cash_bank', sourceId: 'src', validFrom: '1994-01-01', validTo: null });
  v2.items = v2.items.filter((i) => i.id !== 'account-100');
  p.versions.push(v2);
  assert.deepEqual(validateCountryPack(p, TODAY), []);
  assert.equal(latestPackVersion(p).version, '2');
  assert.equal(packVersion(p, '1')?.items.find((i) => i.id === 'vat-a')?.kind, 'tax_rate');
  assert.equal((packVersion(p, '1')!.items.find((i) => i.id === 'vat-a') as { rate: string }).rate, '20');
  assert.equal(packVersion(p, '3'), null);
  assert.deepEqual(diffPackVersions(p.versions[0]!, v2), { added: ['account-102'], removed: ['account-100'], changed: ['vat-a'] });
  const older = clone(p);
  older.versions[1]!.releasedAt = '2026-11-01';
  assert.ok(validateCountryPack(older, TODAY).length > 0, 'versions must be in release order');
});

test('A40 an item is valid from its start date until its end date (inclusive)', () => {
  const item = { ...tiny().versions[0]!.items[0]!, validTo: '2024-12-31' };
  assert.equal(packItemValidOn(item, '2023-07-09'), false);
  assert.equal(packItemValidOn(item, '2023-07-10'), true);
  assert.equal(packItemValidOn(item, '2024-12-31'), true);
  assert.equal(packItemValidOn(item, '2025-01-01'), false);
  assert.equal(packItemValidOn({ ...item, validTo: null }, '2100-01-01'), true);
});

test('Türkiye pack: VAT rates with effective dates and Official Gazette sources; THP accounts with valid types', () => {
  assert.equal(trPack.country, 'TR');
  assert.equal(packForCountry('TR'), trPack);
  assert.equal(packForCountry('DE'), null);
  assert.equal(packForCountry(null), null);
  const v = latestPackVersion(trPack);
  const vat = v.items.filter((i) => i.kind === 'tax_rate');
  const byId = new Map(vat.map((i) => [i.id, i]));
  const general = byId.get('vat-general');
  assert.ok(general && general.kind === 'tax_rate');
  assert.equal(general.rate, '20');
  assert.equal(general.taxKind, 'vat');
  assert.equal(general.validFrom, '2023-07-10');
  const src = v.sources.find((s) => s.id === general.sourceId)!;
  assert.match(new URL(src.url).hostname, /resmigazete\.gov\.tr$/);
  for (const i of vat) assert.equal(parseTaxRate((i as { rate: string }).rate), (i as { rate: string }).rate);
  const accounts = v.items.filter((i) => i.kind === 'account');
  const codes = new Set(accounts.map((a) => (a as { code: string }).code));
  for (const code of ['100', '102', '120', '191', '320', '360', '391', '600']) assert.ok(codes.has(code), code);
  for (const a of accounts) {
    if (a.kind !== 'account') continue;
    assert.ok(accountSubtypes[a.type].includes(a.subtype), a.code);
  }
  // Vergi hesapları G3 kuralına uyar (app.is_tax_account): indirilecek KDV varlık, hesaplanan KDV borç.
  const tax = (code: string) => accounts.find((a) => a.kind === 'account' && a.code === code) as { type: string; subtype: string };
  assert.deepEqual([tax('191').type, tax('191').subtype], ['asset', 'other_asset']);
  assert.deepEqual([tax('391').type, tax('391').subtype], ['liability', 'tax_payable']);
  const currency = v.items.find((i) => i.kind === 'setting' && i.setting === 'base_currency');
  assert.equal(currency && currency.kind === 'setting' ? currency.value : null, 'TRY');
});
