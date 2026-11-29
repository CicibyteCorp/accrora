// Platform yönetim paneli (DECISIONS K110–K112, K113): yönetici listesi yalnız ACCRORA_PLATFORM_ADMIN_IDS'ten (hesap
// kimlikleri; e-posta tek başına hiçbir şey yetkilendirmez: önceden kayıtla adres ele geçirme, K113); erişim için
// listede olmak, doğrulanmış e-posta, açık 2FA ve bu oturumun ikinci adımı geçmiş olması gerekir. Listede olmayan
// herkes (oturumsuz dahil) eksik bir rotayla aynı 404'ü alır; yalnız listedeki ama koşulu eksik yönetici açıklama
// (uygun değil) yanıtı görür. Veriler dar SECURITY DEFINER fonksiyonlarından, yalnız üst veri; her erişim platform
// denetim kaydına (app.platform_audit_log, yalnız eklenir) yazılır. Testlerde yalnız example.test adresleri.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createOrganization, createTestApp, lastMailTo, linkPath, nextIp, PASSWORD, PUBLIC_WEB_URL, Session, signUp as baseSignUp, type TestApp } from './helpers/app.ts';
import { registeredRoutes } from '../src/app.ts';
import { totp } from './helpers/totp.ts';

const ADMIN = 'padmin@example.test';
/** Bu adreslerle açılan hesapların KİMLİĞİ, hesap açıldıktan sonra uygulamanın yönetici listesine eklenir. */
const ADMIN_LIST = [
  ADMIN, 'nofa@example.test', 'unverified@example.test', 'setup@example.test', 'old@example.test',
  'backup@example.test', 'google-only@example.test', 'reenable@example.test', 'limit@example.test', 'limit2@example.test',
  'renamed@example.test', 'setup2@example.test', 'audit@example.test', 'origin@example.test', 'logs@example.test',
];
const DATA_ROUTES = ['/v1/platform/organizations', '/v1/platform/users', '/v1/platform/health'];
const ALL_ROUTES = ['/v1/platform/access', ...DATA_ROUTES];

/** Yanıtta asla bulunmaması gereken anahtarlar (mali içerik, sır, ham kimlik verisi). */
const DENIED_KEY = /amount|balance|minor|ledger|journal|entr(y|ies)|invoice|payment|bill|attachment|document|bank|iban|currency|legal|tax|price|secret|password|hash|token|backup|code|ip|agent|session/i;

let db: TestDatabase;
let t: TestApp;
let off: TestApp;

/** Biçimi geçerli ama hiçbir hesaba ait olmayan kimlik: kimseyi yetkilendirmez (panel açık kalır). */
const UNKNOWN_ID = 'UnknownAccountId0000000000000000';
/** Uygulamanın yönetici kimlik listesi (canlı dizi: testler hesap açıldıkça kimliği ekler). */
const ADMIN_IDS: string[] = [UNKNOWN_ID];
/** Test uygulaması → (kimlik listesi, yönetici yapılacak adresler). */
const lists = new Map<TestApp, { ids: string[]; emails: Set<string> }>();

async function idOf(email: string): Promise<string> {
  return (await db.owner.query(`select id from auth_user where email = $1`, [email.toLowerCase()])).rows[0].id;
}

/** Kayıt; adres bu uygulamanın yönetici adreslerindense hesabın kimliği listeye eklenir. */
async function signUp(app: TestApp, email: string, name?: string): Promise<Session> {
  const s = await baseSignUp(app, email, name);
  const l = lists.get(app);
  if (l?.emails.has(email.toLowerCase())) l.ids.push(await idOf(email));
  return s;
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, { platformAdminIds: ADMIN_IDS, captureLogs: true });
  lists.set(t, { ids: ADMIN_IDS, emails: new Set(ADMIN_LIST.map((e) => e.toLowerCase())) });
  off = await createTestApp(db);
});

after(async () => {
  await off?.close();
  await t?.close();
  await db?.close();
});

