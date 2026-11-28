// İstek günlüğünde belirteç yok: /auth/* altındaki sorgu değerleri ve yol belirteçleri, her yolda `token`
// sorgu değeri maskelenir (pino req serializer). Davet kabul belirteci API'ye yalnız gövdede gelir.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createOrganization, createTestApp, lastMailTo, linkPath, mailsTo, nextIp, PASSWORD, Session, tokenFrom, type TestApp } from './helpers/app.ts';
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
  const verifyPath = linkPath(verify, 'verify-email');
  const verifyToken = new URL(verifyPath, 'http://x').searchParams.get('token')!;
  await s.get(verifyPath);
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
});
