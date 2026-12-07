// Ülke paketi (K187–K193, A38–A41) — API ve veritabanı. Paket öğeleri öneridir: şirket kabul etmeden hiçbir kayıt oluşmaz,
// paket yeni sürüme kendiliğinden geçmez (kullanıcı değişiklikleri görür ve kabul eder), benimseme mevcut hesabı veya oranı
// değiştirmez, kaynaksız öğe kabul edilmez. Uygulama rolü country_pack_* sütunlarını yazamaz; tek yol app.set_country_pack.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, CountryPackAdoptResult, CountryPackState, TaxRate } from '@accrora/api-client/contract';
import { latestPackVersion, trPack, type CountryPack } from '@accrora/core';
import { EXPORTED_TABLES } from '../src/export.ts';
import { buildApp } from '../src/app.ts';
import { addMember, asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, signUp, type Session, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let fake: TestApp;
let owner: Session;
let viewer: Session;
let accountant: Session;
let outsider: Session;
let fakeOwner: Session;
let org: string;
let deOrg: string;
let fakeOrg: string;
let ownerId: string;
const base = (o = org) => `/v1/organizations/${o}`;

/** İki sürümlü sahte paket: 2. sürümde genel oran değişir, bir hesap eklenir (sessiz geçiş denetimi için). */
function twoVersions(): CountryPack {
  const src = { id: 'rg', title: 'Resmî Gazete test kaynağı', publishedIn: 'RG test', url: 'https://www.resmigazete.gov.tr/test.pdf', effectiveFrom: '2023-07-10', checkedAt: '2026-12-01' };
  const v1 = {
    version: '1', releasedAt: '2026-12-01', changes: [], sources: [src], notFound: [],
    items: [
      { kind: 'tax_rate' as const, id: 'vat-general', name: { tr: 'KDV genel', en: 'VAT general' }, taxKind: 'vat' as const, rate: '20', scope: { tr: 'genel', en: 'general' }, sourceId: 'rg', validFrom: '2023-07-10', validTo: null },
      { kind: 'account' as const, id: 'account-391', code: '391', name: { tr: 'Hesaplanan KDV', en: 'Output VAT' }, type: 'liability' as const, subtype: 'tax_payable', sourceId: 'rg', validFrom: '1994-01-01', validTo: null },
    ],
  };
  const v2 = structuredClone(v1);
  v2.version = '2';
  v2.releasedAt = '2026-12-05';
  v2.changes = [{ tr: 'Genel oran değişti', en: 'General rate changed' }] as never;
  (v2.items[0] as { rate: string }).rate = '21';
  v2.items.push({ kind: 'account', id: 'account-100', code: '100', name: { tr: 'Kasa', en: 'Cash' }, type: 'asset', subtype: 'cash_bank', sourceId: 'rg', validFrom: '1994-01-01', validTo: null } as never);
  return { id: 'tr', country: 'TR', name: { tr: 'Türkiye', en: 'Türkiye' }, officialHostSuffixes: ['.gov.tr'], versions: [v1, v2] };
}

async function state(s: Session = owner, o = org) {
  const r = await s.get(`${base(o)}/country-pack`);
  assert.equal(r.statusCode, 200, r.body);
  return CountryPackState.parse(r.json());
}
async function accept(version: string, expectedVersion: string | null, s: Session = owner, o = org) {
  return s.post(`${base(o)}/country-pack`, { packId: 'tr', version, expectedVersion, confirm: true });
}
async function accounts(s: Session = owner, o = org) {
  return Account.array().parse((await s.get(`${base(o)}/accounts`)).json());
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  fake = await createTestApp(db, { countryPacks: { tr: twoVersions() } });
  owner = await signUp(t, 'owner@pack.test');
  viewer = await signUp(t, 'viewer@pack.test');
  accountant = await signUp(t, 'accountant@pack.test');
  outsider = await signUp(t, 'outsider@pack.test');
  fakeOwner = await signUp(fake, 'fake@pack.test');
  org = (await owner.post('/v1/organizations', { displayName: 'Paket AŞ', baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul', country: 'TR' })).json().id;
  // Paketi olmayan ülke (ABD artık paketli: K195): Almanya.
  deOrg = (await owner.post('/v1/organizations', { displayName: 'DE GmbH', baseCurrency: 'EUR', locale: 'en', timezone: 'Europe/Berlin', country: 'DE' })).json().id;
  fakeOrg = (await fakeOwner.post('/v1/organizations', { displayName: 'Sahte AŞ', baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul', country: 'TR' })).json().id;
  ownerId = (await owner.get(`${base()}/members`)).json()[0].userId;
  await addMember(db, ownerId, org, (await viewer.get('/v1/me')).json().user.id, 'viewer@pack.test', 'viewer');
  await addMember(db, ownerId, org, (await accountant.get('/v1/me')).json().user.id, 'accountant@pack.test', 'accountant');
});

after(async () => {
  await fake?.close();
  await t?.close();
  await db?.close();
});

describe('K187 preview: nothing is applied until the company accepts', () => {
  test('a TR company sees the latest Türkiye pack as a preview with sources, references and the not-found list', async () => {
    const s = await state();
    assert.equal(s.current, null);
    assert.equal(s.preview, true);
    assert.equal(s.available?.packId, 'tr');
    assert.equal(s.version, latestPackVersion(trPack).version);
    assert.ok(s.items.length > 0);
    for (const item of s.items) {
      assert.ok(s.sources.some((x) => x.id === item.sourceId), item.id);
      assert.match(item.ref, new RegExp(`^rule:tr\\.${s.version.replaceAll('.', '\\.')}\\.${item.id}$`));
    }
    const vat = s.items.find((i) => i.id === 'vat-general');
    assert.equal(vat?.kind, 'tax_rate');
    assert.equal(vat?.status, 'available');
    // Önizleme hiçbir şey yazmaz: hesap, oran, paket sütunu boş.
    assert.equal((await accounts()).length, 0);
    assert.equal((await owner.get(`${base()}/tax-rates`)).json().length, 0);
    const o = (await db.owner.query(`select country_pack_id, country_pack_version from organization where id = $1`, [org])).rows[0];
    assert.deepEqual([o.country_pack_id, o.country_pack_version], [null, null]);
  });

  test('a company in a country without a pack sees no pack and cannot accept the Türkiye pack', async () => {
    const s = await state(owner, deOrg);
    assert.equal(s.available, null);
    assert.equal(s.current, null);
    assert.equal(s.items.length, 0);
    const r = await accept(latestPackVersion(trPack).version, null, owner, deOrg);
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'country_pack_country_mismatch');
  });

  test('items cannot be adopted before the pack is accepted', async () => {
    const r = await owner.post(`${base()}/country-pack/adopt`, { packId: 'tr', version: latestPackVersion(trPack).version, items: [{ id: 'account-100' }], confirm: true });
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'country_pack_not_active');
    assert.equal((await accounts()).length, 0);
  });

  test('only owner/admin accept or adopt; every member reads; outsider 404; foreign origin 403; confirm is required', async () => {
    const v = latestPackVersion(trPack).version;
    for (const s of [viewer, accountant]) {
      assert.equal((await s.get(`${base()}/country-pack`)).statusCode, 200);
      assert.equal((await accept(v, null, s)).statusCode, 403);
      assert.equal((await s.post(`${base()}/country-pack/adopt`, { packId: 'tr', version: v, items: [{ id: 'account-100' }], confirm: true })).statusCode, 403);
    }
    assert.equal((await outsider.get(`${base()}/country-pack`)).statusCode, 404);
    assert.equal((await accept(v, null, outsider)).statusCode, 404);
    const evil = await owner.request({ method: 'POST', url: `${base()}/country-pack`, payload: { packId: 'tr', version: v, expectedVersion: null, confirm: true }, headers: { origin: 'https://evil.test' } });
    assert.equal(evil.statusCode, 403);
    assert.equal((await owner.post(`${base()}/country-pack`, { packId: 'tr', version: v, expectedVersion: null })).statusCode, 400);
    assert.equal((await owner.post(`${base()}/country-pack`, { packId: 'xx', version: v, expectedVersion: null, confirm: true })).statusCode, 400);
    assert.equal((await owner.get(`/v1/organizations/not-a-uuid/country-pack`)).statusCode, 404);
  });
});

describe('K188 accepting a version (secure function, audit, optimistic check)', () => {
  test('the owner accepts the latest version; the organization records pack and version; audit entry', async () => {
    const v = latestPackVersion(trPack).version;
    const r = await accept(v, null);
    assert.equal(r.statusCode, 200, r.body);
    const s = CountryPackState.parse(r.json());
    assert.deepEqual(s.current, { packId: 'tr', version: v });
    assert.equal(s.preview, false);
    assert.equal(s.update, null);
    const settings = (await owner.get(`${base()}/settings`)).json();
    assert.deepEqual([settings.countryPackId, settings.countryPackVersion], ['tr', v]);
    const audit = await db.owner.query(`select action, metadata from audit_log where tenant_id = $1 and action like 'country_pack.%' order by id`, [org]);
    assert.deepEqual(audit.rows.map((x) => x.action), ['country_pack.accepted']);
    assert.deepEqual(audit.rows[0].metadata, { packId: 'tr', from: null, to: v });
    // Aynı sürümü yeniden kabul etmek değişiklik değildir; eski beklenen sürümle istek çakışmadır.
    assert.equal((await accept(v, v)).statusCode, 200);
    const stale = await accept(v, '0.0.1');
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.json().error.code, 'country_pack_conflict');
  });

  test('the app role cannot write country_pack_* directly; the secure function refuses non-managers and other tenants', async () => {
    const viewerId = (await viewer.get('/v1/me')).json().user.id as string;
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: org }, (c) =>
      c.query(`update organization set country_pack_id = 'tr', country_pack_version = '9' where id = $1`, [org])), /permission denied/);
    await assert.rejects(asApp(db.app, { userId: viewerId, tenantId: org }, (c) =>
      c.query(`select app.set_country_pack($1, 'tr', '9', $2)`, [org, latestPackVersion(trPack).version])), /forbidden/);
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: deOrg }, (c) =>
      c.query(`select app.set_country_pack($1, 'tr', '9', $2)`, [org, latestPackVersion(trPack).version])), /forbidden/);
    const o = (await db.owner.query(`select country_pack_version from organization where id = $1`, [org])).rows[0];
    assert.equal(o.country_pack_version, latestPackVersion(trPack).version);
  });
});

