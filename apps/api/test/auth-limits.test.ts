// IP ve hesap başına sınırlar (DECISIONS K71) ve K50 kalıntı riski: tek bir istemci adresi e-posta türü
// havuzlarını (doğrulama, sıfırlama, davet) tüketemez. Sayaçlar veritabanındadır (0017): yeniden başlatma sıfırlamaz.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, PASSWORD, PUBLIC_WEB_URL, signUp, nextIp, Session, type TestApp } from './helpers/app.ts';

const EDGE = '10.231.10.2';
let db: TestDatabase;
let t: TestApp;

const LIMITS = {
  signUpPerIpHour: 3,
  verificationPerIpHour: 2,
  verificationPerAccountHour: 2,
  resetPerIpHour: 2,
  resetPerAccountHour: 2,
  signInFailuresPerAccount: 3,
  invitePerIpHour: 2,
};

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, { trustProxy: [EDGE], authLimits: LIMITS, mailLimits: { globalPerHour: 20, recipientPerHour: 50, recipientPerDay: 50 } });
});

after(async () => {
  await t?.close();
  await db?.close();
});

/** Kenar vekilinin arkasındaki bir istemciden istek. */
const from = (client: string, url: string, payload: Record<string, unknown>) => t.app.inject({
  method: 'POST', url, remoteAddress: EDGE, payload,
  headers: { origin: PUBLIC_WEB_URL, 'x-forwarded-for': client },
});

async function sentCount(kind: string): Promise<number> {
  await t.mailIdle();
  const r = await db.owner.query(`select count(*)::int as n from mail_delivery where kind = $1`, [kind]);
  return r.rows[0].n;
}

describe('per-address limits on mail-triggering routes (K50 residual risk)', () => {
  test('one address cannot drain the verification pool with anonymous sign-ups', async () => {
    const attacker = '198.51.100.50';
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) {
      codes.push((await from(attacker, '/auth/sign-up/email', { email: `flood${i}@x.test`, password: PASSWORD, name: 'Flood' })).statusCode);
    }
    assert.deepEqual(codes, [200, 200, 200, 429, 429]);
    assert.equal(await sentCount('verification'), 3, 'only the allowed sign-ups reserved a verification slot');
    // The pool (20/hour) keeps room for real users: one address got only 3 slots.
    const real = await from('198.51.100.51', '/auth/sign-up/email', { email: 'real@x.test', password: PASSWORD, name: 'Real' });
    assert.equal(real.statusCode, 200);
    assert.equal(await sentCount('verification'), 4);
    const rows = await db.owner.query(`select count(*)::int as n from auth_user where email like 'flood%'`);
    assert.equal(rows.rows[0].n, 3, 'throttled sign-ups create no user');
  });

  test('verification resends are limited per address (429) and per account (same answer, no mail)', async () => {
    const ip = '198.51.100.52';
    const a = await from(ip, '/auth/send-verification-email', { email: 'real@x.test' });
    const b = await from(ip, '/auth/send-verification-email', { email: 'real@x.test' });
    const before = await sentCount('verification');
    // Hesap kovası dolu: yanıt aynı kalır (hesabın varlığı veya sınır anlaşılmaz, K51), e-posta gönderilmez.
    const c = await from('198.51.100.53', '/auth/send-verification-email', { email: 'real@x.test' });
    assert.deepEqual([a.statusCode, b.statusCode, c.statusCode], [200, 200, 200]);
    assert.equal(c.body, a.body);
    assert.equal(await sentCount('verification'), before, 'the third resend for one account sends nothing, even from a new address');
    const d = await from(ip, '/auth/send-verification-email', { email: 'flood0@x.test' });
    assert.equal(d.statusCode, 429, 'the address is out of resends');
  });

  test('one address cannot drain the reset pool with requests for many known addresses', async () => {
    const ip = '198.51.100.54';
    const codes: number[] = [];
    // Better Auth'un kendi sınırı dakikada 3; buradaki 3. ret bu sınırdan değil, saatlik IP sınırındandır.
    for (let i = 0; i < 4; i++) codes.push((await from(ip, '/auth/request-password-reset', { email: `known${i}@x.test` })).statusCode);
    assert.deepEqual(codes, [200, 200, 429, 429]);
  });

  test('reset requests for one account are limited across addresses without changing the answer', async () => {
    await signUp(t, 'target@x.test');
    const resets = async () => (await t.mailIdle(), t.mailer.sent.filter((m) => m.to === 'target@x.test' && /reset-password/.test(m.text)).length);
    const bodies: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await from(`198.51.100.${60 + i}`, '/auth/request-password-reset', { email: 'target@x.test' });
      assert.equal(r.statusCode, 200);
      bodies.push(r.body);
    }
    assert.equal(new Set(bodies).size, 1, 'the response never changes');
    assert.equal(await resets(), 2, 'only two reset mails for one account per hour');
    // Hesap adı büyük/küçük harf ve boşlukla değiştirilerek atlatılamaz.
    const r = await from('198.51.100.64', '/auth/request-password-reset', { email: ' TARGET@x.test' });
    assert.ok([200, 400].includes(r.statusCode));
    const upper = await from('198.51.100.65', '/auth/request-password-reset', { email: 'TARGET@x.test' });
    assert.equal(upper.statusCode, 200);
    assert.equal(await resets(), 2);
  });
});

