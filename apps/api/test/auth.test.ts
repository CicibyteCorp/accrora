// Kimlik doğrulama: kayıt, e-posta doğrulama, oturum ve iptali, hız sınırı, köken denetimi, MFA (TOTP).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Me } from '@accrora/api-client/contract';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, lastMailTo, linkPath, nextIp, PASSWORD, Session, signUp, type TestApp } from './helpers/app.ts';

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

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of input.replace(/=+$/, '').toUpperCase()) {
    const v = alphabet.indexOf(ch);
    if (v < 0) throw new Error('bad base32');
    bits += v.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** RFC 6238 TOTP (SHA-1, 6 hane, 30 sn). */
function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = h[h.length - 1]! & 0x0f;
  const code = (h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, '0');
}

describe('registration and verification', () => {
  test('rejects a short password', async () => {
    const s = new Session(t, nextIp());
    const r = await s.post('/auth/sign-up/email', { email: 'short@x.test', password: 'short', name: 'S' });
    assert.equal(r.statusCode, 400);
  });

  test('requires a verified email before signing in', async () => {
    const s = new Session(t, nextIp());
    const r = await s.post('/auth/sign-up/email', { email: 'v@x.test', password: PASSWORD, name: 'V' });
    assert.equal(r.statusCode, 200);
    assert.equal((await s.post('/auth/sign-in/email', { email: 'v@x.test', password: PASSWORD })).statusCode, 403);
    assert.equal((await s.get('/v1/me')).statusCode, 401);

    const mail = await lastMailTo(t, 'v@x.test');
    assert.match(mail.text, /^https?:\/\/web\.accrora\.test\/api\/auth\/verify-email\?token=/m);
    await s.get(linkPath(mail, 'verify-email'));
    const signIn = await s.post('/auth/sign-in/email', { email: 'v@x.test', password: PASSWORD });
    assert.equal(signIn.statusCode, 200);
    const me = Me.parse((await s.get('/v1/me')).json());
    assert.equal(me.user.emailVerified, true);
    assert.deepEqual(me.organizations, []);
  });

  test('a forged verification token is rejected', async () => {
    const s = new Session(t, nextIp());
    const r = await s.get('/auth/verify-email?token=forged.token.value');
    assert.notEqual(r.statusCode, 200);
    assert.ok(r.statusCode >= 400 || String(r.headers.location ?? '').includes('error'));
  });

  test('the session cookie is HttpOnly and SameSite=Lax', async () => {
    const s = new Session(t, nextIp());
    await s.post('/auth/sign-up/email', { email: 'c@x.test', password: PASSWORD, name: 'C' });
    await s.get(linkPath(await lastMailTo(t, 'c@x.test'), 'verify-email'));
    const r = await s.post('/auth/sign-in/email', { email: 'c@x.test', password: PASSWORD });
    const cookies = ([] as string[]).concat(r.headers['set-cookie'] ?? []);
    const session = cookies.find((c) => c.includes('session_token'));
    assert.ok(session, 'session cookie set');
    assert.match(session, /HttpOnly/i);
    assert.match(session, /SameSite=Lax/i);
  });

  test('sign-up and sign-in are recorded in the audit log', async () => {
    const r = await db.owner.query(
      `select action from audit_log where tenant_id is null and action in ('auth.user_created', 'auth.session_created')`,
    );
    const actions = new Set(r.rows.map((x) => x.action));
    assert.ok(actions.has('auth.user_created'));
    assert.ok(actions.has('auth.session_created'));
  });
});

