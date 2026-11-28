// Üretim çerezi ve güvenlik başlıkları (DECISIONS K73): https kökte oturum çerezleri `__Host-` önekli
// (Secure, Path=/, Domain yok); API yanıtlarında sıkı CSP, frame-ancestors 'none', nosniff, Referrer-Policy;
// HSTS yalnız https kökte.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, lastMailTo, linkPath, nextIp, PASSWORD, signUp, type TestApp } from './helpers/app.ts';

const HTTPS_WEB = 'https://app.accrora.test';
let db: TestDatabase;
let prod: TestApp;
let dev: TestApp;

before(async () => {
  db = await createTestDatabase();
  prod = await createTestApp(db, { publicWebUrl: HTTPS_WEB });
  dev = await createTestApp(db);
});

after(async () => {
  await prod?.close();
  await dev?.close();
  await db?.close();
});

function setCookies(r: { headers: Record<string, unknown> }): string[] {
  const v = r.headers['set-cookie'];
  return v === undefined ? [] : Array.isArray(v) ? v.map(String) : [String(v)];
}

/** https kökte kayıt + doğrulama + giriş; oturum çerezi satırını ve çerez başlığını döner. */
async function signInProd(email: string) {
  const ip = nextIp();
  const post = (url: string, payload: unknown, cookie = '') => prod.app.inject({
    method: 'POST', url, remoteAddress: ip, payload: payload as object,
    headers: { origin: HTTPS_WEB, ...(cookie ? { cookie } : {}) },
  });
  assert.equal((await post('/auth/sign-up/email', { email, password: PASSWORD, name: 'Prod' })).statusCode, 200);
  const v = await prod.app.inject({ method: 'GET', url: linkPath(await lastMailTo(prod, email), 'verify-email'), remoteAddress: ip });
  assert.ok([200, 302].includes(v.statusCode), v.body);
  const r = await post('/auth/sign-in/email', { email, password: PASSWORD });
  assert.equal(r.statusCode, 200, r.body);
  const cookies = setCookies(r);
  const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
  return { cookies, cookie, post, ip };
}

describe('production session cookies', () => {
  test('every auth cookie on an https site uses the __Host- prefix: Secure, Path=/, no Domain', async () => {
    const { cookies, cookie, ip } = await signInProd('host@x.test');
    assert.ok(cookies.length >= 1);
    for (const c of cookies) {
      const name = c.split('=')[0]!;
      assert.match(name, /^__Host-/, c);
      assert.match(c, /;\s*Secure/i, c);
      assert.match(c, /;\s*Path=\/(;|$)/i, c);
      assert.doesNotMatch(c, /;\s*Domain=/i, c);
      assert.match(c, /;\s*HttpOnly/i, c);
      assert.match(c, /;\s*SameSite=Lax/i, c);
    }
    const me = await prod.app.inject({ method: 'GET', url: '/v1/me', remoteAddress: ip, headers: { cookie } });
    assert.equal(me.statusCode, 200, 'the __Host- cookie authenticates');
  });

  test('the two-factor challenge cookie is __Host- too', async () => {
    const { cookie, post } = await signInProd('host2fa@x.test');
    const enable = await post('/auth/two-factor/enable', { password: PASSWORD }, cookie);
    assert.equal(enable.statusCode, 200, enable.body);
    const secret = new URL(enable.json().totpURI).searchParams.get('secret')!;
    const { totp } = await import('./helpers/totp.ts');
    assert.equal((await post('/auth/two-factor/verify-totp', { code: totp(secret) }, cookie)).statusCode, 200);
    const again = await post('/auth/sign-in/email', { email: 'host2fa@x.test', password: PASSWORD });
    assert.equal(again.statusCode, 200);
    assert.equal(again.json().twoFactorRedirect, true);
    const names = setCookies(again).map((c) => c.split('=')[0]!);
    assert.ok(names.length > 0 && names.every((n) => n.startsWith('__Host-')), names.join(','));
  });

  test('a plain-http (development) site keeps unprefixed, non-Secure cookies', async () => {
    const s = await signUp(dev, 'dev@x.test');
    assert.ok(s.cookie.length > 0);
    assert.doesNotMatch(s.cookie, /__Host-|__Secure-/);
  });
});

describe('API security headers', () => {
  for (const [label, url] of [['health', '/v1/health'], ['not found', '/v1/nothing-here'], ['auth', '/auth/get-session']] as const) {
    test(`${label}: strict CSP, no framing, nosniff, referrer policy`, async () => {
      const r = await dev.app.inject({ method: 'GET', url });
      const csp = String(r.headers['content-security-policy'] ?? '');
      assert.match(csp, /default-src 'none'/, csp);
      assert.match(csp, /frame-ancestors 'none'/, csp);
      assert.equal(r.headers['x-content-type-options'], 'nosniff');
      assert.equal(r.headers['x-frame-options'], 'DENY');
      assert.equal(r.headers['referrer-policy'], 'no-referrer');
      assert.equal(r.headers['strict-transport-security'], undefined, 'no HSTS on a plain-http site');
    });
  }

  test('HSTS is sent only when the public site is https', async () => {
    const r = await prod.app.inject({ method: 'GET', url: '/v1/health' });
    const hsts = String(r.headers['strict-transport-security'] ?? '');
    const age = Number(/max-age=(\d+)/.exec(hsts)?.[1] ?? 0);
    assert.ok(age >= 31536000, hsts);
    assert.match(String(r.headers['content-security-policy']), /frame-ancestors 'none'/);
  });
});
