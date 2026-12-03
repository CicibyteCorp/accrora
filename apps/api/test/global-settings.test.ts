// G1 küresel temel (K125–K132): organizasyonun ülke, ana para birimi, saat dilimi ve dil ayarları.
// Yetki ve kiracı yalıtımı, köken kuralı, ana para biriminin kayıt/belge sonrası kilidi (API ve veritabanı),
// saat dilimi doğrulaması ve çekirdek para birimi listesiyle veritabanı tablosunun kayması.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, AuditEntry, Organization, OrganizationSettings } from '@accrora/api-client/contract';
import { countryCodes, currencyExponent, supportedCurrencies } from '@accrora/core';
import { asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, lastMailTo, PUBLIC_WEB_URL, Session, signUp, tokenFrom, type TestApp } from './helpers/app.ts';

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

const settingsUrl = (id = org) => `/v1/organizations/${id}/settings`;

async function join(email: string, role: string): Promise<Session> {
  const r = await owner.post(`/v1/organizations/${org}/invitations`, { email, role });
  assert.equal(r.statusCode, 201, r.body);
  const token = tokenFrom(await lastMailTo(t, email));
  const s = await signUp(t, email);
  assert.equal((await s.post('/v1/invitations/accept', { token })).statusCode, 200);
  return s;
}