/** 2FA'yı mevcut oturumda açar (kurulum adımı); TOTP sırrını döndürür. */
async function enable2fa(s: Session): Promise<{ secret: string; backupCodes: string[] }> {
  const enable = await s.post('/auth/two-factor/enable', { password: PASSWORD });
  assert.equal(enable.statusCode, 200, enable.body);
  const secret = new URL(enable.json().totpURI).searchParams.get('secret')!;
  const confirm = await s.post('/auth/two-factor/verify-totp', { code: totp(secret, Date.now() - 30_000) });
  assert.equal(confirm.statusCode, 200, confirm.body);
  return { secret, backupCodes: enable.json().backupCodes };
}

/** Yeni bir cihazdan parola + TOTP ile giriş: ikinci adımı geçmiş oturum. */
async function signInWith2fa(t: TestApp, email: string, secret: string, at = Date.now()): Promise<Session> {
  const s = new Session(t, nextIp());
  const first = await s.post('/auth/sign-in/email', { email, password: PASSWORD });
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.json().twoFactorRedirect, true);
  const second = await s.post('/auth/two-factor/verify-totp', { code: totp(secret, at) });
  assert.equal(second.statusCode, 200, second.body);
  return s;
}

/** Tam yetkili yönetici: kayıt, 2FA, yeni cihazdan 2FA'lı giriş. */
async function eligibleAdmin(t: TestApp, email: string): Promise<{ s: Session; userId: string; secret: string }> {
  const setup = await signUp(t, email);
  const { secret } = await enable2fa(setup);
  const s = await signInWith2fa(t, email, secret);
  return { s, userId: await idOf(email), secret };
}

async function auditRows(userId: string): Promise<{ action: string; actor_user_id: string; created_at: Date }[]> {
  return (await db.owner.query(`select action, actor_user_id, created_at from app.platform_audit_log where actor_user_id = $1 order by id`, [userId])).rows;
}

function keysDeep(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const v of value) keysDeep(v, out);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      keysDeep(v, out);
    }
  }
  return out;
}

/** Eksik bir rotanın yanıtıyla aynı: durum, gövde ve başlık adları (tarih/uzunluk dışında). */
async function assertLikeMissingRoute(app: TestApp, response: { statusCode: number; body: string; headers: Record<string, unknown> }, label: string) {
  const missing = await app.app.inject({ method: 'GET', url: '/v1/platform-missing-route' });
  assert.equal(response.statusCode, 404, `${label}: ${response.statusCode} ${response.body}`);
  assert.equal(response.body, missing.body, label);
  const names = (h: Record<string, unknown>) => Object.keys(h).filter((k) => !['date', 'content-length', 'set-cookie'].includes(k)).sort();
  assert.deepEqual(names(response.headers), names(missing.headers), `${label}: same header names as a missing route`);
}

describe('admin list (ACCRORA_PLATFORM_ADMIN_IDS)', () => {
  test('parsing: comma-separated account ids, trimmed, deduplicated, case kept; empty means disabled', async () => {
    const { parsePlatformAdminIds } = await import('../src/platform.ts');
    assert.deepEqual(parsePlatformAdminIds(undefined), []);
    assert.deepEqual(parsePlatformAdminIds(''), []);
    assert.deepEqual(parsePlatformAdminIds(' , '), []);
    assert.deepEqual(parsePlatformAdminIds(' AbCdEfGh12345678 ,ijklmnop12345678,AbCdEfGh12345678 '), ['AbCdEfGh12345678', 'ijklmnop12345678']);
  });

  test('parsing: emails and malformed ids stop the server and the error does not print the value', async () => {
    const { parsePlatformAdminIds } = await import('../src/platform.ts');
    for (const bad of ['padmin@example.test', 'short', 'id with space x', 'abc/def/ghi/jkl', 'x'.repeat(129), 'idabcdefgh\nzzz']) {
      assert.throws(() => parsePlatformAdminIds(`okAccountId00000000,${bad}`), (e: Error) => {
        assert.ok(!e.message.includes(bad) && !e.message.includes('example.test'), 'value is not printed');
        assert.match(e.message, /ACCRORA_PLATFORM_ADMIN_IDS/);
        return true;
      });
    }
  });

  test('the email-based variable is gone: the server never reads ACCRORA_PLATFORM_ADMINS', async () => {
    const { readFile } = await import('node:fs/promises');
    for (const f of ['../src/server.ts', '../src/platform.ts', '../src/app.ts']) {
      const src = await readFile(new URL(f, import.meta.url), 'utf8');
      assert.doesNotMatch(src, /ACCRORA_PLATFORM_ADMINS(?!_IDS)/, f);
    }
  });

  test('empty list: no platform routes are registered and every platform path is a plain 404', async () => {
    assert.equal(registeredRoutes(off.app).filter((r) => r.url.startsWith('/v1/platform')).length, 0);
    const s = await signUp(off, 'disabled@example.test');
    const { secret } = await enable2fa(s);
    const ok = await signInWith2fa(off, 'disabled@example.test', secret);
    for (const url of ALL_ROUTES) await assertLikeMissingRoute(off, await ok.get(url), url);
  });
});

