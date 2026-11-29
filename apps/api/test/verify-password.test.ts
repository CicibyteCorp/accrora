// Doğrulama bağlantısı tek başına doğrulamaz (K114): bağlantı web'de parola sayfasını açar; e-posta yalnız kayıtta
// seçilen parola doğruysa doğrulanır. Saldırgan başkasının adresiyle kendi parolasıyla kayıt olup gerçek sahibin
// bağlantıya tıklamasıyla doğrulanmış hesap elde edemez. Gerçek sahip parolayı bilmiyorsa sıfırlama yapar;
// tamamlanan sıfırlama posta kutusunu kanıtladığı için e-postayı doğrular ve tüm oturumları kapatır.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, lastMailTo, nextIp, PASSWORD, PUBLIC_WEB_URL, Session, type TestApp } from './helpers/app.ts';
import { verificationMail } from '../src/mail-content.ts';
import type { Mail } from '../src/mail.ts';
import { defaultAuthLimits } from '../src/rate-limit.ts';
import * as core from '@accrora/core';

let db: TestDatabase;
let t: TestApp;

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, { captureLogs: true });
});

after(async () => {
  await t?.close();
  await db?.close();
});

const ATTACKER_PASSWORD = 'attacker chosen password 99';
const OWNER_PASSWORD = 'the real owner password 2026';

/** E-postadaki doğrulama bağlantısı (yeni biçim: web sayfası, belirteç parçada). */
function verifyLink(mail: Mail): URL {
  const link = mail.text.match(/https?:\/\/\S+/g)?.find((l) => l.includes('verify-email'));
  if (!link) throw new Error('no verification link');
  return new URL(link);
}

function verifyToken(mail: Mail): string {
  const u = verifyLink(mail);
  const token = new URLSearchParams(u.hash.slice(1)).get('token') ?? u.searchParams.get('token');
  if (!token) throw new Error('no token');
  return token;
}

async function userRow(email: string) {
  return (await db.owner.query(`select id, email_verified from auth_user where email = $1`, [email])).rows[0] as { id: string; email_verified: boolean };
}

async function register(email: string, password: string, lang = 'en-US') {
  const s = new Session(t, nextIp());
  const r = await s.request({ method: 'POST', url: '/auth/sign-up/email', payload: { email, password, name: 'N' }, headers: { 'accept-language': lang } });
  assert.equal(r.statusCode, 200, r.body);
  return { s, mail: await lastMailTo(t, email) };
}

