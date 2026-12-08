// M6 planlar ve haklar (DECISIONS K210–K215): plan ve haklar yapılandırmadan (@accrora/core plans.ts; kurucu değerleri
// 2026-12-08), organizasyon başına abonelik durumu (app.organization_subscription, 0037), deneme süresi (yalnız Pro,
// 14 gün; yeni organizasyon denemeyle başlar), mevcut organizasyonlar `legacy` (sınırsız; erişim kısıtlanmaz).
// Hak denetimi tek yerde (src/entitlements.ts, inTenant'ın verdiği plan bekçisi). Zorlama ACCRORA_ENTITLEMENTS_ENFORCE ile,
// VARSAYILAN KAPALI: kapalıyken yalnız ölçer ve gösterir, hiçbir isteği reddetmez. Açıkken sınır/özellik aşımı 402
// (`plan_limit_reached`, `plan_feature_unavailable`); rol reddi önce gelir ve 403 kalır. Dışa aktarma hiçbir planda kapanmaz.
// Plan değişikliği yalnız platform yöneticisi (K110–K113 kapısı, eksik rota 404'ü); organizasyon sahibi yalnız görür.
// Testler doğrudan import etmez (henüz yokken her test ayrı başarısız olsun diye dinamik import).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addMember, asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, nextIp, PASSWORD, PUBLIC_WEB_URL, Session, signUp, type TestApp } from './helpers/app.ts';
import { freshTotp } from './helpers/totp.ts';
import { insertInvoice } from './helpers/invoicing.ts';

const apiDir = fileURLToPath(new URL('..', import.meta.url));
const UNKNOWN_ID = 'UnknownAccountId0000000000000000';
const ADMIN_IDS: string[] = [UNKNOWN_ID];

let db: TestDatabase;
let t: TestApp;
/** Aynı veritabanında zorlaması AÇIK ikinci uygulama. */
let tOn: TestApp;
let owner: Session;
let ownerId: string;
let admin: Session;
let outsider: Session;
let orgNew: string;
let orgOther: string;

const idOf = async (email: string) => (await db.owner.query(`select id from auth_user where email = $1`, [email])).rows[0].id as string;
const core = async () => (await import('@accrora/core')) as Record<string, unknown>;
/** Aynı oturum çereziyle zorlaması açık uygulamaya istek. */
const on = (s: Session) => {
  const x = new Session(tOn, s.ip);
  x.cookie = s.cookie;
  return x;
};
const base = (org: string) => `/v1/organizations/${org}`;
const sub = async (s: Session, org: string) => s.get(`${base(org)}/subscription`);

/** Test yolu: plan doğrudan tablo sahibiyle (uygulama rolünün bu tabloya yazma yetkisi yoktur). */
async function setPlan(org: string, planId: string, status = 'active') {
  await db.owner.query(
    `insert into app.organization_subscription (tenant_id, plan_id, status) values ($1, $2, $3)
     on conflict (tenant_id) do update set plan_id = excluded.plan_id, status = excluded.status, updated_at = clock_timestamp()`,
    [org, planId, status]);
}

async function enable2fa(s: Session): Promise<string> {
  const enable = await s.post('/auth/two-factor/enable', { password: PASSWORD });
  assert.equal(enable.statusCode, 200, enable.body);
  const secret = new URL(enable.json().totpURI).searchParams.get('secret')!;
  assert.equal((await s.post('/auth/two-factor/verify-totp', { code: await freshTotp(secret, -1) })).statusCode, 200);
  return secret;
}

async function signInWith2fa(email: string, secret: string): Promise<Session> {
  const s = new Session(t, nextIp());
  const first = await s.post('/auth/sign-in/email', { email, password: PASSWORD });
  assert.equal(first.json().twoFactorRedirect, true, first.body);
  assert.equal((await s.post('/auth/two-factor/verify-totp', { code: await freshTotp(secret) })).statusCode, 200);
  return s;
}

