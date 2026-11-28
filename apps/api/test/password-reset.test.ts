// Parola sıfırlama (Better Auth requestPasswordReset / resetPassword): hesap var ya da yok aynı yanıt ve
// benzer süre; belirteç tek kullanımlık ve süreli; sıfırlama tüm oturumları kapatır; 2FA atlanamaz;
// kardeş alt alan adından gelen istek reddedilir (K45); yönlendirme yalnız PUBLIC_WEB_URL'e.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, lastMailTo, mailsTo, nextIp, PASSWORD, PUBLIC_WEB_URL, Session, signUp, type TestApp } from './helpers/app.ts';
import type { Mail } from '../src/mail.ts';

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

const NEW_PASSWORD = 'a brand new password 2026';

function requestReset(email: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return new Session(t, nextIp()).request({
    method: 'POST', url: '/auth/request-password-reset',
    payload: { email, redirectTo: '/en/reset-password', ...extra }, headers,
  });
}

/** Sıfırlama e-postasındaki bağlantı: web sayfası, belirteç parça (#) içinde, sunucuya hiç gitmez. */
function resetLink(mail: Mail): URL {
  const link = mail.text.match(/https?:\/\/\S+reset-password\S*/)?.[0];
  if (!link) throw new Error('no reset link');
  return new URL(link);
}
const tokenOf = (mail: Mail) => new URLSearchParams(resetLink(mail).hash.slice(1)).get('token')!;

async function resetTokenFor(email: string, locale: 'en' | 'tr' = 'en'): Promise<string> {
  const before = (await mailsTo(t, email)).length;
  const r = await requestReset(email, { redirectTo: `/${locale}/reset-password` });
  assert.equal(r.statusCode, 200, r.body);
  const mails = await mailsTo(t, email);
  assert.equal(mails.length, before + 1, 'one reset mail');
  return tokenOf(mails.at(-1)!);
}

function resetPassword(token: string, newPassword = NEW_PASSWORD, headers: Record<string, string> = {}) {
  return new Session(t, nextIp()).request({ method: 'POST', url: '/auth/reset-password', payload: { token, newPassword }, headers });
}