describe('access condition', () => {
  test('a fully eligible admin (listed, verified, 2FA on, this session passed 2FA) gets the panel', async () => {
    const { s } = await eligibleAdmin(t, ADMIN);
    const access = await s.get('/v1/platform/access');
    assert.equal(access.statusCode, 200, access.body);
    assert.deepEqual(access.json(), { eligible: true, reasons: [] });
    for (const url of DATA_ROUTES) assert.equal((await s.get(url)).statusCode, 200, url);
  });

  test('not signed in, or signed in but not listed (even with 2FA): the same 404 as a missing route', async () => {
    const anon = new Session(t, nextIp());
    for (const url of ALL_ROUTES) await assertLikeMissingRoute(t, await anon.get(url), `anon ${url}`);
    const outsider = await signUp(t, 'outsider@example.test');
    const { secret } = await enable2fa(outsider);
    const strong = await signInWith2fa(t, 'outsider@example.test', secret);
    for (const url of ALL_ROUTES) await assertLikeMissingRoute(t, await strong.get(url), `outsider ${url}`);
  });

  test('pre-registration takeover: an attacker who signs up first with the owner\'s address is not an admin', async () => {
    // 1. Saldırgan, sahibinin adresiyle kendi parolasıyla kayıt olur.
    const owner = 'founder-takeover@example.test';
    const attacker = new Session(t, nextIp());
    assert.equal((await attacker.post('/auth/sign-up/email', { email: owner, password: PASSWORD, name: 'Founder' })).statusCode, 200);
    // 2. Gerçek sahip, posta kutusuna gelen doğrulama bağlantısına tıklar.
    const ownerBrowser = new Session(t, nextIp());
    const v = await ownerBrowser.get(linkPath(await lastMailTo(t, owner), 'verify-email'));
    assert.ok([200, 302].includes(v.statusCode));
    // 3. Saldırgan kendi parolasıyla girer, kendi 2FA'sını açar ve 2FA ile yeniden girer.
    assert.equal((await attacker.post('/auth/sign-in/email', { email: owner, password: PASSWORD })).statusCode, 200);
    const { secret } = await enable2fa(attacker);
    const strong = await signInWith2fa(t, owner, secret);
    // 4. Liste hesap kimliğiyle: saldırganın hesabı listede değil → her yer eksik rota 404'ü.
    for (const url of ALL_ROUTES) await assertLikeMissingRoute(t, await strong.get(url), `takeover ${url}`);
  });

  test('an id that belongs to no account grants nobody; ids match exactly (no case folding)', async () => {
    const { s, userId } = await eligibleAdmin(t, 'case-check@example.test');
    for (const url of ALL_ROUTES) await assertLikeMissingRoute(t, await s.get(url), `unlisted ${url}`);
    ADMIN_IDS.push(userId.toUpperCase() === userId ? userId.toLowerCase() : userId.toUpperCase());
    for (const url of ALL_ROUTES) await assertLikeMissingRoute(t, await s.get(url), `case-changed ${url}`);
    const only = await createTestApp(db, { platformAdminIds: [UNKNOWN_ID] });
    try {
      assert.ok(registeredRoutes(only.app).some((r) => r.url === '/v1/platform/access'), 'panel on, but nobody listed');
      const { secret } = await enable2fa(await baseSignUp(only, 'nobody-admin@example.test'));
      const strong = await signInWith2fa(only, 'nobody-admin@example.test', secret);
      for (const url of ALL_ROUTES) await assertLikeMissingRoute(only, await strong.get(url), `unknown id ${url}`);
    } finally {
      await only.close();
    }
  });

  test('changing a listed account\'s email keeps it an admin; the id is what counts', async () => {
    const { s, userId } = await eligibleAdmin(t, 'renamed@example.test');
    await db.owner.query(`update auth_user set email = 'renamed-later@example.test' where id = $1`, [userId]);
    assert.deepEqual((await s.get('/v1/platform/access')).json(), { eligible: true, reasons: [] });
  });

  test('listed admin without 2FA: explanation only, data routes 404', async () => {
    const s = await signUp(t, 'nofa@example.test');
    const access = await s.get('/v1/platform/access');
    assert.equal(access.statusCode, 200);
    assert.deepEqual(access.json(), { eligible: false, reasons: ['two_factor_disabled', 'session_not_two_factor'] });
    for (const url of DATA_ROUTES) await assertLikeMissingRoute(t, await s.get(url), url);
  });

  test('listed admin whose email is not verified: explanation only, data routes 404', async () => {
    const { s } = await eligibleAdmin(t, 'unverified@example.test');
    await db.owner.query(`update auth_user set email_verified = false where email = 'unverified@example.test'`);
    const access = await s.get('/v1/platform/access');
    assert.equal(access.statusCode, 200);
    assert.deepEqual(access.json().reasons, ['email_not_verified']);
    for (const url of DATA_ROUTES) await assertLikeMissingRoute(t, await s.get(url), url);
  });

  test('2FA enabled inside the current session: that session did not pass the sign-in second factor', async () => {
    const s = await signUp(t, 'setup@example.test');
    await enable2fa(s);
    assert.deepEqual((await s.get('/v1/platform/access')).json(), { eligible: false, reasons: ['session_not_two_factor'] });
    for (const url of DATA_ROUTES) await assertLikeMissingRoute(t, await s.get(url), url);
  });

  test('turning 2FA on while a leftover second-step cookie of another sign-in is in the browser still gives no proof', async () => {
    // Başka bir 2FA'lı hesabın yarım kalmış girişi tarayıcıda imzalı two_factor çerezi bırakır.
    const other = await signUp(t, 'leftover-other@example.test');
    await enable2fa(other);
    const s = new Session(t, nextIp());
    assert.equal((await s.post('/auth/sign-in/email', { email: 'leftover-other@example.test', password: PASSWORD })).json().twoFactorRedirect, true);
    assert.match(s.cookie, /two_factor=/, 'pending second-step cookie present');
    await signUp(t, 'setup2@example.test');
    assert.equal((await s.post('/auth/sign-in/email', { email: 'setup2@example.test', password: PASSWORD })).statusCode, 200);
    await enable2fa(s);
    assert.match(s.cookie, /two_factor=/, 'the leftover cookie is still sent during the setup step');
    assert.deepEqual((await s.get('/v1/platform/access')).json(), { eligible: false, reasons: ['session_not_two_factor'] });
  });

  test('a session created before 2FA was enabled does not pass, a new 2FA sign-in does', async () => {
    const laptop = await signUp(t, 'old@example.test');
    const phone = new Session(t, nextIp());
    assert.equal((await phone.post('/auth/sign-in/email', { email: 'old@example.test', password: PASSWORD })).statusCode, 200);
    const { secret } = await enable2fa(laptop);
    assert.deepEqual((await phone.get('/v1/platform/access')).json(), { eligible: false, reasons: ['session_not_two_factor'] });
    for (const url of DATA_ROUTES) await assertLikeMissingRoute(t, await phone.get(url), url);
    const fresh = await signInWith2fa(t, 'old@example.test', secret);
    assert.deepEqual((await fresh.get('/v1/platform/access')).json(), { eligible: true, reasons: [] });
  });

  test('a sign-in completed with a backup code counts as the second factor', async () => {
    const setup = await signUp(t, 'backup@example.test');
    const { backupCodes } = await enable2fa(setup);
    const s = new Session(t, nextIp());
    assert.equal((await s.post('/auth/sign-in/email', { email: 'backup@example.test', password: PASSWORD })).json().twoFactorRedirect, true);
    const r = await s.post('/auth/two-factor/verify-backup-code', { code: backupCodes[0] });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual((await s.get('/v1/platform/access')).json(), { eligible: true, reasons: [] });
  });

  test('disabling 2FA voids the proof of every session; re-enabling does not revive old sessions', async () => {
    const { s: strong, secret } = await eligibleAdmin(t, 'reenable@example.test');
    const other = await signInWith2fa(t, 'reenable@example.test', secret, Date.now() + 30_000);
    assert.equal((await other.get('/v1/platform/organizations')).statusCode, 200);
    assert.equal((await strong.post('/auth/two-factor/disable', { password: PASSWORD })).statusCode, 200);
    await enable2fa(strong);
    assert.deepEqual((await other.get('/v1/platform/access')).json(), { eligible: false, reasons: ['session_not_two_factor'] });
    await assertLikeMissingRoute(t, await other.get('/v1/platform/organizations'), 'old proof');
  });

  test('Google-only listed admin (no password): the explanation says a password must be set before 2FA', async () => {
    const s = await signUp(t, 'google-only@example.test');
    const id = (await db.owner.query(`select id from auth_user where email = 'google-only@example.test'`)).rows[0].id;
    // Parola hesabını Google hesabına çevir (silme yok): yalnız Google ile giren hesap.
    await db.owner.query(`update auth_account set provider_id = 'google', account_id = 'google-sub-1', password = null where user_id = $1`, [id]);
    const access = await s.get('/v1/platform/access');
    assert.equal(access.statusCode, 200);
    assert.deepEqual(access.json().reasons, ['password_required', 'two_factor_disabled', 'session_not_two_factor']);
  });

  test('platform routes never answer 401 or 403', async () => {
    const anon = new Session(t, nextIp());
    const s = await signUp(t, 'no403@example.test');
    for (const who of [anon, s]) {
      for (const url of ALL_ROUTES) {
        for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
          const r = await who.request({ method, url, headers: { origin: 'http://evil.example.test' } });
          assert.ok(![401, 403].includes(r.statusCode), `${method} ${url}: ${r.statusCode}`);
        }
      }
    }
  });
});