describe('per-account sign-in limit', () => {
  test('failed sign-ins for one account from many addresses lock that account for the window, not others', async () => {
    const victim = await signUp(t, 'victim@x.test');
    assert.ok(victim);
    await signUp(t, 'bystander@x.test');
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) {
      codes.push((await from(`198.51.100.${70 + i}`, '/auth/sign-in/email', { email: 'victim@x.test', password: `wrong password ${i} xx` })).statusCode);
    }
    assert.deepEqual(codes, [401, 401, 401, 429]);
    const right = await from('198.51.100.80', '/auth/sign-in/email', { email: 'Victim@x.test', password: PASSWORD });
    assert.equal(right.statusCode, 429, 'the account bucket is keyed by the normalized address');
    const other = await from('198.51.100.81', '/auth/sign-in/email', { email: 'bystander@x.test', password: PASSWORD });
    assert.equal(other.statusCode, 200);
  });

  test('the account bucket opens again when its window ends', async () => {
    const short = await createTestApp(db, { trustProxy: [EDGE], authLimits: { signInFailuresPerAccount: 2, signInFailureWindowSeconds: 1 } });
    try {
      await signUp(short, 'window@x.test');
      const attempt = (password: string, i: number) => short.app.inject({
        method: 'POST', url: '/auth/sign-in/email', remoteAddress: EDGE,
        headers: { origin: PUBLIC_WEB_URL, 'x-forwarded-for': `198.51.100.${120 + i}` }, payload: { email: 'window@x.test', password },
      });
      const codes = [(await attempt('wrong password one xx', 0)).statusCode, (await attempt('wrong password two xx', 1)).statusCode, (await attempt(PASSWORD, 2)).statusCode];
      assert.deepEqual(codes, [401, 401, 429]);
      await new Promise((r) => setTimeout(r, 1300));
      assert.equal((await attempt(PASSWORD, 3)).statusCode, 200, 'a new window starts empty');
    } finally {
      await short.close();
    }
  });

  test('successful sign-ins do not count as failures', async () => {
    await signUp(t, 'often@x.test');
    for (let i = 0; i < 5; i++) {
      const r = await from(`198.51.100.${90 + i}`, '/auth/sign-in/email', { email: 'often@x.test', password: PASSWORD });
      assert.equal(r.statusCode, 200, `sign-in #${i}`);
    }
  });
});

describe('per-address invitation limit', () => {
  test('invitations and resends from one address are limited; no invitation is created when refused', async () => {
    const owner = await signUp(t, 'inviter@x.test');
    const org = (await owner.post('/v1/organizations', { displayName: 'Inv Co', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id;
    const invite = (email: string) => t.app.inject({
      method: 'POST', url: `/v1/organizations/${org}/invitations`, remoteAddress: EDGE,
      headers: { origin: PUBLIC_WEB_URL, 'x-forwarded-for': '198.51.100.100', cookie: owner.cookie },
      payload: { email, role: 'viewer' },
    });
    const codes = [(await invite('i1@x.test')).statusCode, (await invite('i2@x.test')).statusCode, (await invite('i3@x.test')).statusCode];
    assert.deepEqual(codes, [201, 201, 429]);
    const rows = await db.owner.query(`select count(*)::int as n from invitation where email = 'i3@x.test'`);
    assert.equal(rows.rows[0].n, 0);
    // Aynı kullanıcı başka adresten davet edebilir (gönderen sınırı K50 ayrıca geçerli).
    const other = await t.app.inject({
      method: 'POST', url: `/v1/organizations/${org}/invitations`, remoteAddress: EDGE,
      headers: { origin: PUBLIC_WEB_URL, 'x-forwarded-for': '198.51.100.101', cookie: owner.cookie },
      payload: { email: 'i3@x.test', role: 'viewer' },
    });
    assert.equal(other.statusCode, 201);
  });
});

describe('limits survive a restart and defaults keep each pool out of reach of one address', () => {
  test('the counters live in the database', async () => {
    const ip = '198.51.100.110';
    for (let i = 0; i < 2; i++) assert.equal((await from(ip, '/auth/request-password-reset', { email: `r${i}@x.test` })).statusCode, 200);
    const second = await createTestApp(db, { trustProxy: [EDGE], authLimits: LIMITS });
    try {
      const r = await second.app.inject({
        method: 'POST', url: '/auth/request-password-reset', remoteAddress: EDGE,
        headers: { origin: PUBLIC_WEB_URL, 'x-forwarded-for': ip }, payload: { email: 'r9@x.test' },
      });
      assert.equal(r.statusCode, 429);
    } finally {
      await second.close();
    }
  });

  test('default per-address limits are at most a third of each mail pool', async () => {
    const { defaultAuthLimits } = await import('../src/rate-limit.ts');
    const { defaultMailLimits } = await import('../src/mail-service.ts');
    const l = defaultAuthLimits;
    const pool = defaultMailLimits.globalPerHour;
    const poolDay = defaultMailLimits.globalPerDay;
    // Doğrulama havuzunu kayıt ve yeniden gönderme birlikte besler.
    assert.ok((l.signUpPerIpHour + l.verificationPerIpHour) * 3 <= pool, 'verification pool (hour)');
    assert.ok((l.signUpPerIpDay + l.verificationPerIpDay) * 3 <= poolDay, 'verification pool (day)');
    assert.ok(l.resetPerIpHour * 3 <= pool && l.resetPerIpDay * 3 <= poolDay, 'reset pool');
    assert.ok(l.invitePerIpHour * 3 <= pool && l.invitePerIpDay * 3 <= poolDay, 'invitation pool');
    assert.ok(l.signInFailuresPerAccount >= 5 && l.signInFailuresPerAccount <= 20);
  });

  test('the application role cannot read or change the counters directly', async () => {
    const c = await db.app.connect();
    try {
      await assert.rejects(c.query(`select * from app.rate_limit_bucket`), /permission denied/);
      await assert.rejects(c.query(`delete from app.rate_limit_bucket`), /permission denied/);
    } finally {
      c.release();
    }
  });
});

// Kullanılmayan içe aktarmalar için (tip denetimi).
void nextIp; void Session;
