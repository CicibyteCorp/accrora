// Rehber denetimi (DECISIONS K164–K167): platform yöneticisi (K110–K113 kapısı: listede, doğrulanmış e-posta, 2FA açık,
// bu oturum ikinci adımı geçmiş; başka herkese eksik rota 404'ü) yayımlanmış bir rehber profilini gerekçeyle "yayından
// kaldırır + kilitler" ve gerekçeyle kilidi açar; her ikisi ve görüntüleme platform denetim kaydına (K112) yazılır.
// Kilitliyken sahibi yeniden yayımlayamaz: API 409 ve veritabanı (CHECK) — accrora_app doğrudan yazsa da. Kilit
// sütunlarını accrora_app yazamaz (sütun yetkisi yok; yalnız SECURITY DEFINER yönetici fonksiyonu). Silme yok.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, nextIp, PASSWORD, PUBLIC_WEB_URL, Session, signUp as baseSignUp, type TestApp } from './helpers/app.ts';
import { freshTotp } from './helpers/totp.ts';

const UNKNOWN_ID = 'UnknownAccountId0000000000000000';
const ADMIN_IDS: string[] = [UNKNOWN_ID];
let db: TestDatabase;
let t: TestApp;
let admin: { s: Session; userId: string };
let owner: Session;
let ownerId: string;
let profileId: string;

const idOf = async (email: string) => (await db.owner.query(`select id from auth_user where email = $1`, [email])).rows[0].id as string;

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

const profile = { kind: 'accountant', displayName: 'Sahte Müşavir', country: 'TR', city: 'Bursa', languages: ['tr'], email: 'fake@dir.test' };
const listed = async () => ((await new Session(t, nextIp()).get('/v1/directory')).json().items as { id: string }[]).some((e) => e.id === profileId);
const listedName = async (name: string) => ((await new Session(t, nextIp()).get('/v1/directory')).json().items as { displayName: string }[]).some((e) => e.displayName === name);
const audit = async (actor: string) => (await db.owner.query(
  `select action, metadata from app.platform_audit_log where actor_user_id = $1 and action like 'platform.directory.%' order by id`, [actor])).rows as { action: string; metadata: Record<string, unknown> }[];

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, { platformAdminIds: ADMIN_IDS, platformLimits: { perAccountPerMinute: 10_000, perIpPerMinute: 10_000 } });
  const setup = await baseSignUp(t, 'diradmin@example.test');
  ADMIN_IDS.push(await idOf('diradmin@example.test'));
  admin = { s: await signInWith2fa('diradmin@example.test', await enable2fa(setup)), userId: await idOf('diradmin@example.test') };
  owner = await baseSignUp(t, 'dirowner@example.test');
  ownerId = await idOf('dirowner@example.test');
  const r = await owner.put('/v1/directory/me', profile);
  assert.equal(r.statusCode, 200, r.body);
  profileId = r.json().id;
  assert.equal((await owner.post('/v1/directory/me/publish', {})).statusCode, 200);
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('gate (K164)', () => {
  test('non-admins, signed-out visitors and admins without a 2FA session get the missing-route 404', async () => {
    const nofaSetup = await baseSignUp(t, 'dirnofa@example.test');
    ADMIN_IDS.push(await idOf('dirnofa@example.test'));
    const users = [owner, new Session(t, nextIp()), nofaSetup];
    for (const s of users) {
      for (const [method, url] of [['GET', `/v1/platform/directory/${profileId}`], ['POST', `/v1/platform/directory/${profileId}/lock`], ['POST', `/v1/platform/directory/${profileId}/unlock`]] as const) {
        const r = await s.request({ method, url, ...(method === 'POST' ? { payload: { reason: 'x' } } : {}) });
        assert.equal(r.statusCode, 404, `${method} ${url}`);
      }
    }
    // 2FA'yı açmış ama bu oturumda ikinci adımı geçmemiş yönetici de 404.
    await enable2fa(nofaSetup);
    assert.equal((await nofaSetup.post(`/v1/platform/directory/${profileId}/lock`, { reason: 'x' })).statusCode, 404);
    assert.equal(await listed(), true, 'nothing changed');
  });

  test('admin writes need the exact web origin (404 otherwise)', async () => {
    const r = await admin.s.request({ method: 'POST', url: `/v1/platform/directory/${profileId}/lock`, payload: { reason: 'x' }, headers: { origin: `${PUBLIC_WEB_URL}.evil.test` } });
    assert.equal(r.statusCode, 404);
    assert.equal(await listed(), true);
  });
});