async function newOrg(s: Session, body: Record<string, unknown> = {}) {
  return s.post('/v1/organizations', { displayName: 'G Co', baseCurrency: 'USD', locale: 'en', timezone: 'UTC', ...body });
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@g1.test');
  const r = await newOrg(owner, { displayName: 'Global Co', country: 'TR', baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul' });
  assert.equal(r.statusCode, 201, r.body);
  org = r.json().id;
  admin = await join('admin@g1.test', 'admin');
  accountant = await join('accountant@g1.test', 'accountant');
  member = await join('member@g1.test', 'member');
  viewer = await join('viewer@g1.test', 'viewer');
  outsider = await signUp(t, 'outsider@other.test');
  otherOrg = (await newOrg(outsider, { displayName: 'Other', country: 'JP', baseCurrency: 'JPY' })).json().id;
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('creating an organization with regional settings', () => {
  test('country, currency, time zone and language are stored and returned; no country pack yet', async () => {
    const o = Organization.parse((await owner.get(`/v1/organizations/${org}`)).json());
    assert.equal(o.country, 'TR');
    assert.equal(o.baseCurrency, 'TRY');
    assert.equal(o.timezone, 'Europe/Istanbul');
    assert.equal(o.locale, 'tr');
    assert.equal(o.countryPackId, null);
    assert.equal(o.countryPackVersion, null);
  });

  test('every ISO 4217 currency in the core list can be a base currency, including 0 and 3 decimal ones', async () => {
    for (const c of ['KWD', 'BHD', 'OMR', 'JOD', 'CLF', 'XOF']) {
      const r = await newOrg(owner, { displayName: `C ${c}`, baseCurrency: c, country: null });
      assert.equal(r.statusCode, 201, `${c} ${r.body}`);
    }
  });

  test('country is optional for older clients but must be ISO 3166-1 alpha-2 when given', async () => {
    assert.equal((await newOrg(owner, { displayName: 'No country' })).statusCode, 201);
    for (const country of ['XK', 'UK', 'tr', 'TUR', '', 7]) {
      const r = await newOrg(owner, { country });
      assert.equal(r.statusCode, 400, `${String(country)} ${r.body}`);
    }
  });

  test('time zones are validated (IANA names only)', async () => {
    for (const timezone of ['Mars/Olympus', '+03:00', 'GMT+3', '', 'Europe/Istanbul ']) {
      const r = await newOrg(owner, { timezone });
      assert.equal(r.statusCode, 400, `${timezone} ${r.body}`);
    }
    assert.equal((await newOrg(owner, { timezone: 'America/Argentina/Buenos_Aires' })).statusCode, 201);
  });

  test('language must be a supported BCP 47 tag', async () => {
    assert.equal((await newOrg(owner, { locale: 'de' })).statusCode, 400);
    assert.equal((await newOrg(owner, { locale: 'en-US' })).statusCode, 400);
  });
});

describe('settings routes: roles and tenant isolation', () => {
  test('every member can read the settings, including the currency lock flag', async () => {
    for (const s of [owner, admin, accountant, member, viewer]) {
      const r = await s.get(settingsUrl());
      assert.equal(r.statusCode, 200, r.body);
      const body = OrganizationSettings.parse(r.json());
      assert.equal(body.country, 'TR');
      assert.equal(body.baseCurrencyLocked, false);
    }
  });

  test('viewer, member and accountant cannot change settings', async () => {
    for (const s of [viewer, member, accountant]) {
      const r = await s.patch(settingsUrl(), { timezone: 'UTC' });
      assert.equal(r.statusCode, 403, r.body);
    }
    const o = Organization.parse((await owner.get(`/v1/organizations/${org}`)).json());
    assert.equal(o.timezone, 'Europe/Istanbul');
  });

  test('another tenant cannot read or change them and learns nothing (404)', async () => {
    assert.equal((await outsider.get(settingsUrl())).statusCode, 404);
    assert.equal((await outsider.patch(settingsUrl(), { country: 'US' })).statusCode, 404);
    assert.equal((await owner.get(settingsUrl(otherOrg))).statusCode, 404);
    assert.equal((await owner.patch(settingsUrl(otherOrg), { timezone: 'UTC' })).statusCode, 404);
    const other = Organization.parse((await outsider.get(`/v1/organizations/${otherOrg}`)).json());
    assert.equal(other.timezone, 'UTC');
    assert.equal(other.country, 'JP');
  });

  test('anonymous requests are refused', async () => {
    const anon = new Session(t, '10.9.9.9');
    assert.equal((await anon.get(settingsUrl())).statusCode, 401);
    assert.equal((await anon.patch(settingsUrl(), { timezone: 'UTC' })).statusCode, 401);
  });

  test('a foreign Origin cannot change settings even with a valid session', async () => {
    for (const origin of ['https://other.cicibyte.com', 'null', `${PUBLIC_WEB_URL}.evil.test`]) {
      const r = await owner.request({ method: 'PATCH', url: settingsUrl(), payload: { timezone: 'UTC' }, headers: { origin } });
      assert.equal(r.statusCode, 403, r.body);
      assert.equal(r.json().error.code, 'origin_forbidden');
    }
    const r = await owner.request({ method: 'PATCH', url: settingsUrl(), payload: 'timezone=UTC', headers: { 'content-type': 'text/plain' } });
    assert.ok([403, 415].includes(r.statusCode), `${r.statusCode} ${r.body}`);
    assert.equal(Organization.parse((await owner.get(`/v1/organizations/${org}`)).json()).timezone, 'Europe/Istanbul');
  });

  test('an admin changes country, time zone and language; every change is audited with before and after', async () => {
    const r = await admin.patch(settingsUrl(), { country: 'DE', timezone: 'Europe/Berlin', locale: 'en' });
    assert.equal(r.statusCode, 200, r.body);
    const s = OrganizationSettings.parse(r.json());
    assert.deepEqual([s.country, s.timezone, s.locale, s.baseCurrency], ['DE', 'Europe/Berlin', 'en', 'TRY']);
    const audit = AuditEntry.array().parse((await owner.get(`/v1/organizations/${org}/audit`)).json());
    const e = audit.find((a) => a.action === 'organization.settings_changed');
    assert.ok(e, 'audit entry');
    assert.deepEqual(e.metadata, {
      changes: { country: { from: 'TR', to: 'DE' }, timezone: { from: 'Europe/Istanbul', to: 'Europe/Berlin' }, locale: { from: 'tr', to: 'en' } },
    });
    // Ülke kaldırılabilir (null) ve geri konabilir.
    assert.equal((await owner.patch(settingsUrl(), { country: null })).json().country, null);
    assert.equal((await owner.patch(settingsUrl(), { country: 'TR', timezone: 'Europe/Istanbul', locale: 'tr' })).statusCode, 200);
  });

  test('bad bodies are refused', async () => {
    for (const body of [{}, { timezone: 'Mars/Olympus' }, { country: 'XK' }, { baseCurrency: 'XXX' }, { locale: 'de' }, { countryPackId: 'tr' }, { timezone: 'UTC', extra: 1 }]) {
      const r = await owner.patch(settingsUrl(), body);
      assert.equal(r.statusCode, 400, `${JSON.stringify(body)} ${r.body}`);
    }
  });
});

describe('base currency lock', () => {
  test('the base currency can change while there is no entry or document', async () => {
    const r = await owner.patch(settingsUrl(), { baseCurrency: 'EUR' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().baseCurrency, 'EUR');
    const audit = AuditEntry.array().parse((await owner.get(`/v1/organizations/${org}/audit`)).json());
    assert.ok(audit.some((a) => a.action === 'organization.settings_changed' && JSON.stringify(a.metadata) === JSON.stringify({ changes: { baseCurrency: { from: 'TRY', to: 'EUR' } } })));
  });

  test('after an entry exists the API refuses with 409 base_currency_locked and a clear TR/EN message key', async () => {
    const accounts = Account.array().parse((await owner.post(`/v1/organizations/${org}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json());
    const by = (code: string) => accounts.find((a) => a.code === code)!.id;
    const entry = await owner.post(`/v1/organizations/${org}/journal-entries`, { date: '2026-11-20', lines: [{ accountId: by('1000'), amount: '1.00' }, { accountId: by('4000'), amount: '-1.00' }] });
    assert.equal(entry.statusCode, 201, entry.body);
    const r = await owner.patch(settingsUrl(), { baseCurrency: 'USD' });
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'base_currency_locked');
    assert.equal(OrganizationSettings.parse((await owner.get(settingsUrl())).json()).baseCurrencyLocked, true);
    // Aynı para birimini göndermek değişiklik değildir; diğer alanlar değişmeye devam eder.
    assert.equal((await owner.patch(settingsUrl(), { baseCurrency: 'EUR', timezone: 'UTC' })).statusCode, 200);
    assert.equal((await owner.patch(settingsUrl(), { timezone: 'Europe/Istanbul' })).statusCode, 200);
  });

  test('a document alone also locks it (API)', async () => {
    const id = (await newOrg(owner, { displayName: 'Doc Co' })).json().id as string;
    const accounts = Account.array().parse((await owner.post(`/v1/organizations/${id}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json());
    const by = (code: string) => accounts.find((a) => a.code === code)!.id;
    const d = await owner.post(`/v1/organizations/${id}/documents`, { kind: 'expense', date: '2026-11-20', amount: '2.00', categoryAccountId: by('6000'), paymentAccountId: by('1010') });
    assert.equal(d.statusCode, 201, d.body);
    const r = await owner.patch(settingsUrl(id), { baseCurrency: 'GBP' });
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'base_currency_locked');
  });

  test('the database refuses the change too, even for a direct update by the app role or the table owner', async () => {
    const ownerId = (await db.owner.query(`select created_by from organization where id = $1`, [org])).rows[0].created_by as string;
    await assert.rejects(
      asApp(db.app, { userId: ownerId, tenantId: org }, (c) => c.query(`update organization set base_currency = 'USD' where id = $1`, [org])),
      /base_currency_locked/,
    );
    await assert.rejects(db.owner.query(`update organization set base_currency = 'USD' where id = $1`, [org]), /base_currency_locked/);
    // Ödeme/fatura tabloları da sayılır: yalnız belge olan kiracıda doğrudan güncelleme de durur.
    const doc = (await db.owner.query(`select id from organization where display_name = 'Doc Co'`)).rows[0].id as string;
    await assert.rejects(db.owner.query(`update organization set base_currency = 'GBP' where id = $1`, [doc]), /base_currency_locked/);
    const kept = await db.owner.query(`select base_currency from organization where id = $1`, [org]);
    assert.equal(kept.rows[0].base_currency, 'EUR');
  });
});

describe('database rules', () => {
  test('A2 drift: the currency table equals the core list with the same exponents', async () => {
    const r = await db.owner.query(`select code, minor_units from currency order by code`);
    assert.deepEqual(r.rows.map((x) => x.code), [...supportedCurrencies]);
    for (const row of r.rows) assert.equal(row.minor_units, currencyExponent(row.code), row.code);
  });

  test('drift: the organization checks accept exactly the core currencies and countries', async () => {
    const def = async (name: string) => (await db.owner.query(`select pg_get_constraintdef(oid) as d from pg_constraint where conname = $1`, [name])).rows[0]?.d as string;
    const currencies = await def('organization_base_currency_supported_check');
    for (const c of supportedCurrencies) assert.ok(currencies.includes(`'${c}'`), c);
    const countries = await def('organization_country_supported_check');
    assert.ok(countries, 'country check');
    for (const c of countryCodes) assert.ok(countries.includes(`'${c}'`), c);
    assert.equal(countries.includes(`'XK'`), false);
  });

  test('the database refuses an unknown country, time zone or half a country pack', async () => {
    await assert.rejects(db.owner.query(`update organization set country = 'XK' where id = $1`, [otherOrg]));
    await assert.rejects(db.owner.query(`update organization set timezone = 'Mars/Olympus' where id = $1`, [otherOrg]), /invalid_timezone/);
    await assert.rejects(db.owner.query(`update organization set country_pack_id = 'jp' where id = $1`, [otherOrg]));
    await db.owner.query(`update organization set timezone = 'Asia/Tokyo' where id = $1`, [otherOrg]);
  });

  test('the app role cannot set a country pack itself', async () => {
    const outsiderId = (await db.owner.query(`select created_by from organization where id = $1`, [otherOrg])).rows[0].created_by as string;
    await assert.rejects(
      asApp(db.app, { userId: outsiderId, tenantId: otherOrg }, (c) => c.query(`update organization set country_pack_id = 'jp', country_pack_version = '1' where id = $1`, [otherOrg])),
      /permission denied/,
    );
  });
});