describe('sessions', () => {
  test('revoking other sessions logs out the other device immediately', async () => {
    const laptop = await signUp(t, 'multi@x.test');
    const phone = new Session(t, nextIp());
    assert.equal((await phone.post('/auth/sign-in/email', { email: 'multi@x.test', password: PASSWORD })).statusCode, 200);
    assert.equal((await phone.get('/v1/me')).statusCode, 200);

    // Better Auth'un /auth/list-sessions uç noktası belirteç döndürdüğü için kapalı (K75); liste /v1/me/sessions'ta.
    const list = await laptop.get('/v1/me/sessions');
    assert.equal(list.statusCode, 200);
    assert.equal(list.json().sessions.length, 2);

    assert.equal((await laptop.post('/auth/revoke-other-sessions', {})).statusCode, 200);
    assert.equal((await phone.get('/v1/me')).statusCode, 401);
    assert.equal((await laptop.get('/v1/me')).statusCode, 200);
  });

  test('a signed-out cookie cannot be replayed', async () => {
    const s = await signUp(t, 'out@x.test');
    const stolen = s.cookie;
    assert.equal((await s.post('/auth/sign-out', {})).statusCode, 200);
    const replay = new Session(t, nextIp());
    replay.cookie = stolen;
    assert.equal((await replay.get('/v1/me')).statusCode, 401);
  });

  test('a request from a foreign origin is refused', async () => {
    const s = await signUp(t, 'origin@x.test');
    const r = await s.request({ method: 'POST', url: '/auth/sign-out', payload: {}, headers: { origin: 'https://evil.example' } });
    assert.equal(r.statusCode, 403);
    assert.equal((await s.get('/v1/me')).statusCode, 200, 'session still valid');
  });
});

describe('rate limiting', () => {
  test('repeated failed sign-ins from one address are throttled', async () => {
    await signUp(t, 'brute@x.test');
    const attacker = new Session(t, nextIp());
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) {
      codes.push((await attacker.post('/auth/sign-in/email', { email: 'brute@x.test', password: `wrong password ${i}xx` })).statusCode);
    }
    assert.deepEqual(codes.slice(0, 5), [401, 401, 401, 401, 401]);
    assert.equal(codes[5], 429);
    assert.equal(codes[6], 429);
  });

  test('spoofed client address headers do not reset the limit', async () => {
    const attacker = new Session(t, nextIp());
    let last = 0;
    for (let i = 0; i < 7; i++) {
      const spoof = `203.0.113.${i + 1}`;
      last = (await attacker.request({
        method: 'POST',
        url: '/auth/sign-in/email',
        payload: { email: 'brute@x.test', password: `wrong password ${i}yy` },
        headers: { 'x-forwarded-for': spoof, 'x-accrora-client-ip': spoof, 'x-real-ip': spoof },
      })).statusCode;
    }
    assert.equal(last, 429);
  });
});

describe('multi-factor authentication', () => {
  test('TOTP can be enabled and is then required at sign-in', async () => {
    const s = await signUp(t, 'mfa@x.test');
    const enable = await s.post('/auth/two-factor/enable', { password: PASSWORD });
    assert.equal(enable.statusCode, 200, enable.body);
    const { totpURI, backupCodes } = enable.json();
    assert.ok(Array.isArray(backupCodes) && backupCodes.length >= 5);
    const secret = new URL(totpURI).searchParams.get('secret')!;
    assert.match(new URL(totpURI).searchParams.get('issuer') ?? '', /Accrora/);

    const confirm = await s.post('/auth/two-factor/verify-totp', { code: totp(secret) });
    assert.equal(confirm.statusCode, 200, confirm.body);
    const stored = await db.owner.query(`select two_factor_enabled from auth_user where email = 'mfa@x.test'`);
    assert.equal(stored.rows[0].two_factor_enabled, true);

    const device = new Session(t, nextIp());
    const first = await device.post('/auth/sign-in/email', { email: 'mfa@x.test', password: PASSWORD });
    assert.equal(first.statusCode, 200);
    assert.equal(first.json().twoFactorRedirect, true);
    assert.equal((await device.get('/v1/me')).statusCode, 401, 'no session before the second factor');

    assert.equal((await device.post('/auth/two-factor/verify-totp', { code: '000000' === totp(secret) ? '111111' : '000000' })).statusCode, 401);
    const second = await device.post('/auth/two-factor/verify-totp', { code: totp(secret, Date.now() + 30_000) });
    assert.equal(second.statusCode, 200, second.body);
    assert.equal((await device.get('/v1/me')).statusCode, 200);
  });
});
