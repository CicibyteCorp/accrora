// İstek günlüğünde belirteç yok: /auth/* altındaki sorgu değerleri ve yol belirteçleri, her yolda `token`
// sorgu değeri maskelenir (pino req serializer). Davet kabul belirteci API'ye yalnız gövdede gelir.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createOrganization, createTestApp, lastMailTo, mailsTo, verifyEmail, verifyTokenFrom, nextIp, PASSWORD, Session, tokenFrom, type TestApp } from './helpers/app.ts';
import { redactRequestUrl } from '../src/app.ts';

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

test('verification, reset and invitation tokens never reach the request log', async () => {
  const s = new Session(t, nextIp());
  assert.equal((await s.post('/auth/sign-up/email', { email: 'logged@redact.test', password: PASSWORD, name: 'L', callbackURL: '/en/sign-in?verified=1' })).statusCode, 200);
  const verify = await lastMailTo(t, 'logged@redact.test');
  const verifyToken = verifyTokenFrom(verify);
  // Eski biçim bağlantı (GET, sorguda belirteç) parola sayfasına yönlenir; doğrulama POST ile (K114).
  await s.get(`/auth/verify-email?token=${verifyToken}&callbackURL=%2Fen%2Fsign-in`);
  assert.equal((await verifyEmail(s, verify)).statusCode, 200);
  assert.equal((await s.post('/auth/sign-in/email', { email: 'logged@redact.test', password: PASSWORD })).statusCode, 200);

  await new Session(t, nextIp()).post('/auth/request-password-reset', { email: 'logged@redact.test', redirectTo: '/en/reset-password' });
  const reset = (await mailsTo(t, 'logged@redact.test')).find((m) => m.text.includes('reset-password#token='))!;
  const resetToken = new URLSearchParams(new URL(reset.text.match(/https?:\/\/\S+reset-password\S*/)![0]).hash.slice(1)).get('token')!;
  // Better Auth'un geri dönüş uç noktası belirteci yolda taşır.
  await new Session(t, nextIp()).get(`/auth/reset-password/${resetToken}?callbackURL=${encodeURIComponent('/en/reset-password')}`);

  const org = await createOrganization(s, 'Redact Co');
  await s.post(`/v1/organizations/${org}/invitations`, { email: 'guest@redact.test', role: 'viewer' });
  const inviteToken = tokenFrom(await lastMailTo(t, 'guest@redact.test'));
  await s.post('/v1/invitations/accept', { token: inviteToken });
  await s.get(`/v1/me?token=${inviteToken}`);

  // Önekli (web /api öneki API'ye ulaşırsa) ve başka önekli 404 istekleri de maskelenir.
  for (const path of [
    `/api/auth/reset-password/${resetToken}`, `/api/auth/verify-email/${verifyToken}`, `//auth/reset-password/${resetToken}`,
    `/api/%61uth/reset-password/${resetToken}`, `/x/y/auth/reset-password/${resetToken}?token=${verifyToken}`, `/AUTH/reset-password/${resetToken}`,
    `/en/reset-password/${resetToken}`, `/%2561uth/reset-password/${resetToken}`,
  ]) {
    const r = await new Session(t, nextIp()).get(path);
    assert.ok(r.statusCode >= 300, `${path}: ${r.statusCode}`);
  }

  const logs = t.logs.join('\n');
  assert.match(logs, /incoming request/);
  assert.match(logs, /\/auth\/verify-email\?token=\[redacted\]/);
  for (const [name, secret] of [['verification', verifyToken], ['reset', resetToken], ['invitation', inviteToken]] as const) {
    assert.ok(secret.length > 10);
    assert.ok(!logs.includes(secret), `${name} token in the log`);
  }
});

test('the URL redaction rule', () => {
  assert.equal(redactRequestUrl('/auth/verify-email?token=abc.def&callbackURL=%2Fen'), '/auth/verify-email?token=[redacted]&callbackURL=[redacted]');
  assert.equal(redactRequestUrl('/auth/reset-password/SECRET123?callbackURL=%2Fen'), '/auth/reset-password/[redacted]?callbackURL=[redacted]');
  assert.equal(redactRequestUrl('/%61uth/verify-email?token=abc'), '/%61uth/verify-email?token=[redacted]');
  assert.equal(redactRequestUrl('/v1/me?token=abc&x=1'), '/v1/me?token=[redacted]&x=1');
  assert.equal(redactRequestUrl('/v1/organizations'), '/v1/organizations');
  assert.equal(redactRequestUrl('/api/auth/reset-password/SECRET'), '/api/auth/reset-password/[redacted]');
  assert.equal(redactRequestUrl('//auth/reset-password/SECRET?x=1'), '//auth/reset-password/[redacted]?x=[redacted]');
  assert.equal(redactRequestUrl('/api/%61uth/reset-password/SECRET'), '/api/auth/reset-password/[redacted]');
  assert.equal(redactRequestUrl('/en/reset-password/SECRET'), '/en/reset-password/[redacted]');
  assert.ok(!redactRequestUrl('/%2561uth/reset-password/SECRET').includes('SECRET'));
  // Çift kodlanmış kimlik öneki, belirteç taşımayan bir uç adıyla da tanınır (yol ve sorgu maskeli).
  const doubled = redactRequestUrl('/%2561uth/callback/SECRET?code=CODE123');
  assert.ok(!doubled.includes('SECRET') && !doubled.includes('CODE123'), doubled);
  assert.ok(!redactRequestUrl('/AUTH/verify-email/SECRET').includes('SECRET'));
});
