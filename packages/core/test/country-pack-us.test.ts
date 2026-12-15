// ABD ülke paketi (K195–K200, A43–A45). Federal satış vergisi/KDV yoktur: paket yalnız eyalet düzeyindeki genel satış
// vergisi oranlarını, her biri o eyaletin resmî (.gov) sayfasına bağlı olarak önerir; yerel (ilçe/şehir) oranlar kapsam
// dışıdır ve ekranda açıkça yazılır. Resmî zorunlu hesap planı yoktur: hesap öğeleri yalnız "IRS form satırlarına göre
// kategori önerisi"dir (Schedule C). Kaynaksız öğe pakete giremez; metinlerde uyumluluk iddiası yoktur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountSubtypes } from '../src/chart.ts';
import { parseTaxRate } from '../src/tax.ts';
import {
  countryPacks,
  latestPackVersion,
  packForCountry,
  validateCountryPack,
  type CountryPack,
  type CountryPackVersion,
  type PackText,
} from '../src/country-pack.ts';
import { usPack } from '../src/country-packs/us.ts';
import { trPack } from '../src/country-packs/tr.ts';

// Paketteki en son kaynak kontrol günü (US 2026.12.2); "gelecek tarih" denetimi buna göre.
const TODAY = '2026-12-16';
type Mutable<T> = T extends readonly (infer U)[] ? Mutable<U>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
// Uyumluluk iddiası kalıpları (hesap adı "Deposits and guarantees given" iddia değildir).
const CLAIM = /uyumlu(dur|luk sağla)|uyumluluğu (garanti|sağla)|yasal uyumluluk sağlanır|\bcompliant\b|ensures? compliance|compliance is ensured|guarantees? (compliance|accuracy|correctness)/i;

/** Paketin kullanıcıya görünen bütün metinleri. */
function texts(pack: CountryPack): PackText[] {
  const out: PackText[] = [pack.name, ...Object.values(pack.labels ?? {})];
  for (const v of pack.versions) {
    out.push(...v.changes, ...v.scopeNotes ?? []);
    for (const n of v.notFound) out.push(n.item, n.reason);
    for (const i of v.items) {
      out.push(i.name);
      if (i.note) out.push(i.note);
      if (i.kind === 'tax_rate') out.push(i.scope);
      if (i.kind === 'info') out.push(i.text);
    }
  }
  return out;
}

function tinyUs(): Mutable<CountryPack> {
  return {
    id: 'us', country: 'US', name: { tr: 'ABD', en: 'United States' }, officialHostSuffixes: ['.gov'],
    labels: { taxRates: { tr: 'Eyalet satış vergisi', en: 'State sales tax' } },
    versions: [{
      version: '1', releasedAt: '2026-12-01', changes: [],
      scopeNotes: [{ tr: 'Yerel oranlar kapsam dışı', en: 'Local rates are out of scope' }],
      sources: [{ id: 'tx', title: 'Sales and Use Tax', publishedIn: 'Texas Comptroller', url: 'https://comptroller.texas.gov/taxes/sales/', effectiveFrom: '1990-07-01', checkedAt: '2026-12-01' }],
      items: [
        { kind: 'tax_rate', id: 'sales-tax-tx', name: { tr: 'Teksas', en: 'Texas' }, taxKind: 'sales_tax', rate: '6.25', scope: { tr: 'eyalet', en: 'state' }, sourceId: 'tx', validFrom: '1990-07-01', validTo: null },
        { kind: 'info', id: 'no-sales-tax-or', name: { tr: 'Oregon', en: 'Oregon' }, text: { tr: 'Genel satış vergisi yok', en: 'No general sales tax' }, sourceId: 'tx', validFrom: '1990-07-01', validTo: null },
      ],
      notFound: [],
    }],
  };
}

test('US pack is shipped, registered for US companies and valid', () => {
  assert.equal(countryPacks.us, usPack);
  assert.equal(packForCountry('US'), usPack);
  assert.equal(packForCountry('TR'), trPack);
  assert.equal(usPack.country, 'US');
  assert.deepEqual(validateCountryPack(usPack, TODAY), []);
});