describe('lock and unlock (K164–K166)', () => {
  test('the admin sees the profile with its owner and lock state; the view is audited', async () => {
    const r = await admin.s.get(`/v1/platform/directory/${profileId}`);
    assert.equal(r.statusCode, 200, r.body);
    const p = r.json();
    assert.deepEqual([p.id, p.displayName, p.published, p.locked], [profileId, 'Sahte Müşavir', true, null]);
    assert.equal(p.owner.id, ownerId);
    assert.deepEqual((await audit(admin.userId)).map((a) => a.action), ['platform.directory.view']);
    assert.equal((await admin.s.get('/v1/platform/directory/00000000-0000-4000-8000-000000000000')).statusCode, 404);
    assert.equal((await admin.s.get('/v1/platform/directory/not-a-uuid')).statusCode, 404);
  });

  test('a reason is mandatory and strict', async () => {
    for (const body of [{}, { reason: '' }, { reason: '   ' }, { reason: 'a\u0007b' }, { reason: 'x'.repeat(501) }, { reason: 'ok', extra: 1 }]) {
      assert.equal((await admin.s.post(`/v1/platform/directory/${profileId}/lock`, body)).statusCode, 400, JSON.stringify(body));
    }
    assert.equal(await listed(), true);
  });

  test('lock unpublishes immediately and is audited with the reason', async () => {
    const r = await admin.s.post(`/v1/platform/directory/${profileId}/lock`, { reason: 'Kimliğe bürünme bildirimi (talep #12)' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().published, false);
    assert.equal(typeof r.json().locked.at, 'string');
    assert.equal(await listed(), false, 'hidden on the very next request');
    const last = (await audit(admin.userId)).at(-1)!;
    assert.equal(last.action, 'platform.directory.lock');
    assert.equal(last.metadata.profile_id, profileId);
    assert.equal(last.metadata.reason, 'Kimliğe bürünme bildirimi (talep #12)');
    assert.equal((await admin.s.post(`/v1/platform/directory/${profileId}/lock`, { reason: 'again' })).statusCode, 409, 'already locked');
  });

  test('the owner sees "locked" (without the internal reason) and cannot republish via the API', async () => {
    const mine = (await owner.get('/v1/directory/me')).json().profile;
    assert.equal(mine.published, false);
    assert.equal(mine.locked, true);
    assert.ok(!JSON.stringify(mine).includes('bürünme'), 'the internal reason is not shown to the owner (K166)');
    const r = await owner.post('/v1/directory/me/publish', {});
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().error.code, 'directory_profile_locked');
    // Kaydetmek yayımlamaz; kilit kalır.
    assert.equal((await owner.put('/v1/directory/me', { ...profile, city: 'İzmir' })).statusCode, 200);
    assert.equal((await owner.get('/v1/directory/me')).json().profile.locked, true);
    assert.equal(await listed(), false);
  });

  test('the database refuses republishing as accrora_app and the app role cannot write the lock fields', async () => {
    await assert.rejects(asApp(db.app, { userId: ownerId }, (c) => c.query(`update app.directory_profile set published = true where id = $1`, [profileId])),
      /directory_profile_lock|check constraint|locked/i);
    // Kilit kullanıcıya bağlı ayrı kayıtta (K169); uygulama rolü yalnız kendi kaydını okur, yazamaz.
    assert.equal((await asApp(db.app, { userId: ownerId }, (c) => c.query(`select count(*)::int as n from app.directory_lock where unlocked_at is null`))).rows[0].n, 1);
    for (const q of [
      `update app.directory_lock set unlocked_at = now() where user_id = $1`,
      `delete from app.directory_lock where user_id = $1`,
      `insert into app.directory_lock (user_id, profile_id, locked_by, reason) values ($1, gen_random_uuid(), $1, 'r')`,
    ]) {
      await assert.rejects(asApp(db.app, { userId: ownerId }, (c) => c.query(q, [ownerId])), /permission denied/i, q);
    }
    await assert.rejects(asApp(db.app, { userId: ownerId }, (c) => c.query(`select app.platform_directory_set_lock('x', null, null, $1::uuid, true, 'r')`, [profileId])),
      /platform_forbidden|does not exist|permission denied/i);
    const row = (await db.owner.query(`select p.published, exists (select 1 from app.directory_lock l where l.user_id = p.user_id and l.unlocked_at is null) as locked
      from app.directory_profile p where p.id = $1`, [profileId])).rows[0];
    assert.deepEqual([row.published, row.locked], [false, true]);
  });

  test('a new profile cannot be inserted already locked by the app role', async () => {
    const other = await baseSignUp(t, 'dirother@example.test');
    const otherId = await idOf('dirother@example.test');
    await assert.rejects(asApp(db.app, { userId: otherId }, (c) => c.query(
      `insert into app.directory_lock (user_id, profile_id, locked_by, reason) values ($1, gen_random_uuid(), $1, 'r')`, [otherId])), /permission denied/i);
    void other;
  });

  test('deleting does not bypass the lock (K169): the lock stays on the user; recreate + publish is refused (API and DB)', async () => {
    const del = await owner.delete('/v1/directory/me');
    assert.equal(del.statusCode, 200, del.body);
    const me = (await owner.get('/v1/directory/me')).json();
    assert.equal(me.profile, null);
    assert.equal(me.locked, true, 'the owner still sees the lock without a profile');
    assert.equal((await db.owner.query(`select count(*)::int as n from app.directory_lock where user_id = $1 and unlocked_at is null`, [ownerId])).rows[0].n, 1);
    const again = await owner.put('/v1/directory/me', { ...profile, displayName: 'Yeni Ad' });
    assert.equal(again.statusCode, 200, again.body);
    assert.notEqual(again.json().id, profileId);
    assert.equal(again.json().locked, true);
    const pub = await owner.post('/v1/directory/me/publish', {});
    assert.equal(pub.statusCode, 409);
    assert.equal(pub.json().error.code, 'directory_profile_locked');
    await assert.rejects(asApp(db.app, { userId: ownerId }, (c) => c.query(`update app.directory_profile set published = true where user_id = $1`, [ownerId])), /directory_profile_locked/);
    assert.equal(await listedName('Yeni Ad'), false);
    // Yönetici eski profil kimliğinden (talepteki directory:<kimlik>) hâlâ görür ve kilidi açabilir.
    const view = await admin.s.get(`/v1/platform/directory/${profileId}`);
    assert.equal(view.statusCode, 200, view.body);
    assert.equal(view.json().deleted, true);
    assert.notEqual(view.json().locked, null);
    assert.equal(view.json().owner.id, ownerId);
  });

  test('unlock needs a reason, is audited, keeps the profile unpublished; the owner may publish again', async () => {
    assert.equal((await admin.s.post(`/v1/platform/directory/${profileId}/unlock`, {})).statusCode, 400);
    const r = await admin.s.post(`/v1/platform/directory/${profileId}/unlock`, { reason: 'Kimlik doğrulandı' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().locked, null);
    assert.equal(r.json().published, false);
    assert.equal(await listedName('Yeni Ad'), false, 'unlock does not republish');
    const last = (await audit(admin.userId)).at(-1)!;
    assert.deepEqual([last.action, last.metadata.reason], ['platform.directory.unlock', 'Kimlik doğrulandı']);
    assert.equal((await admin.s.post(`/v1/platform/directory/${profileId}/unlock`, { reason: 'again' })).statusCode, 409, 'not locked');
    assert.equal((await owner.get('/v1/directory/me')).json().profile.locked, false);
    assert.equal((await owner.post('/v1/directory/me/publish', {})).statusCode, 200);
    assert.equal(await listedName('Yeni Ad'), true);
  });

  test('there is no admin delete: no admin delete route and the owner row stays', async () => {
    assert.equal((await admin.s.request({ method: 'DELETE', url: `/v1/platform/directory/${profileId}`, headers: { origin: PUBLIC_WEB_URL } })).statusCode, 404);
    assert.equal((await db.owner.query(`select count(*)::int as n from app.directory_profile where user_id = $1`, [ownerId])).rows[0].n, 1);
  });
});