describe('origin (K45) and sibling subdomains', () => {
  test('requests from another origin or a sibling subdomain are rejected with the plain 404', async () => {
    const { s } = await eligibleAdmin(t, 'origin@example.test');
    const sibling = PUBLIC_WEB_URL.replace('://web.', '://evil.');
    for (const url of ALL_ROUTES) {
      await assertLikeMissingRoute(t, await s.request({ method: 'GET', url, headers: { origin: sibling } }), `${url} sibling origin`);
      await assertLikeMissingRoute(t, await s.request({ method: 'GET', url, headers: { origin: 'null' } }), `${url} null origin`);
      await assertLikeMissingRoute(t, await s.request({ method: 'GET', url, headers: { 'sec-fetch-site': 'same-site' } }), `${url} same-site`);
      await assertLikeMissingRoute(t, await s.request({ method: 'GET', url, headers: { 'sec-fetch-site': 'cross-site' } }), `${url} cross-site`);
      assert.equal((await s.request({ method: 'GET', url, headers: { 'sec-fetch-site': 'same-origin' } })).statusCode, 200, `${url} same-origin`);
    }
    // Panel yalnız okur: yazma yöntemleri yoktur.
    for (const url of ALL_ROUTES) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await s.request({ method, url, payload: {} })).statusCode, 404, `${method} ${url}`);
    }
  });
});