async function signIn(email: string, password: string) {
  const s = new Session(t, nextIp());
  return { s, r: await s.post('/auth/sign-in/email', { email, password }) };
}

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of input.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = h[h.length - 1]! & 0x0f;
  return ((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

describe('requesting a reset', () => {
  test('the response is the same whether or not the account exists; only a real account gets mail', async () => {
    await signUp(t, 'exists@reset.test');
    const unverified = new Session(t, nextIp());
    await unverified.post('/auth/sign-up/email', { email: 'unverified@reset.test', password: PASSWORD, name: 'U' });
    const a = await requestReset('exists@reset.test');
    const b = await requestReset('nobody@reset.test');
    const c = await requestReset('unverified@reset.test');
    assert.equal(a.statusCode, 200);
    assert.equal(b.statusCode, a.statusCode);
    assert.equal(c.statusCode, a.statusCode);
    assert.deepEqual(b.json(), a.json());
    assert.deepEqual(c.json(), a.json());
    assert.equal(b.headers['set-cookie'], a.headers['set-cookie']);
    assert.equal((await mailsTo(t, 'exists@reset.test')).filter((m) => /reset-password/.test(m.text)).length, 1);
    assert.equal((await mailsTo(t, 'nobody@reset.test')).length, 0);
  });

  test('the response time does not reveal whether the account exists', async () => {
    await signUp(t, 'timing@reset.test');
    const time = async (email: string) => {
      const started = performance.now();
      const r = await requestReset(email);
      assert.equal(r.statusCode, 200);
      return performance.now() - started;
    };
    const known: number[] = [];
    const unknown: number[] = [];
    for (let i = 0; i < 6; i++) {
      known.push(await time('timing@reset.test'));
      unknown.push(await time(`missing-${i}@reset.test`));
    }
    const median = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)]!;
    assert.ok(Math.min(...known, ...unknown) >= 290, `response floor: ${Math.min(...known, ...unknown)} ms`);
    assert.ok(Math.abs(median(known) - median(unknown)) < 60, `known ${median(known)} ms, unknown ${median(unknown)} ms`);
  });

  test('the mail links to the web reset page, the token only in the fragment, in the requested language', async () => {
    await signUp(t, 'link@reset.test');
    await requestReset('link@reset.test', { redirectTo: '/tr/reset-password' });
    const mail = await lastMailTo(t, 'link@reset.test');
    const url = resetLink(mail);
    assert.equal(url.origin, PUBLIC_WEB_URL);
    assert.equal(url.pathname, '/tr/reset-password');
    assert.equal(url.search, '', 'no token in the query string');
    assert.match(url.hash, /^#token=[A-Za-z0-9_-]{20,}$/);
    assert.match(mail.subject, /Accrora/);
    assert.match(mail.text, /30 dakika/);
    assert.ok(mail.html?.includes(`href="${url.href}"`));

    // İstemcinin gönderdiği iç dil başlığı yok sayılır: dil yalnız doğrulanmış yönlendirme yolundan.
    // Yönlendirme yokken dil tarayıcı dilinden gelir; sahte başlık bunu değiştiremez.
    const r = await new Session(t, nextIp()).request({
      method: 'POST', url: '/auth/request-password-reset', payload: { email: 'link@reset.test' },
      headers: { 'x-accrora-mail-locale': 'tr', 'accept-language': 'en-US,en;q=0.9' },
    });
    assert.equal(r.statusCode, 200);
    const second = await lastMailTo(t, 'link@reset.test');
    assert.equal(resetLink(second).pathname, '/en/reset-password');
    assert.match(second.text, /30 minutes/);
  });

  test('a sibling subdomain or missing Origin is refused and nothing is sent', async () => {
    await signUp(t, 'sibling@reset.test');
    const before = (await mailsTo(t, 'sibling@reset.test')).length;
    for (const origin of ['http://evil.accrora.test', 'http://accrora.test', 'https://web.accrora.test', `${PUBLIC_WEB_URL}.evil.test`, 'null']) {
      const r = await requestReset('sibling@reset.test', {}, { origin });
      assert.equal(r.statusCode, 403, `${origin}: ${r.statusCode} ${r.body}`);
    }
    const bare = await t.app.inject({ method: 'POST', url: '/auth/request-password-reset', payload: { email: 'sibling@reset.test' }, remoteAddress: nextIp() });
    assert.equal(bare.statusCode, 403);
    assert.equal((await mailsTo(t, 'sibling@reset.test')).length, before);
  });

  test('the redirect target must be on PUBLIC_WEB_URL', async () => {
    await signUp(t, 'redirect@reset.test');
    const before = (await mailsTo(t, 'redirect@reset.test')).length;
    for (const redirectTo of [
      'https://evil.test/en/reset-password', '//evil.test/en/reset-password', '/\\evil.test', '\\\\evil.test',
      `${PUBLIC_WEB_URL}.evil.test/en/reset-password`, 'http://evil.accrora.test/en/reset-password',
      'javascript:alert(1)', 'data:text/html,hi', '/en/reset-password\r\nX-Injected: 1', `/en/${'a'.repeat(3000)}`, 42,
    ]) {
      const r = await requestReset('redirect@reset.test', { redirectTo });
      assert.equal(r.statusCode, 400, `${JSON.stringify(redirectTo).slice(0, 60)}: ${r.statusCode} ${r.body}`);
    }
    assert.equal((await mailsTo(t, 'redirect@reset.test')).length, before);
    assert.equal((await requestReset('redirect@reset.test', { redirectTo: `${PUBLIC_WEB_URL}/en/reset-password` })).statusCode, 200);
  });

  test('other callback URLs (sign-up, verification, reset callback) are held to the same rule', async () => {
    const s = new Session(t, nextIp());
    const r = await s.post('/auth/sign-up/email', { email: 'cb@reset.test', password: PASSWORD, name: 'C', callbackURL: 'https://evil.test/' });
    assert.equal(r.statusCode, 400);
    const v = await s.get(`/auth/verify-email?token=x&callbackURL=${encodeURIComponent('https://evil.test/')}`);
    assert.equal(v.statusCode, 400);
    const cb = await s.get(`/auth/reset-password/sometoken?callbackURL=${encodeURIComponent('//evil.test/')}`);
    assert.equal(cb.statusCode, 400);
    assert.ok(!String(cb.headers.location ?? '').includes('evil'));
  });
});

describe('using the reset token', () => {
  test('the token works once; the old password stops working', async () => {
    await signUp(t, 'once@reset.test');
    const token = await resetTokenFor('once@reset.test');
    const first = await resetPassword(token);
    assert.equal(first.statusCode, 200, first.body);
    const again = await resetPassword(token, 'yet another password 2026');
    assert.equal(again.statusCode, 400);
    assert.equal((await signIn('once@reset.test', PASSWORD)).r.statusCode, 401);
    assert.equal((await signIn('once@reset.test', NEW_PASSWORD)).r.statusCode, 200);
    const audit = await db.owner.query(`select count(*)::int as n from audit_log where action = 'auth.password_reset'`);
    assert.ok(audit.rows[0].n >= 1);
  });

  test('a successful reset invalidates every other pending reset link of the user', async () => {
    await signUp(t, 'pending@reset.test');
    const first = await resetTokenFor('pending@reset.test');
    const second = await resetTokenFor('pending@reset.test');
    assert.equal((await resetPassword(second)).statusCode, 200);
    const replay = await resetPassword(first, 'attacker chosen password 1');
    assert.equal(replay.statusCode, 400, replay.body);
    assert.equal((await signIn('pending@reset.test', NEW_PASSWORD)).r.statusCode, 200);
  });

  test('changing the password while signed in invalidates pending reset links', async () => {
    const s = await signUp(t, 'change@reset.test');
    const token = await resetTokenFor('change@reset.test');
    const change = await s.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    assert.equal(change.statusCode, 200, change.body);
    assert.equal((await resetPassword(token, 'attacker chosen password 2')).statusCode, 400);
    assert.equal((await signIn('change@reset.test', NEW_PASSWORD)).r.statusCode, 200);
  });

  test('two different reset tokens used in parallel: at most one succeeds, no 5xx', async () => {
    await signUp(t, 'parallel@reset.test');
    const a = await resetTokenFor('parallel@reset.test');
    const b = await resetTokenFor('parallel@reset.test');
    const [ra, rb] = await Promise.all([resetPassword(a, 'parallel password AAAA1'), resetPassword(b, 'parallel password BBBB2')]);
    assert.ok(ra.statusCode < 500 && rb.statusCode < 500);
    const codes = [ra.statusCode, rb.statusCode].sort();
    assert.equal(codes.filter((c) => c === 200).length, 1, `${ra.body} / ${rb.body}`);
    assert.ok([400, 409].includes(codes[1]!), `${ra.body} / ${rb.body}`);
  });

  test('the password lock cannot be bypassed through the query string: at most one parallel reset wins', async () => {
    // Bu test aynı kullanıcı için üç sıfırlama e-postası ister: alıcı sınırı gevşek ayrı bir uygulama.
    const relaxed = await createTestApp(db, { mailLimits: { recipientPerHour: 20, recipientPerDay: 50 } });
    try {
      for (let round = 0; round < 3; round++) {
        const email = `query-lock-${round}@reset.test`;
        await signUp(relaxed, email);
        const tokens: string[] = [];
        for (let i = 0; i < 3; i++) {
          const r = await new Session(relaxed, nextIp()).post('/auth/request-password-reset', { email, redirectTo: '/en/reset-password' });
          assert.equal(r.statusCode, 200);
          const mail = (await mailsTo(relaxed, email)).filter((m) => m.text.includes('reset-password#token=')).at(-1)!;
          tokens.push(tokenOf(mail));
        }
        const post = (url: string, payload: Record<string, unknown>) =>
          new Session(relaxed, nextIp()).request({ method: 'POST', url, payload });
        const results = await Promise.all([
          post(`/auth/reset-password?token=${encodeURIComponent(tokens[0]!)}`, { token: '', newPassword: 'query lock password AA1' }),
          post(`/auth/reset-password?token=${encodeURIComponent(tokens[1]!)}`, { newPassword: 'query lock password BB2' }),
          post('/auth/reset-password', { token: tokens[2], newPassword: 'query lock password CC3' }),
        ]);
        const codes = results.map((r) => r.statusCode);
        assert.ok(codes.every((c) => c < 500), codes.join(','));
        assert.ok(codes.filter((c) => c === 200).length <= 1, `round ${round}: ${codes.join(',')} ${results.map((r) => r.body).join(' | ')}`);
      }
      // Çözüm kuralı Better Auth'la aynı: boş gövde belirteci sorgudakini gizlemez, istek tek başına geçerlidir.
      await signUp(relaxed, 'query-only@reset.test');
      await new Session(relaxed, nextIp()).post('/auth/request-password-reset', { email: 'query-only@reset.test', redirectTo: '/en/reset-password' });
      const single = tokenOf((await mailsTo(relaxed, 'query-only@reset.test')).filter((m) => m.text.includes('reset-password#token=')).at(-1)!);
      const alone = await new Session(relaxed, nextIp()).request({
        method: 'POST', url: `/auth/reset-password?token=${encodeURIComponent(single)}`, payload: { token: '', newPassword: NEW_PASSWORD },
      });
      assert.equal(alone.statusCode, 200, alone.body);

      // Belirteç çözülemezse istek Better Auth'a hiç gitmez (kilitsiz geçiş yok).
      for (const [url, payload] of [
        ['/auth/reset-password', { newPassword: NEW_PASSWORD }],
        ['/auth/reset-password', { token: '', newPassword: NEW_PASSWORD }],
        ['/auth/reset-password?token=', { newPassword: NEW_PASSWORD }],
        ['/auth/reset-password?token=unknown-token-value', { newPassword: NEW_PASSWORD }],
        ['/auth/reset-password?token=a&token=b', { newPassword: NEW_PASSWORD }],
      ] as const) {
        const r = await new Session(relaxed, nextIp()).request({ method: 'POST', url, payload });
        assert.equal(r.statusCode, 400, `${url} ${JSON.stringify(payload)}: ${r.statusCode} ${r.body}`);
        // Bizim yanıt biçimimiz: istek kilit aşamasında reddedildi, Better Auth'a ulaşmadı.
        assert.equal(r.json().error?.code, 'INVALID_TOKEN', r.body);
      }
    } finally {
      await relaxed.close();
    }
  });

  test('the same token used twice at the same time: exactly one wins, no 5xx', async () => {
    await signUp(t, 'race@reset.test');
    const token = await resetTokenFor('race@reset.test');
    const [a, b] = await Promise.all([resetPassword(token, 'race winner password A1'), resetPassword(token, 'race winner password B2')]);
    // Kaybeden ya kilide takılır (409) ya da tüketilmiş belirteci görür (400).
    const codes = [a.statusCode, b.statusCode].sort();
    assert.equal(codes[0], 200, `${a.statusCode} ${a.body} / ${b.statusCode} ${b.body}`);
    assert.ok([400, 409].includes(codes[1]!), `${a.statusCode} ${a.body} / ${b.statusCode} ${b.body}`);
    const winner = a.statusCode === 200 ? 'race winner password A1' : 'race winner password B2';
    const loser = a.statusCode === 200 ? 'race winner password B2' : 'race winner password A1';
    assert.equal((await signIn('race@reset.test', winner)).r.statusCode, 200);
    assert.equal((await signIn('race@reset.test', loser)).r.statusCode, 401);
  });

  test('an expired token is refused (400, not 5xx); tokens live at most 30 minutes', async () => {
    await signUp(t, 'expired@reset.test');
    const token = await resetTokenFor('expired@reset.test');
    const life = await db.owner.query(
      `select extract(epoch from (expires_at - created_at))::int as s from auth_verification where identifier = $1`, [`reset-password:${token}`]);
    assert.equal(life.rows.length, 1);
    assert.ok(life.rows[0].s <= 30 * 60 && life.rows[0].s >= 29 * 60, `lifetime ${life.rows[0].s}`);
    await db.owner.query(`update auth_verification set expires_at = now() - interval '1 second' where identifier = $1`, [`reset-password:${token}`]);
    const r = await resetPassword(token);
    assert.equal(r.statusCode, 400);
    assert.equal((await signIn('expired@reset.test', PASSWORD)).r.statusCode, 200, 'password unchanged');
  });

  test('a reset during an active session signs out every session', async () => {
    const laptop = await signUp(t, 'sessions@reset.test');
    const { s: phone } = await signIn('sessions@reset.test', PASSWORD);
    assert.equal((await laptop.get('/v1/me')).statusCode, 200);
    assert.equal((await phone.get('/v1/me')).statusCode, 200);
    const token = await resetTokenFor('sessions@reset.test');
    assert.equal((await laptop.request({ method: 'POST', url: '/auth/reset-password', payload: { token, newPassword: NEW_PASSWORD } })).statusCode, 200);
    assert.equal((await laptop.get('/v1/me')).statusCode, 401);
    assert.equal((await phone.get('/v1/me')).statusCode, 401);
    const left = await db.owner.query(
      `select count(*)::int as n from auth_session s join auth_user u on u.id = s.user_id where u.email = 'sessions@reset.test'`);
    assert.equal(left.rows[0].n, 0);
  });

  test('two-factor authentication cannot be bypassed by a reset', async () => {
    const s = await signUp(t, 'mfa@reset.test');
    const enable = await s.post('/auth/two-factor/enable', { password: PASSWORD });
    assert.equal(enable.statusCode, 200, enable.body);
    const secret = new URL(enable.json().totpURI).searchParams.get('secret')!;
    assert.equal((await s.post('/auth/two-factor/verify-totp', { code: totp(secret) })).statusCode, 200);

    const token = await resetTokenFor('mfa@reset.test');
    const reset = await resetPassword(token);
    assert.equal(reset.statusCode, 200);
    assert.equal(reset.headers['set-cookie'], undefined, 'a reset does not sign in');
    const { s: device, r } = await signIn('mfa@reset.test', NEW_PASSWORD);
    assert.equal(r.statusCode, 200);
    assert.equal(r.json().twoFactorRedirect, true, 'TOTP still required');
    assert.equal((await device.get('/v1/me')).statusCode, 401);
    const stored = await db.owner.query(`select two_factor_enabled from auth_user where email = 'mfa@reset.test'`);
    assert.equal(stored.rows[0].two_factor_enabled, true);
  });

  test('a reset from a sibling subdomain is refused and the token stays usable', async () => {
    await signUp(t, 'sibling2@reset.test');
    const token = await resetTokenFor('sibling2@reset.test');
    assert.equal((await resetPassword(token, NEW_PASSWORD, { origin: 'http://evil.accrora.test' })).statusCode, 403);
    assert.equal((await resetPassword(token)).statusCode, 200);
  });
});

describe('hostile input never produces a 5xx', () => {
  test('CR/LF, unicode lookalikes, oversized addresses and garbage', async () => {
    await signUp(t, 'victim@reset.test');
    const emails: unknown[] = [
      'victim@reset.test\r\nBcc: attacker@evil.test', 'victim@reset.test\nBcc: attacker@evil.test',
      'victim@reset.test%0d%0aBcc:attacker@evil.test', 'vіctim@reset.test' /* Kiril і */, 'victim@rеset.test' /* Kiril е */,
      'victim@reset.test\u0000', 'victim@reset.test, attacker@evil.test', '"victim@reset.test" <attacker@evil.test>',
      `${'a'.repeat(5000)}@reset.test`, `victim@${'b'.repeat(300)}.test`, 'a'.repeat(100_000), '', 42, null, ['victim@reset.test'], { $ne: null },
    ];
    for (const email of emails) {
      for (const url of ['/auth/request-password-reset', '/auth/sign-up/email', '/auth/send-verification-email', '/auth/sign-in/email']) {
        const r = await new Session(t, nextIp()).post(url, { email, password: PASSWORD, name: 'X', redirectTo: '/en/reset-password' });
        assert.ok(r.statusCode < 500, `${url} ${JSON.stringify(email).slice(0, 40)}: ${r.statusCode} ${r.body}`);
      }
    }
    for (const payload of [
      { token: 'x'.repeat(10_000), newPassword: NEW_PASSWORD }, { token: '../../etc/passwd', newPassword: NEW_PASSWORD },
      { token: 'a\r\nb', newPassword: NEW_PASSWORD }, { token: 'abc', newPassword: 'x'.repeat(10_000) }, { token: 'abc', newPassword: 'short' },
      { token: 42, newPassword: NEW_PASSWORD }, {}, [],
    ]) {
      const r = await new Session(t, nextIp()).post('/auth/reset-password', payload);
      assert.ok(r.statusCode >= 400 && r.statusCode < 500, `${JSON.stringify(payload).slice(0, 60)}: ${r.statusCode} ${r.body}`);
    }
    // Hiçbir saldırgan adres e-posta almadı; kurban yalnız doğrulama e-postasını aldı.
    assert.deepEqual(t.mailer.sent.filter((m) => /evil\.test|attacker/.test(m.to)), []);
    assert.equal((await mailsTo(t, 'victim@reset.test')).filter((m) => /reset-password/.test(m.text)).length, 0);
    const odd = await db.owner.query(`select count(*)::int as n from auth_user where length(email) > 254 or email ~ '[\\r\\n,<>]'`);
    assert.equal(odd.rows[0].n, 0, 'no oversized or multi-recipient account was created');
  });

  test('a reset request is rate limited per address of the client', async () => {
    const s = new Session(t, nextIp());
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) {
      codes.push((await s.post('/auth/request-password-reset', { email: `rl-${i}@reset.test`, redirectTo: '/en/reset-password' })).statusCode);
    }
    assert.deepEqual(codes.slice(0, 3), [200, 200, 200]);
    assert.equal(codes[3], 429);
  });
});