describe('K189 adopting items: the company record is created only on request and never overwrites', () => {
  test('adopting accounts creates them with the pack code and name; an existing code is skipped and left unchanged', async () => {
    const v = latestPackVersion(trPack).version;
    const mine = await owner.post(`${base()}/accounts`, { code: '100', name: 'Benim kasam', type: 'asset', subtype: 'cash_bank' });
    assert.equal(mine.statusCode, 201, mine.body);
    const r = await owner.post(`${base()}/country-pack/adopt`, { packId: 'tr', version: v, items: [{ id: 'account-100' }, { id: 'account-102' }, { id: 'account-191' }, { id: 'account-391' }], confirm: true });
    assert.equal(r.statusCode, 200, r.body);
    const res = CountryPackAdoptResult.parse(r.json());
    assert.deepEqual(res.adopted.map((x) => x.id).sort(), ['account-102', 'account-191', 'account-391']);
    assert.deepEqual(res.skipped, [{ id: 'account-100', reason: 'account_code_exists' }]);
    const list = await accounts();
    const kasa = list.find((a) => a.code === '100')!;
    assert.equal(kasa.name, 'Benim kasam');
    assert.equal(kasa.id, mine.json().id);
    const item = trPack.versions.at(-1)!.items.find((i) => i.id === 'account-102');
    assert.equal(list.find((a) => a.code === '102')?.name, item && item.kind === 'account' ? item.name.tr : null);
    // Benimsenen hesap şirketindir: kullanıcı adını değiştirebilir.
    const id191 = list.find((a) => a.code === '191')!.id;
    assert.equal((await owner.request({ method: 'PATCH', url: `${base()}/accounts/${id191}`, payload: { name: 'İndirilecek KDV (bizim)' } })).statusCode, 200);
    // Tekrar benimseme: zaten benimsenmiş.
    const again = CountryPackAdoptResult.parse((await owner.post(`${base()}/country-pack/adopt`, { packId: 'tr', version: v, items: [{ id: 'account-102' }], confirm: true })).json());
    assert.deepEqual(again, { adopted: [], skipped: [{ id: 'account-102', reason: 'already_adopted' }] });
    const s = await state();
    assert.equal(s.items.find((i) => i.id === 'account-100')?.status, 'exists');
    assert.equal(s.items.find((i) => i.id === 'account-102')?.status, 'adopted');
  });

  test('adopting a VAT rate creates a new company rate dated from the item and never changes an existing rate', async () => {
    const v = latestPackVersion(trPack).version;
    const list = await accounts();
    const id391 = list.find((a) => a.code === '391')!.id;
    // Şirketin kendi "KDV" oranı: benimseme ona sürüm eklememeli, oranını değiştirmemeli.
    const own = await owner.post(`${base()}/tax-rates`, { name: 'KDV %20', kind: 'vat', rate: '18', accountId: id391, effectiveFrom: '2020-01-01' });
    assert.equal(own.statusCode, 201, own.body);
    const before = TaxRate.parse(own.json());
    const missing = await owner.post(`${base()}/country-pack/adopt`, { packId: 'tr', version: v, items: [{ id: 'vat-general' }], confirm: true });
    assert.equal(missing.statusCode, 400, missing.body);
    assert.equal(missing.json().error.code, 'invalid_tax_account');
    const r = await owner.post(`${base()}/country-pack/adopt`, { packId: 'tr', version: v, items: [{ id: 'vat-general', accountId: id391 }], confirm: true });
    assert.equal(r.statusCode, 200, r.body);
    const res = CountryPackAdoptResult.parse(r.json());
    assert.equal(res.adopted.length, 1);
    const rates = TaxRate.array().parse((await owner.get(`${base()}/tax-rates`)).json());
    const mine = rates.find((x) => x.id === before.id)!;
    assert.deepEqual(mine.versions.map((x) => [x.rate, x.effectiveFrom]), [['18', '2020-01-01']]);
    const adopted = rates.find((x) => x.id === res.adopted[0]!.targetId)!;
    assert.notEqual(adopted.id, before.id);
    assert.equal(adopted.kind, 'vat');
    assert.deepEqual(adopted.versions.map((x) => [x.rate, x.effectiveFrom, x.accountId]), [['20', '2023-07-10', id391]]);
    // Benimsenen oran şirketindir: yeni sürüm eklenebilir, arşivlenebilir (paket buna dokunmaz).
    assert.equal((await owner.post(`${base()}/tax-rates/${adopted.id}/versions`, { rate: '20', accountId: id391, effectiveFrom: '2026-01-01' })).statusCode, 201);
    const audit = await db.owner.query(`select action, metadata from audit_log where tenant_id = $1 and action = 'country_pack.item_adopted' order by id`, [org]);
    assert.ok(audit.rows.some((x) => x.metadata.itemId === 'vat-general' && x.metadata.version === v && x.metadata.sourceUrl.startsWith('https://')));
  });

  test('setting suggestions and unknown items are not adoptable; the provenance table is append-only', async () => {
    const v = latestPackVersion(trPack).version;
    const bad = await owner.post(`${base()}/country-pack/adopt`, { packId: 'tr', version: v, items: [{ id: 'currency-try' }], confirm: true });
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.json().error.code, 'pack_item_not_adoptable');
    const unknown = await owner.post(`${base()}/country-pack/adopt`, { packId: 'tr', version: v, items: [{ id: 'nope' }], confirm: true });
    assert.equal(unknown.statusCode, 400);
    assert.equal(unknown.json().error.code, 'unknown_pack_item');
    await assert.rejects(db.owner.query(`update country_pack_adoption set item_id = 'x' where tenant_id = $1`, [org]), /country_pack_adoption_immutable/);
    await assert.rejects(db.owner.query(`delete from country_pack_adoption where tenant_id = $1`, [org]), /country_pack_adoption_immutable/);
    const n = await db.owner.query(`select count(*)::int as n from country_pack_adoption where tenant_id = $1`, [org]);
    assert.equal(n.rows[0].n, 4);
  });

  test('the database refuses a provenance row for a version the company has not accepted', async () => {
    const acc = (await accounts()).find((a) => a.code === '102')!;
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: org }, (c) => c.query(
      `insert into country_pack_adoption (tenant_id, pack_id, pack_version, item_id, item_kind, target_id, source_url)
       values ($1, 'tr', '999', 'account-102x', 'account', $2, 'https://www.mevzuat.gov.tr/x')`, [org, acc.id])), /country_pack_version_mismatch/);
  });

  test('the adoption table is exported with the company data and is tenant isolated', async () => {
    assert.ok(EXPORTED_TABLES.some((x) => x.table === 'public.country_pack_adoption'));
    const outsiderId = (await outsider.get('/v1/me')).json().user.id as string;
    const rows = await asApp(db.app, { userId: outsiderId, tenantId: org }, (c) => c.query(`select * from country_pack_adoption`));
    assert.equal(rows.rows.length, 0);
  });
});