describe('data boundary', () => {
  test('organizations and users carry only the allowed metadata keys; no financial content', async () => {
    const owner = await signUp(t, 'tenant-owner@example.test', 'Tenant Owner');
    const org = await createOrganization(owner, 'Secretive Books Ltd');
    // Gerçek mali veri: hesap planı, kesinleşmiş yevmiye kaydı (tanınabilir tutar ve açıklama).
    const accounts = (await owner.post(`/v1/organizations/${org}/accounts/apply-template`, { templateKey: 'simple', confirm: true })).json() as { id: string; code: string }[];
    const acc = (code: string) => accounts.find((a) => a.code === code)!.id;
    const je = await owner.post(`/v1/organizations/${org}/journal-entries`, {
      date: '2026-11-10', description: 'Confidential payroll transfer XYZZY',
      lines: [{ accountId: acc('6000'), amount: '987654.32' }, { accountId: acc('1010'), amount: '-987654.32' }], post: true,
    });
    assert.ok(je.statusCode >= 200 && je.statusCode < 300, je.body);

    const { s } = await eligibleAdmin(t, 'audit@example.test');
    const orgs = await s.get('/v1/platform/organizations?q=Secretive');
    assert.equal(orgs.statusCode, 200, orgs.body);
    const ob = orgs.json();
    assert.deepEqual(Object.keys(ob).sort(), ['items', 'page', 'pageSize', 'total']);
    assert.equal(ob.total, 1);
    assert.deepEqual(Object.keys(ob.items[0]).sort(), ['createdAt', 'id', 'memberCount', 'name', 'status']);
    assert.equal(ob.items[0].name, 'Secretive Books Ltd');
    assert.equal(ob.items[0].memberCount, 1);
    assert.equal(ob.items[0].status, 'active');

    const users = await s.get('/v1/platform/users?q=tenant-owner');
    const ub = users.json();
    assert.deepEqual(Object.keys(ub).sort(), ['items', 'page', 'pageSize', 'total']);
    assert.deepEqual(Object.keys(ub.items[0]).sort(), ['createdAt', 'email', 'emailVerified', 'id', 'name', 'signInMethods', 'twoFactorEnabled']);
    assert.deepEqual(ub.items[0].signInMethods, ['password']);
    assert.equal(ub.items[0].emailVerified, true);
    assert.equal(ub.items[0].twoFactorEnabled, false);

    const health = await s.get('/v1/platform/health');
    assert.deepEqual(Object.keys(health.json()).sort(), ['api', 'clamav', 'database', 'mail', 'migrations', 'release']);

    for (const r of [orgs, users, health]) {
      const denied = keysDeep(r.json()).filter((k) => DENIED_KEY.test(k));
      assert.deepEqual(denied, [], r.body);
      assert.doesNotMatch(r.body, /987654|98765432|XYZZY|payroll|TRY|USD/, 'no amounts, descriptions or currencies');
    }
    // Parola özeti, 2FA sırrı, oturum belirteci yanıtta yok.
    const secrets = await db.owner.query(`select a.password from auth_account a where a.password is not null union all select token from auth_session union all select secret from auth_two_factor`);
    for (const row of secrets.rows) assert.ok(!users.body.includes(Object.values(row)[0] as string));
  });

  test('health reports only measured facts', async () => {
    const { s } = await eligibleAdmin(t, 'limit2@example.test');
    const h = (await s.get('/v1/platform/health')).json();
    assert.equal(h.api, 'ok');
    assert.equal(h.database, 'ok');
    assert.deepEqual(Object.keys(h.migrations).sort(), ['applied', 'expected', 'latest', 'upToDate']);
    assert.equal(h.migrations.applied, h.migrations.expected);
    assert.equal(h.migrations.upToDate, true);
    assert.match(h.migrations.latest, /^00\d\d_[a-z0-9_]+$/);
    assert.ok(['ok', 'unreachable', 'not_configured'].includes(h.clamav));
    assert.equal(h.clamav, 'not_configured', 'the in-memory test scanner has no clamd behind it');
    assert.deepEqual(h.mail, { configured: false });
    assert.deepEqual(Object.keys(h.release).sort(), ['commit', 'version']);
  });

  test('pagination and search: bounded page size, literal search, stable order', async () => {
    const owner = await signUp(t, 'pager@example.test');
    for (let i = 0; i < 3; i++) await createOrganization(owner, `Pager Org ${i}`);
    await createOrganization(owner, 'Percent 100% Org');
    const { s } = await eligibleAdmin(t, 'limit@example.test');
    const p1 = (await s.get('/v1/platform/organizations?q=Pager%20Org&pageSize=2&page=1')).json();
    const p2 = (await s.get('/v1/platform/organizations?q=Pager%20Org&pageSize=2&page=2')).json();
    assert.equal(p1.total, 3);
    assert.equal(p1.items.length, 2);
    assert.equal(p2.items.length, 1);
    assert.equal(new Set([...p1.items, ...p2.items].map((o: { id: string }) => o.id)).size, 3);
    // % ve _ düz metin: "100%" yalnız o organizasyonu bulur, "%" her şeyi bulmaz.
    assert.equal((await s.get(`/v1/platform/organizations?q=${encodeURIComponent('100%')}`)).json().total, 1);
    assert.equal((await s.get(`/v1/platform/organizations?q=${encodeURIComponent('%')}`)).json().total, 1);
    assert.equal((await s.get(`/v1/platform/organizations?q=${encodeURIComponent('_')}`)).json().total, 0);
    for (const bad of ['pageSize=51', 'pageSize=0', 'page=0', 'page=abc', 'page=1001', `q=${'x'.repeat(101)}`, 'q=a&q=b']) {
      assert.equal((await s.get(`/v1/platform/users?${bad}`)).statusCode, 400, bad);
    }
  });
});

