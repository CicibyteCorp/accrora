// Hesap güvenliği ekranlarının API desteği (DECISIONS K75): oturum listesi belirteç göstermez, oturum kimliğiyle
// iptal, diğerlerini kapatma; Better Auth'un belirteç döndüren/isteyen oturum uç noktaları dışarı kapalı;
// /v1/me 2FA durumunu verir; 2FA kapatma ve parola değiştirme parola ister.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, nextIp, PASSWORD, Session, signUp, type TestApp } from './helpers/app.ts';
import { freshTotp } from './helpers/totp.ts';

let db: TestDatabase;
let t: TestApp;

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
});

after(async () => {
  await t?.close();
  await db?.close();
});

async function second(email: string, password = PASSWORD): Promise<Session> {
  const s = new Session(t, nextIp());
  const r = await s.request({ method: 'POST', url: '/auth/sign-in/email', payload: { email, password }, headers: { 'user-agent': 'PhoneBrowser/1.0' } });
  assert.equal(r.statusCode, 200, r.body);
  return s;
}

describe('session list', () => {
  test('lists the user\'s sessions with the current one marked and never exposes a token', async () => {
    const laptop = await signUp(t, 'list@x.test');
    const phone = await second('list@x.test');
    const r = await laptop.get('/v1/me/sessions');
    assert.equal(r.statusCode, 200, r.body);
    const body = r.json();
    assert.equal(body.sessions.length, 2);
    assert.equal(body.sessions.filter((s: { current: boolean }) => s.current).length, 1);
    assert.ok(body.sessions.some((s: { userAgent: string | null; ipAddress: string | null }) => s.userAgent === 'PhoneBrowser/1.0' && s.ipAddress === phone.ip));
    for (const s of body.sessions) {
      assert.deepEqual(Object.keys(s).sort(), ['createdAt', 'current', 'expiresAt', 'id', 'ipAddress', 'lastActiveAt', 'userAgent']);
    }
    const tokens = await db.owner.query(`select token from auth_session`);
    for (const row of tokens.rows) assert.ok(!r.body.includes(row.token), 'no session token in the response');
  });

  test('Better Auth endpoints that return or take raw session tokens are not reachable', async () => {
    const s = await signUp(t, 'raw@x.test');
    assert.equal((await s.get('/auth/list-sessions')).statusCode, 404);
    const token = (await db.owner.query(`select token from auth_session limit 1`)).rows[0].token;
    assert.equal((await s.post('/auth/revoke-session', { token })).statusCode, 404);
  });
});

describe('revoking sessions', () => {
  test('a session is revoked by id; the other device is signed out, this one stays', async () => {
    const laptop = await signUp(t, 'rev@x.test');
    const phone = await second('rev@x.test');
    const list = (await laptop.get('/v1/me/sessions')).json().sessions as { id: string; current: boolean }[];
    const other = list.find((s) => !s.current)!;
    const r = await laptop.delete(`/v1/me/sessions/${other.id}`);
    assert.equal(r.statusCode, 200, r.body);
    assert.equal((await phone.get('/v1/me')).statusCode, 401);
    assert.equal((await laptop.get('/v1/me')).statusCode, 200);
    const audit = await db.owner.query(`select count(*)::int as n from audit_log where action = 'auth.session_revoked' and target_id = $1`, [other.id]);
    assert.equal(audit.rows[0].n, 1);
  });

  test('another user\'s session id is not found and stays valid', async () => {
    const mallory = await signUp(t, 'mallory@x.test');
    const alice = await signUp(t, 'alice@x.test');
    const aliceSession = ((await alice.get('/v1/me/sessions')).json().sessions as { id: string }[])[0]!.id;
    assert.equal((await mallory.delete(`/v1/me/sessions/${aliceSession}`)).statusCode, 404);
    assert.equal((await mallory.delete('/v1/me/sessions/not-a-session')).statusCode, 404);
    assert.equal((await alice.get('/v1/me')).statusCode, 200);
  });

  test('revoke-others keeps only the current session', async () => {
    const laptop = await signUp(t, 'others@x.test');
    const phone = await second('others@x.test');
    const tablet = await second('others@x.test');
    const r = await laptop.post('/v1/me/sessions/revoke-others', {});
    assert.equal(r.statusCode, 200, r.body);
    assert.equal((await phone.get('/v1/me')).statusCode, 401);
    assert.equal((await tablet.get('/v1/me')).statusCode, 401);
    const left = (await laptop.get('/v1/me/sessions')).json().sessions;
    assert.equal(left.length, 1);
    assert.equal(left[0].current, true);
  });

  test('session routes need a session and the web origin', async () => {
    const anon = new Session(t, nextIp());
    assert.equal((await anon.get('/v1/me/sessions')).statusCode, 401);
    const s = await signUp(t, 'origin-s@x.test');
    const r = await s.request({ method: 'POST', url: '/v1/me/sessions/revoke-others', payload: {}, headers: { origin: 'https://evil.example' } });
    assert.equal(r.statusCode, 403);
  });
});

describe('two-factor status and password-protected changes', () => {
  test('/v1/me reports two-factor status; disabling needs the password', async () => {
    const s = await signUp(t, 'tfa@x.test');
    assert.equal((await s.get('/v1/me')).json().user.twoFactorEnabled, false);
    const enable = await s.post('/auth/two-factor/enable', { password: PASSWORD });
    assert.equal(enable.statusCode, 200, enable.body);
    const secret = new URL(enable.json().totpURI).searchParams.get('secret')!;
    assert.equal((await s.post('/auth/two-factor/verify-totp', { code: await freshTotp(secret) })).statusCode, 200);
    assert.equal((await s.get('/v1/me')).json().user.twoFactorEnabled, true);
    const wrong = await s.post('/auth/two-factor/disable', { password: 'not the password at all' });
    assert.ok(wrong.statusCode >= 400 && wrong.statusCode < 500, wrong.body);
    assert.equal((await s.get('/v1/me')).json().user.twoFactorEnabled, true);
    assert.equal((await s.post('/auth/two-factor/disable', { password: PASSWORD })).statusCode, 200);
    assert.equal((await s.get('/v1/me')).json().user.twoFactorEnabled, false);
  });

  test('changing the password with revokeOtherSessions signs out other devices', async () => {
    const laptop = await signUp(t, 'chpw@x.test');
    const phone = await second('chpw@x.test');
    const r = await laptop.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'a brand new password 2026', revokeOtherSessions: true });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal((await phone.get('/v1/me')).statusCode, 401);
    assert.equal((await laptop.get('/v1/me')).statusCode, 200);
    const wrong = await laptop.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'yet another password 2026' });
    assert.ok(wrong.statusCode >= 400 && wrong.statusCode < 500, 'old password no longer works');
  });
});
