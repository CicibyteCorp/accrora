// Hız sınırı inceleme bulguları (2026-11-29, bağımsız doğrulama web-launch b831120):
//  1) IPv6 kovası tam adres değil /64; `::ffff:a.b.c.d` IPv4 sayılır; aynı adresin farklı yazımları aynı kova.
//     Aynı anahtar Fastify genel sınırında da (DECISIONS K78).
//  2) Hesap başına giriş sınırı atomik: hak parola denetiminden ÖNCE ayrılır, başarılı girişte geri verilir.
//  3) Kilitleme DoS'u: sıkı sınır hesap + ağ (/24, /64) başına; hesap geneli daha yüksek tavan; başarılı parola
//     sıfırlama hesabın kilidini kaldırır (K79).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { isIP } from 'node:net';
import { createDb } from '../src/db/client.ts';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, lastMailTo, PASSWORD, PUBLIC_WEB_URL, signUp, type TestApp } from './helpers/app.ts';

const EDGE = '10.231.10.2';
let db: TestDatabase;
let t: TestApp;
let handle: ReturnType<typeof createDb>;

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, { trustProxy: [EDGE] });
  handle = createDb(db.appUrl);
});

after(async () => {
  await handle?.pool.end();
  await t?.close();
  await db?.close();
});

const v6 = (n: number) => `2001:db8:aa:bb:${(n + 1).toString(16)}::${(n + 7).toString(16)}`;

describe('1) client address keys', () => {
  test('IPv6 is keyed by /64; v4-mapped IPv6 is IPv4; spellings of one address share a key', async () => {
    const { ipBucketKey, ipNetworkKey } = await import('../src/client-ip.ts');
    for (let i = 0; i < 40; i++) assert.equal(isIP(v6(i)), 6, 'node:net accepts the sample');
    const keys = new Set(Array.from({ length: 40 }, (_, i) => ipBucketKey(v6(i))));
    assert.equal(keys.size, 1, 'every address of one /64 has the same key');
    assert.notEqual(ipBucketKey('2001:db8:aa:bb::1'), ipBucketKey('2001:db8:aa:bc::1'), 'another /64 is another key');
    assert.equal(ipBucketKey('::ffff:198.51.100.5'), ipBucketKey('198.51.100.5'));
    assert.equal(ipBucketKey('::FFFF:c633:6405'), ipBucketKey('198.51.100.5'), 'hex-written mapped address');
    assert.equal(ipBucketKey('0:0:0:0:0:ffff:198.51.100.5'), ipBucketKey('198.51.100.5'));
    const spellings = ['2001:DB8:0:0:1::1', '2001:db8::1:0:0:1', '2001:0db8:0000:0000:0001:0000:0000:0001', '2001:db8:0:0:1:0:0:1'];
    for (const s of spellings) assert.equal(isIP(s), 6, s);
    assert.equal(new Set(spellings.map(ipBucketKey)).size, 1);
    assert.equal(ipBucketKey('fe80::1%eth0'), ipBucketKey('fe80::2'), 'zone index ignored, same /64');
    assert.notEqual(ipBucketKey('198.51.100.5'), ipBucketKey('198.51.100.6'), 'IPv4 stays per address');
    // Ağ anahtarı (kilitleme için): IPv4 /24, IPv6 /64.
    assert.equal(ipNetworkKey('198.51.100.5'), ipNetworkKey('198.51.100.200'));
    assert.notEqual(ipNetworkKey('198.51.100.5'), ipNetworkKey('198.51.101.5'));
    assert.equal(ipNetworkKey('::ffff:198.51.100.9'), ipNetworkKey('198.51.100.5'));
    assert.equal(ipNetworkKey(v6(1)), ipNetworkKey(v6(30)));
  });

  test('40 addresses in one /64 share one IP bucket (takeIp 10/hour)', async () => {
    const { RateLimiter } = await import('../src/rate-limit.ts');
    const limiter = new RateLimiter(handle.db);
    let passed = 0;
    for (let i = 0; i < 40; i++) if (await limiter.takeIp('review-v6', v6(i), 10, 30)) passed++;
    assert.equal(passed, 10);
    let mapped = 0;
    for (const a of ['198.51.100.77', '::ffff:198.51.100.77', '::ffff:c633:644d']) for (let i = 0; i < 2; i++) if (await limiter.takeIp('review-v4', a, 3, 30)) mapped++;
    assert.equal(mapped, 3, 'v4 and its mapped spellings share the bucket');
  });

  test('sign-ups from one /64 behind the proxy hit the per-address limit together', async () => {
    const t2 = await createTestApp(db, { trustProxy: [EDGE], authLimits: { signUpPerIpHour: 3 } });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) {
        codes.push((await t2.app.inject({
          method: 'POST', url: '/auth/sign-up/email', remoteAddress: EDGE,
          headers: { origin: PUBLIC_WEB_URL, 'x-forwarded-for': `2001:db8:5:6:${i}::${i + 1}` },
          payload: { email: `six${i}@x.test`, password: PASSWORD, name: 'Six' },
        })).statusCode);
      }
      assert.deepEqual(codes, [200, 200, 200, 429, 429]);
    } finally {
      await t2.close();
    }
  });

  test('the Fastify global limit (300/min) is keyed the same way', async () => {
    let last = 0;
    for (let i = 0; i < 301; i++) {
      last = (await t.app.inject({ method: 'GET', url: '/v1/health', remoteAddress: EDGE, headers: { 'x-forwarded-for': `2001:db8:77:88:${(i % 65535).toString(16)}::1` } })).statusCode;
    }
    assert.equal(last, 429, 'the 301st request from one /64 is throttled');
    const other = await t.app.inject({ method: 'GET', url: '/v1/health', remoteAddress: EDGE, headers: { 'x-forwarded-for': '2001:db8:77:89::1' } });
    assert.equal(other.statusCode, 200, 'another /64 is not');
  });
});