describe('platform audit log', () => {
  test('every data access writes one append-only entry with the admin id, action and time; denials write none', async () => {
    const { s, userId } = await eligibleAdmin(t, 'logs@example.test');
    const before = (await auditRows(userId)).length;
    const started = Date.now();
    await s.get('/v1/platform/organizations');
    await s.get('/v1/platform/users?q=x');
    await s.get('/v1/platform/health');
    const rows = (await auditRows(userId)).slice(before);
    assert.deepEqual(rows.map((r) => r.action), ['platform.organizations.list', 'platform.users.list', 'platform.health.view']);
    for (const r of rows) {
      assert.equal(r.actor_user_id, userId);
      assert.ok(r.created_at.getTime() >= started - 5000);
    }
    // Reddedilen istek kayıt yazmaz (kayıt tablosunu doldurma yolu yok).
    const anonCount = (await db.owner.query(`select count(*)::int as n from app.platform_audit_log`)).rows[0].n;
    await new Session(t, nextIp()).get('/v1/platform/organizations');
    assert.equal((await db.owner.query(`select count(*)::int as n from app.platform_audit_log`)).rows[0].n, anonCount);
    // Yalnız eklenir: sahip rolü de değiştiremez veya silemez.
    await assert.rejects(db.owner.query(`update app.platform_audit_log set action = 'platform.x.y'`), /append_only/);
    await assert.rejects(db.owner.query(`delete from app.platform_audit_log`), /append_only/);
    await assert.rejects(db.owner.query(`truncate app.platform_audit_log`), /append_only/);
  });

  test('admin ids and emails do not appear in the server log', async () => {
    const lines = t.logs.join('\n').toLowerCase();
    for (const email of ADMIN_LIST) assert.ok(!lines.includes(email.toLowerCase()), 'admin address in the log');
    for (const id of ADMIN_IDS) assert.ok(!lines.includes(id.toLowerCase()), 'admin id in the log');
    assert.ok(t.logs.length > 0, 'logs were captured');
  });
});