describe('K190 no silent upgrade: a new pack version is shown and must be accepted', () => {
  test('a company on version 1 keeps seeing version 1 items; version 2 is offered with its changes', async () => {
    assert.equal((await accept('1', null, fakeOwner, fakeOrg)).statusCode, 409, 'only the latest version can be accepted');
    // Sürüm 1'i kabul etmiş şirket (eski paket yayını sırasında) — doğrudan güvenli fonksiyonla.
    const fakeOwnerId = (await fakeOwner.get('/v1/me')).json().user.id as string;
    await asApp(db.app, { userId: fakeOwnerId, tenantId: fakeOrg }, (c) => c.query(`select app.set_country_pack($1, 'tr', '1', null)`, [fakeOrg]));
    const s = await state(fakeOwner, fakeOrg);
    assert.deepEqual(s.current, { packId: 'tr', version: '1' });
    assert.equal(s.version, '1');
    assert.equal(s.preview, false);
    assert.equal((s.items.find((i) => i.id === 'vat-general') as { rate?: string }).rate, '20');
    assert.equal(s.items.some((i) => i.id === 'account-100'), false);
    assert.equal(s.update?.version, '2');
    assert.deepEqual(s.update?.diff, { added: ['account-100'], removed: [], changed: ['vat-general'] });
    // Okuma sürümü değiştirmez.
    const o = (await db.owner.query(`select country_pack_version from organization where id = $1`, [fakeOrg])).rows[0];
    assert.equal(o.country_pack_version, '1');
  });

  test('adopting with the newer version is refused; adopting under version 1 uses version 1 values', async () => {
    const acc = Account.parse((await fakeOwner.post(`${base(fakeOrg)}/accounts`, { code: '391', name: 'Hesaplanan KDV', type: 'liability', subtype: 'tax_payable' })).json());
    const newer = await fakeOwner.post(`${base(fakeOrg)}/country-pack/adopt`, { packId: 'tr', version: '2', items: [{ id: 'account-100' }], confirm: true });
    assert.equal(newer.statusCode, 409);
    assert.equal(newer.json().error.code, 'country_pack_version_mismatch');
    const r = await fakeOwner.post(`${base(fakeOrg)}/country-pack/adopt`, { packId: 'tr', version: '1', items: [{ id: 'vat-general', accountId: acc.id }], confirm: true });
    assert.equal(r.statusCode, 200, r.body);
    const rates = TaxRate.array().parse((await fakeOwner.get(`${base(fakeOrg)}/tax-rates`)).json());
    assert.deepEqual(rates.map((x) => x.versions.map((v) => v.rate)), [['20']]);
  });

  test('accepting version 2 is explicit; the adopted rate stays as it was (no rewrite of company records)', async () => {
    const r = await accept('2', '1', fakeOwner, fakeOrg);
    assert.equal(r.statusCode, 200, r.body);
    const s = CountryPackState.parse(r.json());
    assert.deepEqual(s.current, { packId: 'tr', version: '2' });
    assert.equal(s.update, null);
    const rates = TaxRate.array().parse((await fakeOwner.get(`${base(fakeOrg)}/tax-rates`)).json());
    assert.deepEqual(rates.map((x) => x.versions.map((v) => v.rate)), [['20']]);
    // Sürüm 2'deki oran öğesi aynı kimlikle zaten benimsenmiş: tekrar oluşturulmaz, değişiklik görünür.
    const vat = s.items.find((i) => i.id === 'vat-general')!;
    assert.equal(vat.status, 'adopted');
    assert.equal(vat.adoptedVersion, '1');
    const audit = await db.owner.query(`select metadata from audit_log where tenant_id = $1 and action = 'country_pack.accepted' order by id`, [fakeOrg]);
    assert.deepEqual(audit.rows.map((x) => x.metadata), [{ packId: 'tr', from: '1', to: '2' }]);
  });
});

describe('K191 a pack with a source-less item is refused', () => {
  test('the API does not start with an invalid pack registry', async () => {
    const broken = twoVersions();
    (broken.versions[1]!.items[1] as { sourceId: string }).sourceId = '';
    await assert.rejects(buildApp({
      attachmentsDir: '/tmp', quarantineDir: '/tmp', scanner: { scan: async () => ({ clean: true as const }) },
      databaseUrl: db.appUrl, mailer: { send: async () => {} } as never, publicWebUrl: 'http://localhost:3000',
      authSecret: process.env.BETTER_AUTH_SECRET!, countryPacks: { tr: broken },
    }), /country pack/);
  });
});
