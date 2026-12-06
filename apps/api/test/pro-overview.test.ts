// Genel bakış özeti (K149): tek, salt okunur uç `GET /v1/organizations/:id/overview`. Tutarlar mevcut rapor uçlarıyla
// aynı (bilanço, gelir tablosu, yaşlandırma); sayılar kayıt sayısı. Roller: her üye okur, denetim kaydından son hareketler
// yalnız sahip/yöneticiye; kiracı yalıtımı; boş organizasyon.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { OrganizationOverview } from '@accrora/api-client/contract';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, lastMailTo, Session, signUp, tokenFrom, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let admin: Session;
let accountant: Session;
let member: Session;
let viewer: Session;
let outsider: Session;
let org: string;
let empty: string;
let otherOrg: string;

async function join(email: string, role: string): Promise<Session> {
  const r = await owner.post(`/v1/organizations/${org}/invitations`, { email, role });
  assert.equal(r.statusCode, 201, r.body);
  const token = tokenFrom(await lastMailTo(t, email));
  const s = await signUp(t, email);
  assert.equal((await s.post('/v1/invitations/accept', { token })).statusCode, 200);
  return s;
}

async function seed(s: Session, id: string, capital: string) {
  const accounts = (await s.post(`/v1/organizations/${id}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json() as { id: string; code: string }[];
  const by = (code: string) => accounts.find((a) => a.code === code)!.id;
  const posted = (await s.post(`/v1/organizations/${id}/journal-entries`, { date: '2026-11-20', description: 'Capital', lines: [{ accountId: by('1000'), amount: capital }, { accountId: by('3000'), amount: `-${capital}` }] })).json();
  assert.equal((await s.post(`/v1/organizations/${id}/journal-entries/${posted.id}/post`)).statusCode, 200);
  const sale = (await s.post(`/v1/organizations/${id}/journal-entries`, { date: '2026-11-21', description: 'Sale', lines: [{ accountId: by('1000'), amount: '300.00' }, { accountId: by('4000'), amount: '-300.00' }] })).json();
  assert.equal((await s.post(`/v1/organizations/${id}/journal-entries/${sale.id}/post`)).statusCode, 200);
  assert.equal((await s.post(`/v1/organizations/${id}/journal-entries`, { date: '2026-11-22', description: 'Draft', lines: [{ accountId: by('1000'), amount: '1.00' }, { accountId: by('4000'), amount: '-1.00' }] })).statusCode, 201);
}

const get = (s: Session, id = org) => s.get(`/v1/organizations/${id}/overview`);

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@ov.test');
  org = (await owner.post('/v1/organizations', { displayName: 'Overview Co', baseCurrency: 'USD', locale: 'en', timezone: 'America/New_York' })).json().id;
  empty = (await owner.post('/v1/organizations', { displayName: 'Empty Co', baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul' })).json().id;
  admin = await join('admin@ov.test', 'admin');
  accountant = await join('accountant@ov.test', 'accountant');
  member = await join('member@ov.test', 'member');
  viewer = await join('viewer@ov.test', 'viewer');
  outsider = await signUp(t, 'outsider@ov-other.test');
  otherOrg = (await outsider.post('/v1/organizations', { displayName: 'Other', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id;
  await seed(owner, org, '2500.00');
  await seed(outsider, otherOrg, '9999.00');
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('overview', () => {
  test('amounts equal the existing report endpoints; counts are record counts; other tenants do not leak in', async () => {
    const r = await get(owner);
    assert.equal(r.statusCode, 200, r.body);
    const o = OrganizationOverview.parse(r.json());
    const bs = (await owner.get(`/v1/organizations/${org}/reports/balance-sheet?asOf=${o.asOf}`)).json();
    const cash = bs.assets.find((a: { code: string }) => a.code === '1000');
    assert.deepEqual(o.cash.map((c) => [c.code, c.amount]), [['1000', cash.amount]]);
    assert.equal(cash.amount, '2800.00');
    const is = (await owner.get(`/v1/organizations/${org}/reports/income-statement?from=${bs.fiscalYearStart}&to=${o.asOf}`)).json();
    assert.deepEqual([o.incomeStatement.totalIncome, o.incomeStatement.netIncome, o.incomeStatement.empty], [is.totalIncome, is.netIncome, false]);
    const ar = (await owner.get(`/v1/organizations/${org}/reports/ar-aging?asOf=${o.asOf}`)).json();
    assert.equal(o.receivables.total, ar.totals.total);
    assert.deepEqual(o.drafts, { entries: 1, documents: 0, invoices: 0 });
    assert.deepEqual(o.approvals, { entries: 0, documents: 0, invoices: 0 });
    assert.equal(o.members, 5);
    assert.equal(o.currency, 'USD');
    assert.ok(!r.body.includes('9999') && !r.body.includes('Other'));
  });

  test('every member reads it; recent activity from the audit log only for owner and admin', async () => {
    for (const [s, kind] of [[owner, 'audit'], [admin, 'audit'], [accountant, 'entries'], [member, 'entries'], [viewer, 'entries']] as const) {
      const r = await get(s);
      assert.equal(r.statusCode, 200, r.body);
      const o = OrganizationOverview.parse(r.json());
      assert.equal(o.activity.kind, kind);
      assert.ok(o.activity.items.length > 0);
      if (kind === 'entries') assert.ok(!r.body.includes('"action"'), 'no audit codes for this role');
    }
  });

  test('outsiders get 404, anonymous 401, a bad id 404', async () => {
    assert.equal((await get(outsider)).statusCode, 404);
    assert.equal((await get(owner, otherOrg)).statusCode, 404);
    assert.equal((await get(new Session(t, '10.7.7.7'))).statusCode, 401);
    assert.equal((await owner.get('/v1/organizations/nope/overview')).statusCode, 404);
  });

  test('an empty organization: zeros, no cash, no income or expenses, no lock date', async () => {
    const o = OrganizationOverview.parse((await get(owner, empty)).json());
    assert.deepEqual(o.approvals, { entries: 0, documents: 0, invoices: 0 });
    assert.deepEqual(o.drafts, { entries: 0, documents: 0, invoices: 0 });
    assert.deepEqual(o.cash, []);
    assert.equal(o.incomeStatement.empty, true);
    assert.equal(o.lockedThrough, null);
    assert.deepEqual([o.receivables.open, o.payables.open], [0, 0]);
    assert.equal(o.members, 1);
    assert.equal(o.currency, 'TRY');
  });
});
