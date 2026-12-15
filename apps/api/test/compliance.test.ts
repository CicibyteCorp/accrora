// Şirket profili ve uyum takvimi (K211, A51–A54) — API ve veritabanı. Takvim kurallardan hesaplanır; durum ve kullanıcı
// öğeleri saklanır. Yetki: profil sahip/yönetici; durum ve kullanıcı öğesi sahip/yönetici/muhasebeci; okuma tüm üyeler.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CompanyProfile, ComplianceCalendar, CustomComplianceItem } from '@accrora/api-client/contract';
import { addMember, asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, signUp, type Session, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let viewer: Session;
let member: Session;
let accountant: Session;
let outsider: Session;
let org: string;
let trOrg: string;
let otherOrg: string;
let ownerId: string;
let viewerId: string;
const base = (o = org) => `/v1/organizations/${o}`;

const cicibyte = {
  entityType: 'c_corp', formationJurisdiction: 'US-DE', formationDate: '2020-10-12', registrationNumber: '10801201',
  taxId: '320876082', foreignOwned: true, registeredAgentName: 'Legalinc Corporate Services Inc.',
  registeredAgentAddress: '131 Continental Dr Suite 305, Newark, DE 19713', registeredAgentRenewalDate: '2021-09-14',
};

async function calendar(s: Session = owner, query = 'from=2027-01-01&to=2027-12-31', o = org) {
  const r = await s.get(`${base(o)}/compliance?${query}`);
  assert.equal(r.statusCode, 200, r.body);
  return ComplianceCalendar.parse(r.json());
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@compliance.test');
  viewer = await signUp(t, 'viewer@compliance.test');
  member = await signUp(t, 'member@compliance.test');
  accountant = await signUp(t, 'accountant@compliance.test');
  outsider = await signUp(t, 'outsider@compliance.test');
  org = (await owner.post('/v1/organizations', { displayName: 'Cici Inc', baseCurrency: 'USD', locale: 'en', timezone: 'America/New_York', country: 'US' })).json().id;
  trOrg = (await owner.post('/v1/organizations', { displayName: 'Cici Ltd', baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul', country: 'TR' })).json().id;
  otherOrg = (await outsider.post('/v1/organizations', { displayName: 'Other Inc', baseCurrency: 'USD', locale: 'en', timezone: 'America/Chicago', country: 'US' })).json().id;
  ownerId = (await owner.get(`${base()}/members`)).json()[0].userId;
  viewerId = (await viewer.get('/v1/me')).json().user.id;
  await addMember(db, ownerId, org, viewerId, 'viewer@compliance.test', 'viewer');
  await addMember(db, ownerId, org, (await member.get('/v1/me')).json().user.id, 'member@compliance.test', 'member');
  await addMember(db, ownerId, org, (await accountant.get('/v1/me')).json().user.id, 'accountant@compliance.test', 'accountant');
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('A53 company profile', () => {
  test('empty by default for every member; only owner/admin can write; EIN is normalised; audit keeps field names, not values', async () => {
    const empty = CompanyProfile.parse((await viewer.get(`${base()}/company-profile`)).json());
    assert.equal(empty.entityType, null);
    assert.equal(empty.foreignOwned, false);
    for (const s of [viewer, member, accountant]) {
      const r = await s.put(`${base()}/company-profile`, cicibyte);
      assert.equal(r.statusCode, 403, r.body);
    }
    const r = await owner.put(`${base()}/company-profile`, cicibyte);
    assert.equal(r.statusCode, 200, r.body);
    const p = CompanyProfile.parse(r.json());
    assert.equal(p.taxId, '32-0876082');
    assert.equal(p.formationJurisdiction, 'US-DE');
    assert.equal(p.registeredAgentRenewalDate, '2021-09-14');
    assert.deepEqual(CompanyProfile.parse((await viewer.get(`${base()}/company-profile`)).json()), p);
    const audit = await db.owner.query(`select metadata from audit_log where tenant_id = $1 and action = 'company_profile.updated'`, [org]);
    assert.equal(audit.rows.length, 1);
    assert.ok(audit.rows[0].metadata.fields.includes('taxId'));
    assert.doesNotMatch(JSON.stringify(audit.rows[0].metadata), /0876082|Legalinc/);
    // Kısmi güncelleme diğer alanlara dokunmaz; null alanı temizler.
    const partial = CompanyProfile.parse((await owner.put(`${base()}/company-profile`, { registrationNumber: null })).json());
    assert.equal(partial.registrationNumber, null);
    assert.equal(partial.taxId, '32-0876082');
    await owner.put(`${base()}/company-profile`, { registrationNumber: '10801201' });
  });

  test('validation: EIN format for a US company, jurisdiction of the company country, known entity type, real dates', async () => {
    const bad = [
      { taxId: '32-087608' }, { formationJurisdiction: 'TR-34' }, { formationJurisdiction: 'US-ZZ' }, { formationJurisdiction: 'us-de' },
      { entityType: 'gmbh' }, { formationDate: '2026-02-30' }, { registeredAgentName: 'x'.repeat(201) }, { registeredAgentName: 'a‮b' },
      {}, { unknown: 1 },
    ];
    for (const body of bad) {
      const r = await owner.put(`${base()}/company-profile`, body);
      assert.equal(r.statusCode, 400, `${JSON.stringify(body)} ${r.body}`);
    }
    // Türkiye şirketi: vergi kimliği serbest metin, tür tr_ltd, yer yalnız ülke.
    const tr = await owner.put(`${base(trOrg)}/company-profile`, { entityType: 'tr_ltd', formationJurisdiction: 'TR', taxId: '1234567890' });
    assert.equal(tr.statusCode, 200, tr.body);
  });

  test('tenant isolation: an outsider cannot read or write; the app role cannot write another tenant', async () => {
    assert.equal((await outsider.get(`${base()}/company-profile`)).statusCode, 404);
    assert.equal((await outsider.put(`${base()}/company-profile`, { taxId: '11-1111111' })).statusCode, 404);
    await assert.rejects(asApp(db.app, { userId: viewerId, tenantId: org }, (c) =>
      c.query(`update company_profile set tax_id = '11-1111111' where tenant_id = $1`, [org]).then((r) => { if (r.rowCount === 0) throw new Error('denied by policy'); })), /denied|permission/);
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: org }, (c) =>
      c.query(`insert into company_profile (tenant_id, tax_id) values ($1, '11-1111111')`, [otherOrg])), /row-level security|violates/);
  });
});

describe('A54 compliance calendar', () => {
  test('a Delaware C corp with foreign ownership: 1120, 5472, franchise tax and agent renewal, with sources and support', async () => {
    const c = await calendar();
    assert.deepEqual(c.support, { supported: true, reason: null });
    assert.deepEqual(c.items.map((i) => `${i.key} ${i.dueDate}`), [
      'us-de.franchise-tax:2027-03-01 2027-03-01',
      'us.form-1120:2026-12-31 2027-04-15',
      'us.form-5472:2026-12-31 2027-04-15',
      'agent-renewal:2027-09-14 2027-09-14',
    ]);
    for (const i of c.items) {
      assert.equal(i.status, 'open');
      assert.equal(i.source, 'rule');
      assert.equal(i.overdue, false);
    }
    assert.equal(c.items[1]?.extendedDueDate, '2027-10-15');
    // Varsayılan pencere bugünden; geçmiş pencerede açık öğeler gecikmiştir.
    const past = await calendar(owner, 'from=2022-01-01&to=2022-12-31');
    assert.ok(past.items.length >= 3);
    for (const i of past.items) assert.equal(i.overdue, true, i.key);
    const def = await calendar(owner, '');
    assert.ok(def.from <= def.today && def.today <= def.to);
  });

  test('window validation: bad dates, reversed, more than ten years', async () => {
    for (const q of ['from=2027-13-01&to=2027-12-31', 'from=2028-01-01&to=2027-01-01', 'from=2020-01-01&to=2031-01-02', 'from=x']) {
      const r = await owner.get(`${base()}/compliance?${q}`);
      assert.equal(r.statusCode, 400, q);
    }
  });

  test('status: owner/admin/accountant mark done or not applicable and can reopen; viewer/member cannot; only real keys', async () => {
    const key = 'us.form-1120:2026-12-31';
    for (const s of [viewer, member]) {
      assert.equal((await s.put(`${base()}/compliance/status`, { key, status: 'done', completedOn: '2027-04-10' })).statusCode, 403);
    }
    const r = await accountant.put(`${base()}/compliance/status`, { key, status: 'done', completedOn: '2027-04-10', note: 'Filed by CPA' });
    assert.equal(r.statusCode, 200, r.body);
    let item = (await calendar(viewer)).items.find((i) => i.key === key)!;
    assert.equal(item.status, 'done');
    assert.equal(item.completedOn, '2027-04-10');
    assert.equal(item.statusNote, 'Filed by CPA');
    const past = (await calendar(owner, 'from=2022-01-01&to=2022-12-31')).items[0]!;
    assert.equal((await owner.put(`${base()}/compliance/status`, { key: past.key, status: 'not_applicable', note: 'Dormant' })).statusCode, 200);
    assert.equal((await calendar(owner, 'from=2022-01-01&to=2022-12-31')).items[0]!.overdue, false);
    assert.equal((await owner.put(`${base()}/compliance/status`, { key, status: 'open' })).statusCode, 200);
    item = (await calendar()).items.find((i) => i.key === key)!;
    assert.equal(item.status, 'open');
    assert.equal(item.completedOn, null);
    for (const body of [
      { key: 'us.form-1120:2026-12-30', status: 'done', completedOn: '2027-01-01' }, // takvimde yok
      { key: 'us.form-1120:2016-12-31', status: 'done', completedOn: '2027-01-01' }, // kuruluştan önce
      { key: 'nonsense', status: 'done' },
      { key, status: 'done' }, // tamamlanma tarihi gerekli
      { key, status: 'done', completedOn: '2027-04-10', note: 'x'.repeat(501) },
      { key, status: 'later' },
    ]) {
      const res = await owner.put(`${base()}/compliance/status`, body);
      assert.ok(res.statusCode === 400 || res.statusCode === 404, `${JSON.stringify(body)} ${res.statusCode}`);
    }
    const audit = await db.owner.query(`select count(*)::int as n from audit_log where tenant_id = $1 and action = 'compliance.status_changed'`, [org]);
    assert.equal(audit.rows[0].n, 3);
  });

  test('custom items: one-off and yearly, shown in the calendar, status by key, archive hides them; roles as for status', async () => {
    assert.equal((await member.post(`${base()}/compliance/custom`, { title: 'X', dueDate: '2027-10-13', recurrence: 'none' })).statusCode, 403);
    const once = await accountant.post(`${base()}/compliance/custom`, { title: 'Stripe Atlas fee credit expires (2,500 USD)', dueDate: '2027-10-13', recurrence: 'none', note: 'Non-cash credit' });
    assert.equal(once.statusCode, 201, once.body);
    const item = CustomComplianceItem.parse(once.json());
    const yearly = CustomComplianceItem.parse((await owner.post(`${base()}/compliance/custom`, { title: 'Board meeting', dueDate: '2027-06-30', recurrence: 'yearly' })).json());
    const c = await calendar(owner, 'from=2027-01-01&to=2028-12-31');
    const custom = c.items.filter((i) => i.source === 'custom');
    assert.deepEqual(custom.map((i) => i.dueDate), ['2027-06-30', '2027-10-13', '2028-06-30']);
    const key = `custom.${item.id}:2027-10-13`;
    assert.equal(custom[1]?.key, key);
    assert.equal(custom[1]?.title.en, 'Stripe Atlas fee credit expires (2,500 USD)');
    assert.equal(custom[1]?.customId, item.id);
    assert.equal((await owner.put(`${base()}/compliance/status`, { key, status: 'done', completedOn: '2027-10-01' })).statusCode, 200);
    assert.equal((await owner.put(`${base()}/compliance/status`, { key: `custom.${yearly.id}:2027-07-01`, status: 'done', completedOn: '2027-07-01' })).statusCode, 404);
    const edit = await owner.patch(`${base()}/compliance/custom/${yearly.id}`, { title: 'Annual board meeting' });
    assert.equal(edit.statusCode, 200, edit.body);
    for (const body of [{ title: '' }, { title: 'a‮b' }, { dueDate: '2027-02-30' }, { recurrence: 'monthly' }]) {
      assert.equal((await owner.patch(`${base()}/compliance/custom/${yearly.id}`, body)).statusCode, 400, JSON.stringify(body));
    }
    assert.equal((await owner.delete(`${base()}/compliance/custom/${yearly.id}`)).statusCode, 200);
    const after = await calendar(owner, 'from=2027-01-01&to=2028-12-31');
    assert.deepEqual(after.items.filter((i) => i.source === 'custom').map((i) => i.dueDate), ['2027-10-13']);
    // Arşivlenmiş öğenin satırı silinmez (denetim izi); başka kiracının öğesi görünmez.
    const row = await db.owner.query(`select archived_at from compliance_custom_item where id = $1`, [yearly.id]);
    assert.ok(row.rows[0].archived_at);
    assert.equal((await outsider.patch(`${base(otherOrg)}/compliance/custom/${item.id}`, { title: 'hijack' })).statusCode, 404);
    assert.equal((await outsider.get(`${base()}/compliance`)).statusCode, 404);
  });

  test('unsupported company: support reason, no guessed rule items, custom items still listed', async () => {
    const c = await calendar(owner, 'from=2027-01-01&to=2027-12-31', trOrg);
    assert.deepEqual(c.support, { supported: false, reason: 'country' });
    assert.deepEqual(c.items, []);
    const none = await owner.post('/v1/organizations', { displayName: 'Empty Inc', baseCurrency: 'USD', locale: 'en', timezone: 'America/New_York', country: 'US' });
    const empty = await calendar(owner, 'from=2027-01-01&to=2027-12-31', none.json().id);
    assert.deepEqual(empty.support, { supported: false, reason: 'profile_incomplete' });
  });

  test('database: status and custom rows are tenant-scoped and need a writer role', async () => {
    await assert.rejects(asApp(db.app, { userId: viewerId, tenantId: org }, (c) =>
      c.query(`insert into compliance_status (tenant_id, item_key, status) values ($1, 'agent-renewal:2027-09-14', 'open')`, [org])), /row-level security/);
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: org }, (c) =>
      c.query(`insert into compliance_custom_item (tenant_id, title, due_date, recurrence) values ($1, 'x', '2027-01-01', 'none')`, [otherOrg])), /row-level security/);
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: org }, (c) =>
      c.query(`delete from compliance_status where tenant_id = $1`, [org])), /permission denied/);
    await assert.rejects(db.owner.query(`insert into compliance_status (tenant_id, item_key, status) values ($1, 'bad key', 'open')`, [org]), /check/);
    await assert.rejects(db.owner.query(`insert into compliance_status (tenant_id, item_key, status) values ($1, 'agent-renewal:2027-09-14', 'done')`, [org]), /check/);
  });
});