describe('rate limits (K78/K79 keying)', () => {
  test('a listed admin is limited per account; outsiders are never told (always 404)', async () => {
    const ids: string[] = [UNKNOWN_ID];
    const limited = await createTestApp(db, { platformAdminIds: ids, platformLimits: { perAccountPerMinute: 3, perIpPerMinute: 100 } });
    lists.set(limited, { ids, emails: new Set(['rl@example.test', 'rl2@example.test']) });
    try {
      const { s } = await eligibleAdmin(limited, 'rl@example.test');
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await s.get('/v1/platform/users')).statusCode);
      assert.deepEqual(codes, [200, 200, 200, 429, 429]);
      const outsider = await signUp(limited, 'rl-outsider@example.test');
      for (let i = 0; i < 6; i++) assert.equal((await outsider.get('/v1/platform/users')).statusCode, 404);
      // Başka hesap aynı sınırı paylaşmaz.
      const other = await eligibleAdmin(limited, 'rl2@example.test');
      assert.equal((await other.s.get('/v1/platform/users')).statusCode, 200);
    } finally {
      await limited.close();
    }
  });

  test('a listed admin is limited per client address (IPv6 /64 bucket)', async () => {
    const ids: string[] = [UNKNOWN_ID];
    const limited = await createTestApp(db, { platformAdminIds: ids, platformLimits: { perAccountPerMinute: 100, perIpPerMinute: 3 } });
    lists.set(limited, { ids, emails: new Set(['ip1@example.test', 'ip2@example.test']) });
    try {
      const a = await eligibleAdmin(limited, 'ip1@example.test');
      const b = await eligibleAdmin(limited, 'ip2@example.test');
      const net = (i: number) => `2001:db8:77:1::${i}`;
      const codes: number[] = [];
      let i = 1;
      for (const who of [a.s, b.s, a.s, b.s]) {
        codes.push((await limited.app.inject({ method: 'GET', url: '/v1/platform/health', headers: { cookie: who.cookie }, remoteAddress: net(i++) })).statusCode);
      }
      assert.deepEqual(codes, [200, 200, 200, 429]);
    } finally {
      await limited.close();
    }
  });
});