describe('verification needs the sign-up password (K114)', () => {
  test('the takeover: the real owner clicking the link does not verify the attacker account', async () => {
    const email = 'victim-click@x.test';
    const { mail } = await register(email, ATTACKER_PASSWORD);
    const owner = new Session(t, nextIp());
    const token = verifyToken(mail);
    // Eski biçim (Better Auth GET bağlantısı) ve yeni biçim: hiçbiri GET ile doğrulamaz.
    const g = await owner.get(`/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent('/en/sign-in?verified=1')}`);
    assert.notEqual(g.statusCode, 200);
    assert.equal((await userRow(email)).email_verified, false, 'a GET must not verify');
    const attacker = new Session(t, nextIp());
    assert.equal((await attacker.post('/auth/sign-in/email', { email, password: ATTACKER_PASSWORD })).statusCode, 403);
  });

  test('the new mail links to the web password page with the token in the fragment', async () => {
    const { mail } = await register('link-shape@x.test', PASSWORD, 'tr-TR');
    const u = verifyLink(mail);
    assert.equal(u.origin, PUBLIC_WEB_URL);
    assert.equal(u.pathname, '/tr/verify-email');
    assert.equal(u.search, '', 'the token is not in the query string');
    assert.match(u.hash, /^#token=/);
  });

  test('an old link (GET /auth/verify-email?token=…) redirects to the same password page and does not consume the token', async () => {
    const email = 'old-link@x.test';
    const { mail } = await register(email, PASSWORD);
    const token = verifyToken(mail);
    const s = new Session(t, nextIp());
    for (const callback of ['/en/sign-in?verified=1', '/', '/tr/']) {
      const r = await s.request({ method: 'GET', url: `/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent(callback)}`, headers: { 'accept-language': 'en-US' } });
      assert.equal(r.statusCode, 302, r.body);
      const loc = new URL(String(r.headers.location), PUBLIC_WEB_URL);
      assert.equal(loc.origin, PUBLIC_WEB_URL);
      assert.equal(loc.pathname, callback === '/tr/' ? '/tr/verify-email' : '/en/verify-email');
      assert.equal(loc.search, '');
      assert.equal(new URLSearchParams(loc.hash.slice(1)).get('token'), token);
    }
    assert.equal((await userRow(email)).email_verified, false);
    // Belirteç hâlâ kullanılabilir: GET tüketmedi.
    const v = await s.post('/auth/verify-email', { token, password: PASSWORD });
    assert.equal(v.statusCode, 200, v.body);
    assert.equal((await userRow(email)).email_verified, true);
  });

  test('wrong password does not verify; the right one does; the token is single-use', async () => {
    const email = 'pw-check@x.test';
    const { mail } = await register(email, PASSWORD);
    const token = verifyToken(mail);
    const s = new Session(t, nextIp());
    const wrong = await s.post('/auth/verify-email', { token, password: 'not the right password 1' });
    assert.equal(wrong.statusCode, 401, wrong.body);
    assert.equal((await userRow(email)).email_verified, false);
    const ok = await s.post('/auth/verify-email', { token, password: PASSWORD });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal((await userRow(email)).email_verified, true);
    assert.ok(!/session_token=/.test(s.cookie), 'verification does not sign in');
    const again = await s.post('/auth/verify-email', { token, password: PASSWORD });
    assert.equal(again.statusCode, 400, 'a used token is refused');
    assert.equal((await s.post('/auth/sign-in/email', { email, password: PASSWORD })).statusCode, 200);
    const audit = await db.owner.query(`select count(*)::int as n from audit_log where action = 'auth.email_verified' and target_id = $1`, [(await userRow(email)).id]);
    assert.equal(audit.rows[0].n, 1);
  });

  test('forged, malformed and missing tokens are refused; the endpoint needs the web origin', async () => {
    const { mail } = await register('forged@x.test', PASSWORD);
    const token = verifyToken(mail);
    const s = new Session(t, nextIp());
    const [h, p] = token.split('.');
    for (const bad of ['forged.token.value', `${h}.${p}.AAAA`, '', 'x'.repeat(5000)]) {
      const r = await s.post('/auth/verify-email', { token: bad, password: PASSWORD });
      assert.equal(r.statusCode, 400, `${bad.slice(0, 20)} ${r.body}`);
    }
    assert.equal((await s.post('/auth/verify-email', { token })).statusCode, 400, 'password is required');
    const cross = await s.request({ method: 'POST', url: '/auth/verify-email', payload: { token, password: PASSWORD }, headers: { origin: 'https://evil.test' } });
    assert.equal(cross.statusCode, 403);
    assert.equal((await userRow('forged@x.test')).email_verified, false);
  });

  test('the token is short-lived (at most one hour)', async () => {
    const { mail } = await register('ttl@x.test', PASSWORD);
    const payload = JSON.parse(Buffer.from(verifyToken(mail).split('.')[1]!, 'base64url').toString()) as { exp: number; iat: number };
    assert.ok(payload.exp - payload.iat <= 3600, `ttl ${payload.exp - payload.iat}`);
    // Sayfada gösterilen süre ile belirtecin ömrü aynı sabitten gelir.
    assert.equal(payload.exp - payload.iat, (core as Record<string, unknown>).EMAIL_VERIFICATION_TTL_SECONDS);
  });

  test('wrong passwords count against the per-account/network sign-in limit (K79)', async () => {
    const email = 'pw-limit@x.test';
    const { mail } = await register(email, PASSWORD);
    const token = verifyToken(mail);
    const s = new Session(t, nextIp());
    const limit = defaultAuthLimits.signInFailuresPerAccount;
    for (let i = 0; i < limit; i++) {
      assert.equal((await s.post('/auth/verify-email', { token, password: `wrong password number ${i}` })).statusCode, 401);
    }
    assert.equal((await s.post('/auth/verify-email', { token, password: PASSWORD })).statusCode, 429, 'the bucket is full, even for the right password');
    assert.equal((await s.post('/auth/sign-in/email', { email, password: PASSWORD })).statusCode, 429, 'same bucket as sign-in');
    assert.equal((await userRow(email)).email_verified, false);
  });

  test('the real owner without the password resets it: the reset verifies the email and revokes sessions', async () => {
    const email = 'owner-reset@x.test';
    await register(email, ATTACKER_PASSWORD);
    const owner = new Session(t, nextIp());
    assert.equal((await owner.post('/auth/request-password-reset', { email, redirectTo: '/en/reset-password' })).statusCode, 200);
    const reset = await lastMailTo(t, email);
    const resetToken = new URLSearchParams(new URL(reset.text.match(/https?:\/\/\S+reset-password\S+/)![0]).hash.slice(1)).get('token')!;
    const r = await owner.post('/auth/reset-password', { token: resetToken, newPassword: OWNER_PASSWORD });
    assert.equal(r.statusCode, 200, r.body);
    const u = await userRow(email);
    assert.equal(u.email_verified, true, 'a completed reset proves mailbox control');
    const sessions = await db.owner.query(`select count(*)::int as n from auth_session where user_id = $1`, [u.id]);
    assert.equal(sessions.rows[0].n, 0);
    const attacker = new Session(t, nextIp());
    assert.equal((await attacker.post('/auth/sign-in/email', { email, password: ATTACKER_PASSWORD })).statusCode, 401);
    assert.equal((await owner.post('/auth/sign-in/email', { email, password: OWNER_PASSWORD })).statusCode, 200);
  });

  test('the verification token never reaches the logs', async () => {
    const { mail } = await register('log-check@x.test', PASSWORD);
    const token = verifyToken(mail);
    const s = new Session(t, nextIp());
    await s.get(`/auth/verify-email?token=${encodeURIComponent(token)}`);
    await s.post('/auth/verify-email', { token, password: 'wrong wrong wrong 123' });
    await s.post('/auth/verify-email', { token, password: PASSWORD });
    assert.ok(!t.logs.join('\n').includes(token), 'token leaked into the logs');
  });
});

describe('verification mail warns against confirming someone else’s account', () => {
  for (const [locale, sentence] of [['tr', 'Bu hesabı siz açmadıysanız onaylamayın.'], ['en', 'If you did not create this account, do not confirm it.']] as const) {
    test(locale, () => {
      const m = verificationMail(locale, { to: 'a@x.test', name: 'A', url: `${PUBLIC_WEB_URL}/${locale}/verify-email#token=abc` });
      assert.ok(m.text.includes(sentence), m.text);
      assert.ok(m.html!.includes(sentence));
      assert.equal(m.html!.match(/<a /g)?.length, 1, 'link-only content: a single link');
    });
  }
});