test('A43 every US source is an https page on a .gov host (federal or state government)', () => {
  assert.deepEqual([...usPack.officialHostSuffixes], ['.gov']);
  for (const v of usPack.versions) {
    for (const s of v.sources) {
      const u = new URL(s.url);
      assert.equal(u.protocol, 'https:', s.url);
      assert.ok(u.hostname.endsWith('.gov'), s.url);
      assert.match(s.effectiveFrom, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(s.checkedAt <= TODAY);
    }
  }
});

test('A43 sales tax items are statewide only: one per state, sales_tax kind, exact rate, local rates excluded in every scope', () => {
  const v = latestPackVersion(usPack);
  const rates = v.items.filter((i) => i.kind === 'tax_rate');
  assert.ok(rates.length >= 5, 'at least a few sourced states');
  for (const r of rates) {
    if (r.kind !== 'tax_rate') continue;
    assert.match(r.id, /^sales-tax-[a-z]{2}$/);
    assert.equal(r.taxKind, 'sales_tax');
    assert.equal(parseTaxRate(r.rate), r.rate);
    assert.ok(Number(r.rate) > 0 && Number(r.rate) < 10, r.id);
    assert.match(r.scope.en, /local/i, r.id);
    assert.match(r.scope.tr, /yerel/i, r.id);
    // Öğe, kaynağının yürürlük tarihinden önce geçerli olamaz.
    const src = v.sources.find((s) => s.id === r.sourceId)!;
    assert.ok(r.validFrom >= src.effectiveFrom, r.id);
  }
  const rate = (st: string) => (rates.find((r) => r.id === `sales-tax-${st}`) as { rate: string } | undefined)?.rate;
  // Resmî sayfada okunan değerler (2026-12-07).
  assert.equal(rate('tx'), '6.25');
  assert.equal(rate('ny'), '4');
  assert.equal(rate('nc'), '4.75');
  // Oranı okunup yürürlük tarihi resmî kaynakta bulunamayan eyalet öneri olamaz (ör. Pennsylvania: yalnız yıl).
  assert.equal(rate('pa'), undefined);
  assert.ok(v.notFound.some((n) => /Pennsylvania/.test(n.item.en)));
  // Federal satış vergisi/KDV yoktur: federal oran öğesi yok.
  assert.ok(!v.items.some((i) => /federal/i.test(i.id)));
});

test('A43 the screen states that local (county/city) rates are out of scope; nexus, exemptions and returns too', () => {
  const v = latestPackVersion(usPack);
  const notes = v.scopeNotes ?? [];
  assert.ok(notes.some((n) => /yerel/i.test(n.tr) && /local/i.test(n.en)), 'local rates out of scope');
  assert.ok(notes.some((n) => /nexus/i.test(n.en) && /muafiyet/i.test(n.tr)), 'nexus/exemptions out of scope');
});

test('A44 no official chart of accounts: account items are only IRS form line categories, sourced on irs.gov and labelled so', () => {
  const v = latestPackVersion(usPack);
  const accounts = v.items.filter((i) => i.kind === 'account');
  for (const a of accounts) {
    if (a.kind !== 'account') continue;
    assert.ok(accountSubtypes[a.type].includes(a.subtype), a.code);
    assert.match(a.note?.en ?? '', /IRS form line/i, a.code);
    assert.match(a.note?.tr ?? '', /IRS form satır/i, a.code);
    const src = v.sources.find((s) => s.id === a.sourceId)!;
    assert.equal(new URL(src.url).hostname, 'www.irs.gov', a.code);
  }
  assert.match(usPack.labels?.accounts?.en ?? '', /IRS form line/i);
  assert.ok(v.notFound.some((n) => /chart of accounts/i.test(n.item.en)), 'missing official chart of accounts is listed');
});

test('US currency suggestion: USD, 1 dollar = 100 cents, from the US Code', () => {
  const v = latestPackVersion(usPack);
  const c = v.items.find((i) => i.kind === 'setting' && i.setting === 'base_currency');
  assert.ok(c && c.kind === 'setting');
  assert.equal(c.value, 'USD');
  assert.match(c.name.en, /100 cents/);
  const src = v.sources.find((s) => s.id === c.sourceId)!;
  // uscode.house.gov bölüm sayfası 404 döndü; aynı metin GovInfo'da (resmî yayın).
  assert.equal(new URL(src.url).hostname, 'www.govinfo.gov');
});

test('states without a general sales tax are information only (not adoptable rates)', () => {
  const v = latestPackVersion(usPack);
  // 2026.12.2'den beri başka bilgi öğeleri de var (kurumlar vergisi, 5472, Delaware); burada yalnız eyalet öğeleri.
  const info = v.items.filter((i) => i.kind === 'info' && i.id.startsWith('no-sales-tax-'));
  assert.ok(info.length >= 1);
  for (const i of info) assert.match(i.id, /^no-sales-tax-[a-z]{2}$/);
  // Aynı eyalet hem oran hem "vergi yok" olamaz.
  const rated = new Set(v.items.filter((i) => i.kind === 'tax_rate').map((i) => i.id.slice(-2)));
  for (const i of info) assert.ok(!rated.has(i.id.slice(-2)), i.id);
});

test('A45 no pack text claims compliance (both packs)', () => {
  for (const pack of [usPack, trPack]) for (const x of texts(pack)) {
    assert.doesNotMatch(x.tr, CLAIM, x.tr);
    assert.doesNotMatch(x.en, CLAIM, x.en);
  }
});

test('A45 the validator refuses compliance claims, empty labels/scope notes, info without text and items valid before their source', () => {
  const cases: [string, (p: Mutable<CountryPack>, v: Mutable<CountryPackVersion>) => void][] = [
    ['claim in label', (p) => { p.labels!.taxRates = { tr: 'Uyumludur', en: 'Compliant state rates' }; }],
    ['claim in scope note', (_p, v) => { v.scopeNotes![0] = { tr: 'x', en: 'This keeps you compliant' }; }],
    ['empty label', (p) => { p.labels!.taxRates = { tr: '', en: 'x' }; }],
    ['empty scope note', (_p, v) => { v.scopeNotes!.push({ tr: ' ', en: 'x' }); }],
    ['info without text', (_p, v) => { (v.items[1] as { text: PackText }).text = { tr: '', en: '' }; }],
    ['item valid before its source', (_p, v) => { v.items[0]!.validFrom = '1980-01-01'; }],
    ['non-gov host', (_p, v) => { v.sources[0]!.url = 'https://taxfoundation.org/x'; }],
    ['look-alike gov', (_p, v) => { v.sources[0]!.url = 'https://comptroller.texas.gov.evil.test/x'; }],
  ];
  assert.deepEqual(validateCountryPack(tinyUs(), TODAY), []);
  for (const [name, mutate] of cases) {
    const p = tinyUs();
    mutate(p, p.versions[0]!);
    assert.ok(validateCountryPack(p, TODAY).length > 0, name);
  }
});

// ---------------------------------------------------------------- 2026.12.2: şirket türüne göre form, Form 1120 ve Schedule L (K212, A56)
const v2 = () => latestPackVersion(usPack);
const accountsOf = (v: CountryPackVersion) => v.items.filter((i) => i.kind === 'account') as Extract<CountryPackVersion['items'][number], { kind: 'account' }>[];

test('A56 2026.12.2 is the latest version; 2026.12.1 stays unchanged and accepted companies are not moved silently', () => {
  assert.deepEqual(usPack.versions.map((v) => v.version), ['2026.12.1', '2026.12.2']);
  assert.equal(v2().version, '2026.12.2');
  const v1 = usPack.versions[0]!;
  assert.equal(accountsOf(v1).length, 28);
  assert.ok(accountsOf(v1).every((a) => a.code.startsWith('C-')));
  assert.ok(v2().changes.length > 0);
});

test('A56 account suggestions are grouped by IRS form and each group says which entity types file it', () => {
  const v = v2();
  const groups = v.accountGroups ?? [];
  const byId = Object.fromEntries(groups.map((g) => [g.id, g]));
  assert.deepEqual(groups.map((g) => g.id), ['f1120', 'f1120-sch-l', 'sch-c']);
  assert.deepEqual(byId['f1120']!.entityTypes, ['c_corp']);
  assert.deepEqual(byId['f1120-sch-l']!.entityTypes, ['c_corp']);
  assert.deepEqual(byId['sch-c']!.entityTypes, ['sole_prop']);
  for (const a of accountsOf(v)) {
    const matches = groups.filter((g) => a.code.startsWith(g.codePrefix));
    assert.equal(matches.length, 1, a.code);
  }
});

test('A56 Form 1120 page 1 lines are suggested; computed lines (3, 11, 27–31) and payment lines are not', () => {
  const codes = accountsOf(v2()).filter((a) => a.code.startsWith('1120-')).map((a) => a.code);
  for (const c of ['1120-1a', '1120-1b', '1120-2', '1120-5', '1120-10', '1120-12', '1120-13', '1120-17', '1120-26']) assert.ok(codes.includes(c), c);
  for (const c of ['1120-1c', '1120-3', '1120-11', '1120-25', '1120-27', '1120-28', '1120-29a', '1120-30', '1120-31', '1120-33', '1120-35']) {
    assert.ok(!codes.includes(c), c);
  }
  const src = v2().sources.find((s) => s.id === 'irs-f1120-2025')!;
  assert.equal(src.url, 'https://www.irs.gov/pub/irs-pdf/f1120.pdf');
  assert.match(src.publishedIn, /11450Q/);
});

test('A56 balance sheet accounts come from Form 1120 Schedule L; totals (15, 28) are not suggested; contra lines are contra', () => {
  const l = accountsOf(v2()).filter((a) => a.code.startsWith('L-'));
  const by = Object.fromEntries(l.map((a) => [a.code, a]));
  assert.equal(by['L-01']?.type, 'asset');
  assert.equal(by['L-02b']?.isContra, true);
  assert.equal(by['L-10b']?.isContra, true);
  assert.equal(by['L-16']?.type, 'liability');
  assert.equal(by['L-19']?.type, 'liability'); // Loans from shareholders
  assert.equal(by['L-22b']?.type, 'equity');
  assert.equal(by['L-27']?.isContra, true); // treasury stock
  assert.equal(by['L-15'], undefined);
  assert.equal(by['L-28'], undefined);
  for (const a of l) assert.equal(a.sourceId, 'irs-f1120-2025', a.code);
  // "Bilanço için resmî kaynak yok" ifadesi artık yok; bireysel işletme için olduğu açıkça yazılır.
  assert.ok(!v2().notFound.some((n) => /no officially sourced suggestion was found/i.test(n.reason.en)));
});

test('A56 information: 21% federal corporate rate (26 U.S.C. 11(b)), Schedule K question 7, 5472 penalty, Delaware franchise tax and annual report', () => {
  const v = v2();
  const info = (id: string) => {
    const i = v.items.find((x) => x.id === id);
    assert.ok(i && i.kind === 'info', id);
    return { ...i, source: v.sources.find((s) => s.id === i.sourceId)! };
  };
  const rate = info('us-corporate-income-tax-rate');
  assert.match(rate.text.en, /21%/);
  assert.equal(rate.validFrom, '2018-01-01');
  assert.match(rate.source.url, /^https:\/\/www\.govinfo\.gov\/.*sec11\.htm$/);
  const q7 = info('us-form-1120-schedule-k-q7');
  assert.match(q7.text.en, /25%/);
  assert.equal(q7.sourceId, 'irs-f1120-2025');
  const pen = info('us-form-5472-penalty');
  assert.match(pen.text.en, /\$25,000/);
  assert.equal(new URL(pen.source.url).hostname, 'www.irs.gov');
  const fr = info('de-franchise-tax');
  assert.match(fr.text.en, /lesser/i);
  assert.equal(new URL(fr.source.url).hostname, 'corp.delaware.gov');
  const ar = info('de-annual-report');
  assert.match(ar.text.en, /March 1/);
});

test('A56 the Delaware gross receipts note applies only to goods sold and services rendered in Delaware', () => {
  const de = v2().items.find((i) => i.id === 'no-sales-tax-de');
  assert.ok(de && de.kind === 'info');
  assert.match(de.text.en, /in Delaware/);
  assert.match(de.text.tr, /Delaware'de/);
  assert.match(de.text.en, /incorporat/i); // yalnız Delaware'de kurulmuş olmak bunu doğurmaz
});

test('A56 the validator refuses account items outside every group, overlapping groups and unknown entity types', () => {
  const base = (): Mutable<CountryPack> => {
    const p = tinyUs();
    const v = p.versions[0]!;
    v.items.push({ kind: 'account', id: 'account-c-01', code: 'C-01', name: { tr: 'Hasılat', en: 'Gross receipts' }, type: 'income', subtype: 'sales', sourceId: 'tx', validFrom: '1990-07-01', validTo: null });
    v.accountGroups = [{ id: 'sch-c', codePrefix: 'C-', title: { tr: 'Schedule C', en: 'Schedule C' }, entityTypes: ['sole_prop'] }];
    return p;
  };
  assert.deepEqual(validateCountryPack(base(), TODAY), []);
  const outside = base();
  outside.versions[0]!.accountGroups![0]!.codePrefix = 'X-';
  assert.ok(validateCountryPack(outside, TODAY).some((e) => /group/.test(e)));
  const overlap = base();
  overlap.versions[0]!.accountGroups!.push({ id: 'c2', codePrefix: 'C', title: { tr: 'C', en: 'C' }, entityTypes: ['c_corp'] });
  assert.ok(validateCountryPack(overlap, TODAY).length > 0);
  const unknown = base();
  unknown.versions[0]!.accountGroups![0]!.entityTypes = ['gmbh' as never];
  assert.ok(validateCountryPack(unknown, TODAY).length > 0);
});