describe('database functions (called directly as the app role)', () => {
  test('without a 2FA-verified session id the functions refuse; with one they return only metadata', async () => {
    const owner = await signUp(t, 'fn-owner@example.test');
    await createOrganization(owner, 'Fn Org');
    const plainSession = (await db.owner.query(`select s.id from auth_session s join auth_user u on u.id = s.user_id where u.email = 'fn-owner@example.test' limit 1`)).rows[0].id;
    for (const sql of [
      `select app.platform_organizations($1, null, null, null, 10, 0)`,
      `select app.platform_users($1, null, null, null, 10, 0)`,
      `select app.platform_health($1, null, null)`,
    ]) {
      await assert.rejects(asApp(db.app, {}, (c) => c.query(sql, [plainSession])), /platform_forbidden/, sql);
      await assert.rejects(asApp(db.app, {}, (c) => c.query(sql, ['no-such-session'])), /platform_forbidden/, sql);
    }
    // İkinci adım kanıtı eski bir oturuma veya 2FA'sız kullanıcıya yazılamaz.
    assert.equal((await asApp(db.app, {}, (c) => c.query(`select app.platform_mark_second_factor($1, 'totp') as ok`, [plainSession]))).rows[0].ok, false);

    const { userId } = await eligibleAdmin(t, 'fn-admin@example.test');
    const strongSession = (await db.owner.query(`select session_id from app.session_second_factor where user_id = $1 limit 1`, [userId])).rows[0].session_id;
    const orgs = (await asApp(db.app, {}, (c) => c.query(`select app.platform_organizations($1, null, null, 'Fn Org', 10, 0) as r`, [strongSession]))).rows[0].r;
    assert.deepEqual(Object.keys(orgs).sort(), ['items', 'total']);
    assert.deepEqual(Object.keys(orgs.items[0]).sort(), ['created_at', 'id', 'member_count', 'name', 'status']);
    const users = (await asApp(db.app, {}, (c) => c.query(`select app.platform_users($1, null, null, 'fn-', 10, 0) as r`, [strongSession]))).rows[0].r;
    assert.deepEqual(Object.keys(users.items[0]).sort(), ['created_at', 'email', 'email_verified', 'has_google', 'has_password', 'id', 'name', 'two_factor_enabled']);
    const health = (await asApp(db.app, {}, (c) => c.query(`select app.platform_health($1, null, null) as r`, [strongSession]))).rows[0].r;
    assert.deepEqual(Object.keys(health).sort(), ['latest_migration_at', 'migrations_applied']);
  });

  test('the platform functions never read financial tables, and the app role cannot read the platform tables', async () => {
    const src = await db.owner.query(`select p.proname, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname like 'platform\\_%'`);
    assert.ok(src.rows.length >= 6, 'platform functions exist');
    for (const row of src.rows) {
      assert.doesNotMatch(row.prosrc, /public\.(account|journal_entry|journal_line|contact|ledger_document|ledger_settings|attachment|invoice|invoice_line|invoice_profile|payment|document_void|currency|billing_account)\b|amount|\bbank|legal_name|\bpassword\b|\bsecret\b|\btoken\b|backup_codes/i, row.proname);
    }
    for (const table of ['app.platform_audit_log', 'app.session_second_factor']) {
      await assert.rejects(asApp(db.app, {}, (c) => c.query(`select * from ${table}`)), /permission denied/, table);
      await assert.rejects(asApp(db.app, {}, (c) => c.query(`insert into ${table} default values`)), /permission denied/, table);
    }
    // Kapı ve yardımcılar uygulamaya açık değil.
    await assert.rejects(asApp(db.app, {}, (c) => c.query(`select app.platform_gate('x', 'platform.a.b', '{}', null, null)`)), /permission denied/);
  });
});