/** Kenar vekili arkasından giriş denemesi. */
const signIn = (app: TestApp, client: string, email: string, password: string) => app.app.inject({
  method: 'POST', url: '/auth/sign-in/email', remoteAddress: EDGE,
  headers: { origin: PUBLIC_WEB_URL, 'x-forwarded-for': client }, payload: { email, password },
});

describe('2) the account limit is reserved atomically before the password check', () => {
  test('60 parallel wrong passwords from one network: at most 10 are checked (401), the rest 429', async () => {
    await signUp(t, 'parallel@x.test');
    const codes = await Promise.all(Array.from({ length: 60 }, (_, i) =>
      signIn(t, `203.0.113.${i + 1}`, 'parallel@x.test', `wrong password ${i} xx`).then((r) => r.statusCode)));
    const checked = codes.filter((c) => c === 401).length;
    assert.ok(checked <= 10, `${checked} wrong passwords were checked`);
    assert.equal(checked + codes.filter((c) => c === 429).length, 60, codes.join(','));
  });

  test('a correct password does not consume the counter', async () => {
    await signUp(t, 'correct@x.test');
    for (let i = 0; i < 9; i++) assert.equal((await signIn(t, `192.0.2.${i + 1}`, 'correct@x.test', `wrong ${i} password xx`)).statusCode, 401);
    for (let i = 0; i < 5; i++) assert.equal((await signIn(t, `192.0.2.${20 + i}`, 'correct@x.test', PASSWORD)).statusCode, 200, `correct #${i}`);
    assert.equal((await signIn(t, '192.0.2.30', 'correct@x.test', 'wrong 10 password xx')).statusCode, 401, 'the 10th failure is still checked');
    assert.equal((await signIn(t, '192.0.2.31', 'correct@x.test', PASSWORD)).statusCode, 429, 'then the account is locked for this network');
  });
});

describe('3) lockout DoS', () => {
  test('failures from one network do not lock the account for other networks', async () => {
    await signUp(t, 'victim2@x.test');
    for (let i = 0; i < 12; i++) await signIn(t, `198.18.0.${i + 1}`, 'victim2@x.test', `attacker guess ${i} xx`);
    assert.equal((await signIn(t, '198.18.0.50', 'victim2@x.test', PASSWORD)).statusCode, 429, 'the attacking network is locked');
    assert.equal((await signIn(t, '198.19.7.1', 'victim2@x.test', PASSWORD)).statusCode, 200, 'the victim elsewhere signs in');
    assert.equal((await signIn(t, '2001:db8:900:1::5', 'victim2@x.test', PASSWORD)).statusCode, 200, 'also over IPv6');
  });

  test('an account-wide ceiling still stops a many-network attack; a successful reset lifts the lock', async () => {
    const t3 = await createTestApp(db, { trustProxy: [EDGE], authLimits: { signInFailuresPerAccount: 2, signInFailuresPerAccountTotal: 5 } });
    try {
      await signUp(t3, 'ceiling@x.test');
      const codes: number[] = [];
      for (let i = 0; i < 8; i++) codes.push((await signIn(t3, `100.${64 + i}.0.1`, 'ceiling@x.test', `spread guess ${i} xx`)).statusCode);
      assert.equal(codes.filter((c) => c === 401).length, 5, codes.join(','));
      assert.equal((await signIn(t3, '100.99.0.1', 'ceiling@x.test', PASSWORD)).statusCode, 429, 'the ceiling locks every network');
      // Parola sıfırlama (e-posta bağlantısıyla, yani hesabın sahibi) kilidi kaldırır.
      const req = await t3.app.inject({
        method: 'POST', url: '/auth/request-password-reset', remoteAddress: EDGE,
        headers: { origin: PUBLIC_WEB_URL, 'x-forwarded-for': '100.99.0.1' }, payload: { email: 'ceiling@x.test', redirectTo: '/en/reset-password' },
      });
      assert.equal(req.statusCode, 200);
      const link = (await lastMailTo(t3, 'ceiling@x.test')).text.match(/https?:\/\/\S+#token=(\S+)/);
      assert.ok(link, 'reset mail');
      const done = await t3.app.inject({
        method: 'POST', url: '/auth/reset-password', remoteAddress: EDGE,
        headers: { origin: PUBLIC_WEB_URL, 'x-forwarded-for': '100.99.0.1' }, payload: { token: decodeURIComponent(link[1]!), newPassword: 'a fresh password after lockout' },
      });
      assert.equal(done.statusCode, 200, done.body);
      assert.equal((await signIn(t3, '100.99.0.1', 'ceiling@x.test', 'a fresh password after lockout')).statusCode, 200, 'unlocked after reset');
    } finally {
      await t3.close();
    }
  });
});
