// ABD ülke paketi (K195–K200, A43–A45) — API. Aynı altyapı (K187–K193): önizleme, açık kabul, benimseme ezmez.
// ABD'ye özgü: eyalet satış vergisi önerisi "sales_tax" türünde yeni bir orandır (yerel oranlar kapsam dışı, ekranda
// yazılır), satış vergisi olmayan eyaletler yalnız bilgidir (benimsenmez), hesap öğeleri IRS form satırı kategorileridir.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, CountryPackAdoptResult, CountryPackState, TaxRate } from '@accrora/api-client/contract';
import { latestPackVersion, usPack } from '@accrora/core';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, signUp, type Session, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let org: string;
let trOrg: string;
const base = (o = org) => `/v1/organizations/${o}`;
const v = () => latestPackVersion(usPack).version;

async function state(o = org) {
  const r = await owner.get(`${base(o)}/country-pack`);
  assert.equal(r.statusCode, 200, r.body);
  return CountryPackState.parse(r.json());
}
const adopt = (items: { id: string; accountId?: string }[], o = org) =>
  owner.post(`${base(o)}/country-pack/adopt`, { packId: 'us', version: v(), items, confirm: true });

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@us-pack.test');
  org = (await owner.post('/v1/organizations', { displayName: 'Pack Inc', baseCurrency: 'USD', locale: 'en', timezone: 'America/Chicago', country: 'US' })).json().id;
  trOrg = (await owner.post('/v1/organizations', { displayName: 'Paket AŞ', baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul', country: 'TR' })).json().id;
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('K195 a US company sees the US pack as a preview', () => {
  test('preview: state sales tax suggestions with .gov sources, the out-of-scope notes, labels and nothing written', async () => {
    const s = await state();
    assert.equal(s.available?.packId, 'us');
    assert.equal(s.preview, true);
    assert.equal(s.current, null);
    const tx = s.items.find((i) => i.id === 'sales-tax-tx');
    assert.equal(tx?.kind, 'tax_rate');
    assert.equal((tx as { rate: string }).rate, '6.25');
    assert.equal((tx as { taxKind: string }).taxKind, 'sales_tax');
    assert.equal(tx?.status, 'available');
    for (const item of s.items) {
      const src = s.sources.find((x) => x.id === item.sourceId);
      assert.ok(src && new URL(src.url).hostname.endsWith('.gov'), item.id);
      assert.match(item.ref, /^rule:us\./);
    }
    assert.ok(s.scopeNotes.some((n) => /local/i.test(n.en)), 'local rates out of scope on the screen');
    assert.match(s.labels.taxRates?.en ?? '', /sales tax/i);
    const info = s.items.filter((i) => i.kind === 'info');
    assert.ok(info.length >= 1);
    for (const i of info) assert.equal(i.status, 'info');
    assert.equal((await owner.get(`${base()}/tax-rates`)).json().length, 0);
    const o = (await db.owner.query(`select country_pack_id from organization where id = $1`, [org])).rows[0];
    assert.equal(o.country_pack_id, null);
  });

  test('a TR company cannot accept the US pack; a US company cannot accept the TR pack', async () => {
    const r = await owner.post(`${base(trOrg)}/country-pack`, { packId: 'us', version: v(), expectedVersion: null, confirm: true });
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'country_pack_country_mismatch');
    const tr = (await state(trOrg)).available?.latestVersion ?? '';
    const r2 = await owner.post(`${base()}/country-pack`, { packId: 'tr', version: tr, expectedVersion: null, confirm: true });
    assert.equal(r2.statusCode, 409, r2.body);
    assert.equal(r2.json().error.code, 'country_pack_country_mismatch');
  });
});

describe('K196–K198 adopting US items', () => {
  test('after explicit acceptance a state rate is adopted as a new sales_tax rate dated from the item; own rates unchanged', async () => {
    const acc = await owner.post(`${base()}/country-pack`, { packId: 'us', version: v(), expectedVersion: null, confirm: true });
    assert.equal(acc.statusCode, 200, acc.body);
    const payable = Account.parse((await owner.post(`${base()}/accounts`, { code: '2200', name: 'Sales tax payable', type: 'liability', subtype: 'tax_payable' })).json());
    const own = await owner.post(`${base()}/tax-rates`, { name: 'Texas', kind: 'sales_tax', rate: '8.25', accountId: payable.id, effectiveFrom: '2020-01-01' });
    assert.equal(own.statusCode, 201, own.body);
    const r = await adopt([{ id: 'sales-tax-tx', accountId: payable.id }]);
    assert.equal(r.statusCode, 200, r.body);
    const res = CountryPackAdoptResult.parse(r.json());
    assert.equal(res.adopted.length, 1);
    const item = latestPackVersion(usPack).items.find((i) => i.id === 'sales-tax-tx')!;
    const rates = TaxRate.array().parse((await owner.get(`${base()}/tax-rates`)).json());
    assert.deepEqual(rates.find((x) => x.id === own.json().id)!.versions.map((x) => [x.rate, x.effectiveFrom]), [['8.25', '2020-01-01']]);
    const adopted = rates.find((x) => x.id === res.adopted[0]!.targetId)!;
    assert.equal(adopted.kind, 'sales_tax');
    assert.equal(adopted.name, (item as { name: { en: string } }).name.en);
    assert.deepEqual(adopted.versions.map((x) => [x.rate, x.effectiveFrom, x.accountId]), [['6.25', item.validFrom, payable.id]]);
    const prov = await db.owner.query(`select source_url from country_pack_adoption where tenant_id = $1 and item_id = 'sales-tax-tx'`, [org]);
    assert.ok(new URL(prov.rows[0].source_url).hostname.endsWith('.gov'));
  });

  test('IRS form line category accounts are adopted under their code; an existing code is skipped and unchanged', async () => {
    const accountItems = latestPackVersion(usPack).items.filter((i) => i.kind === 'account');
    assert.ok(accountItems.length > 0);
    const [first, second] = accountItems as { id: string; code: string }[];
    const mine = Account.parse((await owner.post(`${base()}/accounts`, { code: first!.code, name: 'My own', type: 'expense', subtype: 'other_expense' })).json());
    const r = await adopt([{ id: first!.id }, { id: second!.id }]);
    assert.equal(r.statusCode, 200, r.body);
    const res = CountryPackAdoptResult.parse(r.json());
    assert.deepEqual(res.skipped, [{ id: first!.id, reason: 'account_code_exists' }]);
    assert.deepEqual(res.adopted.map((x) => x.id), [second!.id]);
    const list = Account.array().parse((await owner.get(`${base()}/accounts`)).json());
    assert.equal(list.find((a) => a.id === mine.id)?.name, 'My own');
    assert.ok(list.some((a) => a.code === second!.code));
  });

  test('information items (no sales tax) and the currency suggestion are not adoptable', async () => {
    const info = latestPackVersion(usPack).items.find((i) => i.kind === 'info')!;
    const r = await adopt([{ id: info.id }]);
    assert.equal(r.statusCode, 400, r.body);
    assert.equal(r.json().error.code, 'pack_item_not_adoptable');
    const c = await adopt([{ id: 'currency-usd' }]);
    assert.equal(c.statusCode, 400, c.body);
    assert.equal(c.json().error.code, 'pack_item_not_adoptable');
    const n = await db.owner.query(`select count(*)::int as n from country_pack_adoption where tenant_id = $1`, [org]);
    assert.equal(n.rows[0].n, 2);
  });
});

describe('K212 account suggestions by entity type (US pack 2026.12.2)', () => {
  test('the state carries the form groups and the company profile entity type; Form 1120 and Schedule L lines are adoptable', async () => {
    const o = (await owner.post('/v1/organizations', { displayName: 'Corp Inc', baseCurrency: 'USD', locale: 'en', timezone: 'America/New_York', country: 'US' })).json().id;
    let s = await state(o);
    assert.equal(s.entityType, null);
    assert.deepEqual(s.accountGroups.map((g) => [g.id, g.codePrefix, g.entityTypes]), [
      ['f1120', '1120-', ['c_corp']], ['f1120-sch-l', 'L-', ['c_corp']], ['sch-c', 'C-', ['sole_prop']],
    ]);
    const put = await owner.put(`${base(o)}/company-profile`, { entityType: 'c_corp', formationJurisdiction: 'US-DE' });
    assert.equal(put.statusCode, 200, put.body);
    s = await state(o);
    assert.equal(s.entityType, 'c_corp');
    const acc = await owner.post(`${base(o)}/country-pack`, { packId: 'us', version: v(), expectedVersion: null, confirm: true });
    assert.equal(acc.statusCode, 200, acc.body);
    const r = await adopt([{ id: 'account-1120-13' }, { id: 'account-l-19' }, { id: 'account-l-27' }], o);
    assert.equal(r.statusCode, 200, r.body);
    const list = Account.array().parse((await owner.get(`${base(o)}/accounts`)).json());
    const by = Object.fromEntries(list.map((a) => [a.code, a]));
    assert.equal(by['1120-13']?.type, 'expense');
    assert.equal(by['L-19']?.type, 'liability');
    assert.equal(by['L-27']?.type, 'equity');
    assert.equal(by['L-27']?.isContra, true);
    // Bilgi notları benimsenmez.
    const info = await adopt([{ id: 'us-corporate-income-tax-rate' }], o);
    assert.equal(info.statusCode, 400, info.body);
    assert.equal(info.json().error.code, 'pack_item_not_adoptable');
  });

  test('a company that accepted 2026.12.1 keeps seeing exactly that version and is offered 2026.12.2 as an update', async () => {
    const o = (await owner.post('/v1/organizations', { displayName: 'Old Pack Inc', baseCurrency: 'USD', locale: 'en', timezone: 'America/Chicago', country: 'US' })).json().id;
    // Eski sürümü kabul etmiş şirket (o zamanki tek yol en yeni sürümdü): durum doğrudan kurulur.
    await db.owner.query(`update organization set country_pack_id = 'us', country_pack_version = '2026.12.1' where id = $1`, [o]);
    const s = await state(o);
    assert.equal(s.version, '2026.12.1');
    assert.equal(s.accountGroups.length, 0);
    assert.ok(s.items.every((i) => i.kind !== 'account' || i.code.startsWith('C-')));
    assert.equal(s.update?.version, '2026.12.2');
    assert.ok(s.update?.diff.added.includes('account-l-19'));
    assert.ok(s.update?.diff.changed.includes('no-sales-tax-de'));
    assert.deepEqual(s.update?.diff.removed, []);
  });
});
