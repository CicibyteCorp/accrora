// Şirket profili (K147): yapılandırılmış adres (sokak, adres satırı 2, şehir, eyalet/il, posta kodu; ülke mevcut
// `country` sütunu) ve saat diliminin kanonik IANA adıyla saklanması. Yetki ve kiracı yalıtımı, köken kuralı,
// eski organizasyonların (adressiz, eski saat dilimi adlı) geçerli kalması ve veritabanı kısıtları.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Organization, OrganizationSettings } from '@accrora/api-client/contract';
import { asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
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
let otherOrg: string;

const FOUNDER = { line1: '2810 N Church St', line2: 'STE 91955', city: 'Wilmington', region: 'DE', postalCode: '19802' };
const settingsUrl = (id = org) => `/v1/organizations/${id}/settings`;

async function join(email: string, role: string): Promise<Session> {
  const r = await owner.post(`/v1/organizations/${org}/invitations`, { email, role });
  assert.equal(r.statusCode, 201, r.body);
  const token = tokenFrom(await lastMailTo(t, email));
  const s = await signUp(t, email);
  assert.equal((await s.post('/v1/invitations/accept', { token })).statusCode, 200);
  return s;
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@pro.test');
  const r = await owner.post('/v1/organizations', {
    displayName: 'CiciByte Technology', legalName: 'CiciByte Technology, Inc.', baseCurrency: 'USD', locale: 'en',
    timezone: 'America/New_York', country: 'US', address: FOUNDER,
  });
  assert.equal(r.statusCode, 201, r.body);
  org = r.json().id;
  admin = await join('admin@pro.test', 'admin');
  accountant = await join('accountant@pro.test', 'accountant');
  member = await join('member@pro.test', 'member');
  viewer = await join('viewer@pro.test', 'viewer');
  outsider = await signUp(t, 'outsider@pro-other.test');
  otherOrg = (await outsider.post('/v1/organizations', { displayName: 'Other', baseCurrency: 'EUR', locale: 'en', timezone: 'UTC' })).json().id;
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('company address', () => {
  test('the address given at creation is stored and returned with the organization and its settings', async () => {
    const o = Organization.parse((await owner.get(`/v1/organizations/${org}`)).json());
    assert.deepEqual(o.address, FOUNDER);
    assert.equal(o.country, 'US');
    assert.equal(o.timezone, 'America/New_York');
    const s = OrganizationSettings.parse((await viewer.get(settingsUrl())).json());
    assert.deepEqual(s.address, FOUNDER);
    const list = (await member.get('/v1/organizations')).json() as { id: string; address: unknown }[];
    assert.deepEqual(list.find((x) => x.id === org)?.address, FOUNDER);
  });

  test('an organization without an address (older clients, older rows) is valid: address is null', async () => {
    const o = Organization.parse((await outsider.get(`/v1/organizations/${otherOrg}`)).json());
    assert.equal(o.address, null);
    const s = OrganizationSettings.parse((await outsider.get(settingsUrl(otherOrg))).json());
    assert.equal(s.address, null);
  });

  test('a row created by the older five-argument setup function stays valid and keeps an old time zone name', async () => {
    const userId = (await db.owner.query(`select created_by from organization where id = $1`, [otherOrg])).rows[0].created_by as string;
    const id = await asApp(db.app, { userId }, async (c) =>
      (await c.query(`select app.create_organization('Legacy', null, 'EUR', 'en', 'Europe/Kiev') as id`)).rows[0].id as string);
    const o = Organization.parse((await outsider.get(`/v1/organizations/${id}`)).json());
    assert.equal(o.timezone, 'Europe/Kiev');
    assert.equal(o.address, null);
    assert.equal(o.country, null);
    // Eski adla kayıtlı organizasyon başka bir ayarı değiştirince saat dilimi olduğu gibi kalır.
    const r = await outsider.patch(settingsUrl(id), { address: { city: 'Kyiv' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(OrganizationSettings.parse(r.json()).timezone, 'Europe/Kiev');
  });

  test('owner and admin can change the address; blank parts become null; the change is audited once without values', async () => {
    let r = await admin.patch(settingsUrl(), { address: { ...FOUNDER, line2: '  ', city: ' Wilmington ' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(OrganizationSettings.parse(r.json()).address, { ...FOUNDER, line2: null });
    r = await owner.patch(settingsUrl(), { address: FOUNDER });
    assert.equal(r.statusCode, 200, r.body);
    const audit = (await owner.get(`/v1/organizations/${org}/audit`)).json() as { action: string; metadata: { changes?: Record<string, unknown> } }[];
    const changed = audit.filter((a) => a.action === 'organization.settings_changed' && a.metadata.changes?.address);
    assert.equal(changed.length, 2);
    // Adres değerleri denetim kaydına yazılmaz; yalnız değişen alanların adları.
    assert.deepEqual(changed[0]!.metadata.changes!.address, { fields: ['line2'] });
    assert.ok(!JSON.stringify(changed).includes('Church'));
    // Aynı adresi yeniden göndermek kayıt açmaz.
    r = await owner.patch(settingsUrl(), { address: FOUNDER });
    const again = (await owner.get(`/v1/organizations/${org}/audit`)).json() as { action: string; metadata: { changes?: Record<string, unknown> } }[];
    assert.equal(again.filter((a) => a.action === 'organization.settings_changed' && a.metadata.changes?.address).length, 2);
  });

  test('the address can be cleared with null', async () => {
    const r = await outsider.patch(settingsUrl(otherOrg), { address: { city: 'Berlin', postalCode: '10115' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(OrganizationSettings.parse(r.json()).address, { line1: null, line2: null, city: 'Berlin', region: null, postalCode: '10115' });
    const c = await outsider.patch(settingsUrl(otherOrg), { address: null });
    assert.equal(c.statusCode, 200, c.body);
    assert.equal(OrganizationSettings.parse(c.json()).address, null);
  });

  test('accountant, member and viewer cannot change the address; outsiders get 404', async () => {
    for (const s of [accountant, member, viewer]) {
      assert.equal((await s.patch(settingsUrl(), { address: { city: 'Elsewhere' } })).statusCode, 403);
    }
    assert.equal((await outsider.patch(settingsUrl(), { address: { city: 'Elsewhere' } })).statusCode, 404);
    assert.equal((await outsider.get(settingsUrl())).statusCode, 404);
    assert.equal((await owner.patch(settingsUrl(otherOrg), { address: { city: 'X' } })).statusCode, 404);
    const o = Organization.parse((await owner.get(`/v1/organizations/${org}`)).json());
    assert.equal(o.address?.city, 'Wilmington');
  });

  test('origin rule: a cross-origin or originless address change is refused', async () => {
    for (const origin of ['http://evil.test', 'null']) {
      const r = await owner.request({ method: 'PATCH', url: settingsUrl(), payload: { address: { city: 'Evil' } }, headers: { origin } });
      assert.equal(r.statusCode, 403, origin);
      assert.equal(r.json().error.code, 'origin_forbidden');
    }
    const create = await owner.request({ method: 'POST', url: '/v1/organizations', headers: { origin: 'http://evil.test' },
      payload: { displayName: 'X', baseCurrency: 'USD', locale: 'en', timezone: 'UTC', address: FOUNDER } });
    assert.equal(create.statusCode, 403);
  });

  test('invalid addresses are refused: unknown keys, too long, control or direction characters, wrong types', async () => {
    const bad: unknown[] = [
      { street: 'x' }, { line1: 'x'.repeat(201) }, { city: 'a'.repeat(101) }, { region: 'r'.repeat(101) },
      { postalCode: '1'.repeat(21) }, { line1: 'a\u0000b' }, { city: 'Wil\nmington' }, { line2: 'a‮b' }, { city: 7 }, 'Main St',
    ];
    for (const address of bad) {
      const r = await owner.patch(settingsUrl(), { address });
      assert.equal(r.statusCode, 400, `${JSON.stringify(address)} ${r.body}`);
      const c = await owner.post('/v1/organizations', { displayName: 'Bad', baseCurrency: 'USD', locale: 'en', timezone: 'UTC', address });
      assert.equal(c.statusCode, 400, `create ${JSON.stringify(address)} ${c.body}`);
    }
  });
});

describe('time zone stays canonical', () => {
  test('the stored value is the IANA name; display labels and offsets are refused', async () => {
    for (const timezone of ['New York', 'Wilmington', 'UTC-05:00', 'Eastern Time', 'america/new_york']) {
      assert.equal((await owner.patch(settingsUrl(), { timezone })).statusCode, 400, timezone);
    }
    const r = await owner.patch(settingsUrl(), { timezone: 'America/Chicago' });
    assert.equal(OrganizationSettings.parse(r.json()).timezone, 'America/Chicago');
    assert.equal((await owner.patch(settingsUrl(), { timezone: 'America/New_York' })).statusCode, 200);
  });
});

describe('database rules for the address', () => {
  test('the database refuses control characters and over-long parts even from the table owner', async () => {
    await assert.rejects(db.owner.query(`update organization set address_city = E'a\\nb' where id = $1`, [otherOrg]));
    await assert.rejects(db.owner.query(`update organization set address_line1 = $2 where id = $1`, [otherOrg, 'x'.repeat(201)]));
    await assert.rejects(db.owner.query(`update organization set address_postal_code = '' where id = $1`, [otherOrg]));
  });

  test('the app role may write the address only inside its own tenant (RLS)', async () => {
    const ownerId = (await db.owner.query(`select created_by from organization where id = $1`, [org])).rows[0].created_by as string;
    const n = await asApp(db.app, { userId: ownerId, tenantId: org }, async (c) =>
      (await c.query(`update organization set address_city = 'Hacked' where id = $1`, [otherOrg])).rowCount);
    assert.equal(n, 0);
    const city = (await db.owner.query(`select address_city from organization where id = $1`, [otherOrg])).rows[0].address_city;
    assert.notEqual(city, 'Hacked');
  });
});