/** Hesap planı ve müşteri olan yeni bir organizasyon (API ile; yeni organizasyon Pro denemesiyle başlar). */
async function freshOrg(name: string, s: Session = owner) {
  const r = await s.post('/v1/organizations', { displayName: name, baseCurrency: 'USD', locale: 'en', timezone: 'UTC' });
  assert.equal(r.statusCode, 201, r.body);
  const id = r.json().id as string;
  const a: Record<string, string> = {};
  for (const x of (await s.post(`${base(id)}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json() as { code: string; id: string }[]) a[x.code] = x.id;
  const c = await s.post(`${base(id)}/contacts`, { kind: 'customer', name: 'Acme' });
  assert.equal(c.statusCode, 201, c.body);
  return { id, a, contact: c.json().id as string };
}

const salesBody = (contact: string, revenue: string, extra: object = {}) => ({
  kind: 'sales', contactId: contact, issueDate: '2026-12-01', dueDate: '2026-12-31', lines: [{ accountId: revenue, unitPrice: '10.00' }], ...extra,
});

before(async () => {
  db = await createTestDatabase();
  const high = 100_000;
  const limits = {
    platformLimits: { perAccountPerMinute: high, perIpPerMinute: high },
    mailLimits: { senderPerHour: high, senderPerDay: high, organizationPerHour: high, organizationPerDay: high, globalPerHour: high, globalPerDay: high },
    authLimits: { invitePerIpHour: high, invitePerIpDay: high },
  };
  t = await createTestApp(db, { platformAdminIds: ADMIN_IDS, ...limits });
  tOn = await createTestApp(db, { platformAdminIds: ADMIN_IDS, ...limits, entitlementsEnforce: true });
  owner = await signUp(t, 'owner@plans.test');
  ownerId = await idOf('owner@plans.test');
  outsider = await signUp(t, 'outsider@plans.test');
  const setup = await signUp(t, 'admin@plans.test');
  ADMIN_IDS.push(await idOf('admin@plans.test'));
  admin = await signInWith2fa('admin@plans.test', await enable2fa(setup));
  const o = await freshOrg('New Co');
  orgNew = o.id;
  orgOther = (await freshOrg('Other Co', outsider)).id;
});

after(async () => {
  await tOn?.close();
  await t?.close();
  await db?.close();
});

// ---------------------------------------------------------------- yapılandırma
describe('plan configuration (founder values, 2026-12-08)', () => {
  test('starter, pro and business carry the founder limits, features and prices in minor units (bigint)', async () => {
    const { plans } = await core() as { plans: Record<string, { name: string; offered: boolean; price: { currency: string; monthlyMinor: bigint; yearlyMinor: bigint } | null; features: Record<string, boolean>; limits: Record<string, number | null> }> };
    assert.ok(plans, 'plans exported from @accrora/core');
    assert.deepEqual(Object.keys(plans).sort(), ['business', 'legacy', 'pro', 'starter']);
    assert.deepEqual(plans.starter!.price, { currency: 'USD', monthlyMinor: 0n, yearlyMinor: 0n });
    assert.deepEqual(plans.pro!.price, { currency: 'USD', monthlyMinor: 1200n, yearlyMinor: 12000n });
    assert.deepEqual(plans.business!.price, { currency: 'USD', monthlyMinor: 2900n, yearlyMinor: 29000n });
    assert.equal(typeof plans.pro!.price!.monthlyMinor, 'bigint');
    assert.deepEqual(plans.starter!.limits, { members: 2, salesInvoicesPerMonth: 20 });
    assert.deepEqual(plans.pro!.limits, { members: 5, salesInvoicesPerMonth: null });
    assert.deepEqual(plans.business!.limits, { members: 15, salesInvoicesPerMonth: null });
    assert.deepEqual(plans.starter!.features, { bankReconciliation: false, multiCurrency: false, approvals: false });
    assert.deepEqual(plans.pro!.features, { bankReconciliation: true, multiCurrency: true, approvals: false });
    assert.deepEqual(plans.business!.features, { bankReconciliation: true, multiCurrency: true, approvals: true });
  });

  test('legacy is unlimited with every feature, not offered and has no price; export is never an entitlement', async () => {
    const { plans, planFeatures } = await core() as { plans: Record<string, { offered: boolean; price: unknown; features: Record<string, boolean>; limits: Record<string, number | null> }>; planFeatures: string[] };
    assert.equal(plans.legacy!.offered, false);
    assert.equal(plans.legacy!.price, null);
    assert.ok(Object.values(plans.legacy!.limits).every((v) => v === null));
    assert.ok(Object.values(plans.legacy!.features).every((v) => v === true));
    assert.ok(Array.isArray(planFeatures) && !planFeatures.some((f) => /export/i.test(f)), 'export is not a plan feature');
  });

  test('trial is 14 days and only on Pro; the default plan for organizations without a subscription is legacy; Starter has no Stripe mapping', async () => {
    const { plans, planSettings, assertValidPlans } = await core() as { plans: Record<string, { trial: boolean; stripe: unknown }>; planSettings: { trialDays: number; trialPlan: string; defaultPlan: string }; assertValidPlans: () => void };
    assert.equal(planSettings.trialDays, 14);
    assert.equal(planSettings.trialPlan, 'pro');
    assert.equal(planSettings.defaultPlan, 'legacy');
    assert.deepEqual(Object.entries(plans).filter(([, p]) => p.trial).map(([k]) => k), ['pro']);
    // Stripe eşlemesi lookup_key ile (ayrıntı ve tutar denetimi packages/core/test/plans.test.ts); Starter ve legacy'de yok.
    assert.equal(plans.starter!.stripe, null);
    assert.equal(plans.legacy!.stripe, null);
    assertValidPlans();
  });

  test('ACCRORA_ENTITLEMENTS_ENFORCE is off unless explicitly 1/true; anything else stops the server', async () => {
    const { parseEntitlementsEnforce } = await import('../src/entitlements.ts' as string) as { parseEntitlementsEnforce: (v: string | undefined) => boolean };
    for (const off of [undefined, '', '0', 'false']) assert.equal(parseEntitlementsEnforce(off), false, String(off));
    for (const yes of ['1', 'true']) assert.equal(parseEntitlementsEnforce(yes), true, yes);
    for (const bad of ['yes', 'TRUE ', 'on', '2']) assert.throws(() => parseEntitlementsEnforce(bad), /ACCRORA_ENTITLEMENTS_ENFORCE/);
  });
});

// ---------------------------------------------------------------- varsayılanlar
describe('defaults: existing organizations keep full access, new ones start a Pro trial', () => {
  test('a new organization starts trialing on Pro for 14 days; the owner sees plan, trial, usage and that enforcement is off', async () => {
    const r = await sub(owner, orgNew);
    assert.equal(r.statusCode, 200, r.body);
    const v = r.json();
    assert.equal(v.plan.id, 'pro');
    assert.equal(v.plan.name, 'Pro');
    assert.equal(v.status, 'trialing');
    assert.equal(v.enforced, false);
    const days = (Date.parse(v.trial.endsAt) - Date.parse(v.trial.startedAt)) / 86_400_000;
    assert.equal(days, 14);
    assert.equal(v.trial.expired, false);
    assert.ok(v.trial.daysLeft >= 13 && v.trial.daysLeft <= 14, String(v.trial.daysLeft));
    assert.deepEqual(v.features, { bankReconciliation: true, multiCurrency: true, approvals: false });
    assert.deepEqual(v.limits.members, { limit: 5, used: 1 });
    assert.deepEqual(v.limits.salesInvoicesPerMonth, { limit: null, used: 0 });
    // Fiyat uygulama içinde gösterilmez (yayımlanmaz).
    assert.doesNotMatch(r.body, /price|monthly|yearly|1200|stripe/i);
  });

  test('an organization without a subscription row (created before this branch) is legacy: unlimited, every feature', async () => {
    const id = (await asApp(db.app, { userId: ownerId }, (c) => c.query(`select app.create_organization('Old Co', null, 'USD', 'en', 'UTC') as id`))).rows[0].id as string;
    await db.owner.query(`delete from app.organization_subscription where tenant_id = $1`, [id]);
    const v = (await sub(owner, id)).json();
    assert.equal(v.plan.id, 'legacy');
    assert.equal(v.status, 'active');
    assert.equal(v.trial, null);
    assert.deepEqual(v.features, { bankReconciliation: true, multiCurrency: true, approvals: true });
    assert.deepEqual(v.limits.members, { limit: null, used: 1 });
  });

  test('upgrading from 0036 gives every existing organization the legacy plan (active), nothing else changes', async () => {
    const { bootstrapCluster, createDatabase, dropDatabase } = await import('../src/db/bootstrap.ts');
    const { runMigrations } = await import('../src/db/migrate.ts');
    const { default: pg } = await import('pg');
    const { mkdir, writeFile, copyFile, readFile, rm } = await import('node:fs/promises');
    const adminUrl = process.env.DATABASE_ADMIN_URL!;
    const ownerPassword = process.env.ACCRORA_OWNER_PASSWORD!;
    const appPassword = process.env.ACCRORA_APP_PASSWORD!;
    const name = `accrora_test_upgrade_${randomBytes(4).toString('hex')}`;
    const url = (user: string, password: string) => { const u = new URL(adminUrl); u.username = user; u.password = password; u.pathname = `/${name}`; return u.toString(); };
    const old = join(apiDir, `.upgrade-${randomBytes(4).toString('hex')}`);
    await mkdir(join(old, 'meta'), { recursive: true });
    const journal = JSON.parse(await readFile(join(apiDir, 'drizzle/meta/_journal.json'), 'utf8'));
    journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 36);
    await writeFile(join(old, 'meta/_journal.json'), JSON.stringify(journal));
    for (const e of journal.entries) await copyFile(join(apiDir, 'drizzle', `${e.tag}.sql`), join(old, `${e.tag}.sql`));
    await bootstrapCluster(adminUrl, { ownerPassword, appPassword });
    await createDatabase(adminUrl, name);
    const ownerPool = new pg.Pool({ connectionString: url('accrora_owner', ownerPassword) });
    const appPool = new pg.Pool({ connectionString: url('accrora_app', appPassword) });
    try {
      await runMigrations(url('accrora_owner', ownerPassword), old);
      await ownerPool.query(`insert into auth_user (id, name, email, email_verified) values ('u36', 'U36', 'u36@u.test', true)`);
      const c = await appPool.connect();
      const ids: string[] = [];
      try {
        await c.query('begin');
        await c.query(`select set_config('app.user_id', 'u36', true)`);
        for (const n of ['A', 'B']) ids.push((await c.query(`select app.create_organization($1, null, 'USD', 'en', 'UTC', null) as id`, [n])).rows[0].id);
        await c.query('commit');
      } finally { c.release(); }
      await runMigrations(url('accrora_owner', ownerPassword));
      const rows = await ownerPool.query(`select tenant_id, plan_id, status, trial_ends_at from app.organization_subscription order by tenant_id`);
      assert.deepEqual(rows.rows.map((r) => [r.tenant_id, r.plan_id, r.status, r.trial_ends_at]).sort(), ids.map((id) => [id, 'legacy', 'active', null]).sort());
    } finally {
      await ownerPool.end();
      await appPool.end();
      await dropDatabase(adminUrl, name);
      await rm(old, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------- görüntüleme yetkisi ve kiracı yalıtımı
describe('who sees the plan; tenant isolation', () => {
  test('owner and admin see it; accountant, member and viewer get 403; a non-member 404; no session 401', async () => {
    for (const role of ['admin', 'accountant', 'member', 'viewer']) {
      const email = `${role}-member@plans.test`;
      const s = await signUp(t, email);
      await addMember(db, ownerId, orgNew, await idOf(email), email, role);
      const r = await sub(s, orgNew);
      assert.equal(r.statusCode, role === 'admin' ? 200 : 403, `${role} ${r.body}`);
    }
    await db.owner.query(`delete from membership where tenant_id = $1 and role <> 'owner'`, [orgNew]);
    assert.equal((await sub(outsider, orgNew)).statusCode, 404);
    assert.equal((await sub(new Session(t, nextIp()), orgNew)).statusCode, 401);
    // Başka kiracının sahibi kendi organizasyonunu görür, bizimkini görmez.
    assert.equal((await sub(outsider, orgOther)).statusCode, 200);
    assert.equal((await sub(owner, orgOther)).statusCode, 404);
  });

  test('RLS: the application role in tenant B context sees only B’s subscription row, never A’s', async () => {
    const outsiderId = await idOf('outsider@plans.test');
    const seen = await asApp(db.app, { userId: outsiderId, tenantId: orgOther }, (c) => c.query(`select tenant_id from app.organization_subscription`));
    assert.deepEqual(seen.rows.map((r) => r.tenant_id), [orgOther]);
    const cross = await asApp(db.app, { userId: outsiderId, tenantId: orgNew }, (c) => c.query(`select tenant_id from app.organization_subscription`));
    assert.deepEqual(cross.rows, []);
    // Kullanım sayacı da başka kiracı için çalışmaz.
    await assert.rejects(asApp(db.app, { userId: outsiderId, tenantId: orgNew }, (c) => c.query(`select app.subscription_usage($1::uuid)`, [orgNew])));
  });

  test('the organization owner cannot change the plan: no tenant write route, no table write, no trial restart', async () => {
    for (const method of ['PUT', 'PATCH', 'POST', 'DELETE']) {
      const r = await owner.request({ method, url: `${base(orgNew)}/subscription`, ...(method === 'DELETE' ? {} : { payload: { planId: 'business', status: 'active' } }) });
      assert.equal(r.statusCode, 404, method);
    }
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: orgNew }, (c) => c.query(`update app.organization_subscription set plan_id = 'business' where tenant_id = $1`, [orgNew])), /permission denied/);
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: orgNew }, (c) => c.query(`insert into app.organization_subscription (tenant_id, plan_id, status) values ($1, 'business', 'active')`, [orgNew])), /permission denied/);
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: orgNew }, (c) => c.query(`delete from app.organization_subscription where tenant_id = $1`, [orgNew])), /permission denied/);
    // Denemeyi yeniden başlatma (süreyi uzatma) yok: satır varken başlatma işlevi reddeder.
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: orgNew }, (c) => c.query(`select app.subscription_start_trial($1::uuid, 'pro', 365)`, [orgNew])), /subscription_exists/);
    // Platform işlevi platform oturumu olmadan çalışmaz.
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: orgNew }, (c) => c.query(
      `select app.platform_subscription_set('nosession', null, null, $1::uuid, 'business', 'active', null)`, [orgNew])), /platform_forbidden/);
    assert.equal((await sub(owner, orgNew)).json().plan.id, 'pro');
  });
});

// ---------------------------------------------------------------- zorlama KAPALI (varsayılan)
describe('enforcement off (default): measures, never rejects', () => {
  let o: Awaited<ReturnType<typeof freshOrg>>;
  before(async () => {
    o = await freshOrg('Starter Off');
    await setPlan(o.id, 'starter');
  });

  test('over the member limit: invitations still succeed and the card shows usage above the limit', async () => {
    for (const n of [1, 2, 3]) {
      const r = await owner.post(`${base(o.id)}/invitations`, { email: `off${n}@plans.test`, role: 'member' });
      assert.equal(r.statusCode, 201, r.body);
    }
    const v = (await sub(owner, o.id)).json();
    assert.equal(v.enforced, false);
    assert.deepEqual(v.limits.members, { limit: 2, used: 4 });
    assert.deepEqual(v.over, ['members']);
  });

  test('over the invoice limit, a foreign currency, approvals and bank writes all go through on Starter', async () => {
    await asApp(db.app, { userId: ownerId, tenantId: o.id }, async (c) => {
      for (let i = 0; i < 20; i++) await insertInvoice(c, o.id, { contact: o.contact, control: o.a['1200']!, lines: [[o.a['4000']!, 1, 100]] });
    });
    assert.equal((await owner.post(`${base(o.id)}/invoices`, salesBody(o.contact, o.a['4000']!))).statusCode, 201);
    assert.equal((await owner.post(`${base(o.id)}/invoices`, salesBody(o.contact, o.a['4000']!, { currency: 'EUR', exchangeRate: '1.1' }))).statusCode, 201);
    assert.equal((await owner.patch(`${base(o.id)}/ledger/settings`, { requireApproval: true })).statusCode, 200);
    assert.equal((await owner.patch(`${base(o.id)}/ledger/settings`, { requireApproval: false })).statusCode, 200);
    const bank = await owner.post(`${base(o.id)}/bank/matches/${randomUUID()}/remove`, {});
    assert.notEqual(bank.statusCode, 402, bank.body);
    const v = (await sub(owner, o.id)).json();
    assert.deepEqual(v.limits.salesInvoicesPerMonth, { limit: 20, used: 22 });
  });

  test('an expired trial changes nothing while enforcement is off; the card says it expired', async () => {
    const x = await freshOrg('Expired Trial');
    await db.owner.query(`update app.organization_subscription set trial_started_at = now() - interval '20 days', trial_ends_at = now() - interval '6 days' where tenant_id = $1`, [x.id]);
    const v = (await sub(owner, x.id)).json();
    assert.equal(v.status, 'trialing');
    assert.equal(v.trial.expired, true);
    assert.equal(v.trial.daysLeft, 0);
    assert.equal((await owner.post(`${base(x.id)}/invoices`, salesBody(x.contact, x.a['4000']!, { currency: 'EUR', exchangeRate: '1.1' }))).statusCode, 201);
    assert.equal((await owner.post(`${base(x.id)}/invitations`, { email: 'expired@plans.test', role: 'member' })).statusCode, 201);
  });
});

// ---------------------------------------------------------------- zorlama AÇIK
describe('enforcement on: 402 with a clear code; role checks first; legacy and export never blocked', () => {
  test('the card says enforcement is on', async () => {
    assert.equal((await sub(on(owner), orgNew)).json().enforced, true);
  });

  test('Starter: the third member (members + pending invitations) is refused with 402 plan_limit_reached; nothing is created', async () => {
    const o = await freshOrg('Starter Members');
    await setPlan(o.id, 'starter');
    const s = on(owner);
    assert.equal((await s.post(`${base(o.id)}/invitations`, { email: 'm1@plans.test', role: 'member' })).statusCode, 201);
    const r = await s.post(`${base(o.id)}/invitations`, { email: 'm2@plans.test', role: 'member' });
    assert.equal(r.statusCode, 402, r.body);
    assert.equal(r.json().error.code, 'plan_limit_reached');
    assert.equal(r.json().error.entitlement, 'members');
    assert.equal(r.json().error.limit, 2);
    assert.match(r.json().error.message, /plan/i);
    const n = await db.owner.query(`select count(*)::int as n from invitation where tenant_id = $1 and email = 'm2@plans.test'`, [o.id]);
    assert.equal(n.rows[0].n, 0);
    await tOn.mailIdle();
    assert.equal(tOn.mailer.sent.filter((m) => m.to === 'm2@plans.test').length, 0);
  });

  test('Starter: the 21st sales invoice this month is refused; supplier bills do not count', async () => {
    const o = await freshOrg('Starter Invoices');
    await setPlan(o.id, 'starter');
    const vendor = (await owner.post(`${base(o.id)}/contacts`, { kind: 'vendor', name: 'Cloud' })).json().id as string;
    await asApp(db.app, { userId: ownerId, tenantId: o.id }, async (c) => {
      for (let i = 0; i < 20; i++) await insertInvoice(c, o.id, { contact: o.contact, control: o.a['1200']!, lines: [[o.a['4000']!, 1, 100]] });
      await insertInvoice(c, o.id, { kind: 'bill', contact: vendor, control: o.a['2000']!, lines: [[o.a['6000']!, 1, 100]] });
    });
    const r = await on(owner).post(`${base(o.id)}/invoices`, salesBody(o.contact, o.a['4000']!));
    assert.equal(r.statusCode, 402, r.body);
    assert.equal(r.json().error.code, 'plan_limit_reached');
    assert.equal(r.json().error.entitlement, 'salesInvoicesPerMonth');
    const bill = await on(owner).post(`${base(o.id)}/invoices`, { kind: 'bill', supplierReference: 'B-9', contactId: vendor, issueDate: '2026-12-01', dueDate: '2026-12-31', lines: [{ accountId: o.a['6000'], unitPrice: '5.00' }] });
    assert.equal(bill.statusCode, 201, bill.body);
    assert.deepEqual((await sub(owner, o.id)).json().limits.salesInvoicesPerMonth, { limit: 20, used: 20 });
  });

  test('Starter: bank writes and bank statement imports need bankReconciliation (402); reading bank pages still works', async () => {
    const o = await freshOrg('Starter Bank');
    await setPlan(o.id, 'starter');
    const r = await on(owner).post(`${base(o.id)}/bank/matches/${randomUUID()}/remove`, {});
    assert.equal(r.statusCode, 402, r.body);
    assert.equal(r.json().error.code, 'plan_feature_unavailable');
    assert.equal(r.json().error.feature, 'bankReconciliation');
    const up = await on(owner).request({
      method: 'POST', url: `${base(o.id)}/imports?kind=bank_statement&accountId=${o.a['1010']}`, payload: Buffer.from('Date;Description;Amount\r\n01.12.2026;X;1,00'),
      headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'bank.csv' },
    });
    assert.equal(up.statusCode, 402, up.body);
    assert.equal((await on(owner).get(`${base(o.id)}/bank/accounts`)).statusCode, 200);
    // Hesap planı içe aktarma her planda açık.
    const csv = await on(owner).request({
      method: 'POST', url: `${base(o.id)}/imports?kind=contacts`, payload: Buffer.from('name,kind\r\nBeta,customer'),
      headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'c.csv' },
    });
    assert.equal(csv.statusCode, 201, csv.body);
  });

  test('Starter: foreign-currency invoices, documents and accounts need multiCurrency (402); base currency works', async () => {
    const o = await freshOrg('Starter FX');
    await setPlan(o.id, 'starter');
    const s = on(owner);
    const inv = await s.post(`${base(o.id)}/invoices`, salesBody(o.contact, o.a['4000']!, { currency: 'EUR', exchangeRate: '1.1' }));
    assert.equal(inv.statusCode, 402, inv.body);
    assert.equal(inv.json().error.feature, 'multiCurrency');
    const doc = await s.post(`${base(o.id)}/documents`, { kind: 'expense', date: '2026-12-01', amount: '10.00', categoryAccountId: o.a['6000'], paymentAccountId: o.a['1010'], currency: 'EUR', exchangeRate: '1.1' });
    assert.equal(doc.statusCode, 402, doc.body);
    const account = await s.post(`${base(o.id)}/accounts`, { code: '1020', name: 'EUR bank', type: 'asset', subtype: 'cash_bank', currency: 'EUR' });
    assert.equal(account.statusCode, 402, account.body);
    assert.equal((await s.post(`${base(o.id)}/accounts`, { code: '1021', name: 'Second bank', type: 'asset', subtype: 'cash_bank' })).statusCode, 201);
    assert.equal((await s.post(`${base(o.id)}/invoices`, salesBody(o.contact, o.a['4000']!))).statusCode, 201);
    assert.equal((await s.post(`${base(o.id)}/documents`, { kind: 'expense', date: '2026-12-01', amount: '10.00', categoryAccountId: o.a['6000'], paymentAccountId: o.a['1010'] })).statusCode, 201);
  });

  test('Pro: turning on four-eyes approval needs Business (402); turning it off is always allowed; Business may turn it on', async () => {
    const o = await freshOrg('Pro Approvals');
    await setPlan(o.id, 'pro');
    const r = await on(owner).patch(`${base(o.id)}/ledger/settings`, { requireApproval: true });
    assert.equal(r.statusCode, 402, r.body);
    assert.equal(r.json().error.feature, 'approvals');
    assert.equal((await on(owner).patch(`${base(o.id)}/ledger/settings`, { requireApproval: false })).statusCode, 200);
    assert.equal((await on(owner).patch(`${base(o.id)}/ledger/settings`, { fiscalYearStartMonth: 4 })).statusCode, 200);
    await setPlan(o.id, 'business');
    assert.equal((await on(owner).patch(`${base(o.id)}/ledger/settings`, { requireApproval: true })).statusCode, 200);
  });

  test('Pro: the sixth member is refused; Business allows up to 15', async () => {
    const o = await freshOrg('Pro Members');
    await setPlan(o.id, 'pro');
    for (let n = 1; n <= 4; n++) assert.equal((await on(owner).post(`${base(o.id)}/invitations`, { email: `p${n}@plans.test`, role: 'member' })).statusCode, 201);
    assert.equal((await on(owner).post(`${base(o.id)}/invitations`, { email: 'p5@plans.test', role: 'member' })).statusCode, 402);
    await setPlan(o.id, 'business');
    assert.equal((await on(owner).post(`${base(o.id)}/invitations`, { email: 'p5@plans.test', role: 'member' })).statusCode, 201);
  });

  test('role checks come first: a viewer on Starter gets 403 forbidden, not 402', async () => {
    const o = await freshOrg('Starter Roles');
    await setPlan(o.id, 'starter');
    const viewer = await signUp(t, 'viewer2@plans.test');
    await addMember(db, ownerId, o.id, await idOf('viewer2@plans.test'), 'viewer2@plans.test', 'viewer');
    const r = await on(viewer).post(`${base(o.id)}/bank/matches/${randomUUID()}/remove`, {});
    assert.equal(r.statusCode, 403);
    assert.equal(r.json().error.code, 'forbidden');
  });

  test('legacy organizations are never restricted, even with enforcement on', async () => {
    const o = await freshOrg('Legacy On');
    await setPlan(o.id, 'legacy');
    await asApp(db.app, { userId: ownerId, tenantId: o.id }, async (c) => {
      for (let i = 0; i < 25; i++) await insertInvoice(c, o.id, { contact: o.contact, control: o.a['1200']!, lines: [[o.a['4000']!, 1, 100]] });
    });
    const s = on(owner);
    assert.equal((await s.post(`${base(o.id)}/invoices`, salesBody(o.contact, o.a['4000']!, { currency: 'EUR', exchangeRate: '1.1' }))).statusCode, 201);
    for (let n = 1; n <= 16; n++) assert.equal((await s.post(`${base(o.id)}/invitations`, { email: `l${n}@plans.test`, role: 'member' })).statusCode, 201, String(n));
    assert.equal((await s.patch(`${base(o.id)}/ledger/settings`, { requireApproval: true })).statusCode, 200);
    assert.notEqual((await s.post(`${base(o.id)}/bank/matches/${randomUUID()}/remove`, {})).statusCode, 402);
  });

  test('data export is open on every plan and status (Starter, canceled, past due)', async () => {
    for (const [plan, status] of [['starter', 'active'], ['starter', 'canceled'], ['pro', 'past_due']] as const) {
      const o = await freshOrg(`Export ${plan} ${status}`);
      await setPlan(o.id, plan, status);
      const r = await on(owner).post(`${base(o.id)}/export`, {});
      assert.equal(r.statusCode, 201, `${plan} ${status} ${r.body}`);
    }
  });

  test('TR and EN messages exist for both error codes and the plan card', async () => {
    const { catalogs } = await import('@accrora/i18n');
    for (const l of ['tr', 'en'] as const) {
      const c = catalogs[l] as Record<string, string>;
      for (const k of ['ledger.error.plan_limit_reached', 'ledger.error.plan_feature_unavailable', 'plan.title', 'plan.enforcementOff', 'plan.enforcementOn', 'plan.trial.daysLeft', 'plan.trial.expired']) {
        assert.ok(typeof c[k] === 'string' && c[k]!.length > 0, `${l} ${k}`);
      }
    }
    assert.match((catalogs.tr as Record<string, string>)['ledger.error.plan_limit_reached']!, /plan/i);
  });
});

// ---------------------------------------------------------------- platform yöneticisi
describe('plan change: platform administrators only (K110–K113 gate)', () => {
  const url = () => `/v1/platform/organizations/${orgOther}/subscription`;

  test('everyone else gets the missing-route 404 (owner, outsider, signed out, wrong origin)', async () => {
    for (const s of [owner, outsider, new Session(t, nextIp())]) {
      assert.equal((await s.get(url())).statusCode, 404);
      assert.equal((await s.post(url(), { planId: 'business', status: 'active' })).statusCode, 404);
    }
    const evil = await admin.request({ method: 'POST', url: url(), payload: { planId: 'business', status: 'active' }, headers: { origin: `${PUBLIC_WEB_URL}.evil.test` } });
    assert.equal(evil.statusCode, 404);
    assert.equal((await sub(outsider, orgOther)).json().plan.id, 'pro');
  });

  test('the admin sees and changes the plan; the change and the view are in the platform audit log; the owner sees the new plan', async () => {
    const g = await admin.get(url());
    assert.equal(g.statusCode, 200, g.body);
    assert.equal(g.json().plan.id, 'pro');
    assert.equal(g.json().status, 'trialing');
    const r = await admin.post(url(), { planId: 'business', status: 'active' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().plan.id, 'business');
    assert.equal(r.json().status, 'active');
    const v = (await sub(outsider, orgOther)).json();
    assert.equal(v.plan.id, 'business');
    assert.equal(v.limits.members.limit, 15);
    const adminId = await idOf('admin@plans.test');
    const log = (await db.owner.query(`select action, metadata from app.platform_audit_log where actor_user_id = $1 and action like 'platform.subscription.%' order by id`, [adminId])).rows;
    assert.deepEqual(log.map((x) => x.action), ['platform.subscription.view', 'platform.subscription.set']);
    assert.equal(log[1].metadata.organization_id, orgOther);
    assert.equal(log[1].metadata.plan_id, 'business');
    assert.equal(log[1].metadata.status, 'active');
  });

  test('a trial set by the admin uses the configured length unless trialDays is given', async () => {
    const r = await admin.post(url(), { planId: 'pro', status: 'trialing' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal((Date.parse(r.json().trial.endsAt) - Date.parse(r.json().trial.startedAt)) / 86_400_000, 14);
    const r2 = await admin.post(url(), { planId: 'pro', status: 'trialing', trialDays: 30 });
    assert.equal((Date.parse(r2.json().trial.endsAt) - Date.parse(r2.json().trial.startedAt)) / 86_400_000, 30);
  });

  test('bad input: unknown plan, unknown status, trialDays without trialing, extra fields → 400; unknown organization → 404', async () => {
    for (const body of [{ planId: 'gold', status: 'active' }, { planId: 'pro', status: 'paused' }, { planId: 'pro', status: 'active', trialDays: 5 },
      { planId: 'pro', status: 'trialing', trialDays: 0 }, { planId: 'pro', status: 'active', price: 1 }]) {
      assert.equal((await admin.post(url(), body)).statusCode, 400, JSON.stringify(body));
    }
    assert.equal((await admin.post(`/v1/platform/organizations/${randomUUID()}/subscription`, { planId: 'pro', status: 'active' })).statusCode, 404);
    assert.equal((await admin.get(`/v1/platform/organizations/${randomUUID()}/subscription`)).statusCode, 404);
  });
});
