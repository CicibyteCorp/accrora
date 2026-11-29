// Açık yönlendirme (DECISIONS K52, 2026-11-29 güncellemesi): her kimlik uç noktasında, gövdede ve sorguda her
// yönlendirme alanı tek kuralla (packages/core/src/redirect.ts) denetlenir. Hiçbir yanıt başka kökene veya "//" ile
// başlayan bir yola Location vermez; hiçbir e-posta böyle bir bağlantı taşımaz. Geçersiz değer: 400 invalid_redirect.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, lastMailTo, linkPath, nextIp, PASSWORD, PUBLIC_WEB_URL, Session, signUp, type TestApp } from './helpers/app.ts';
import { safeRedirectPath } from '@accrora/core';
import { BAD_REDIRECTS } from '../../../packages/core/test/redirect-vectors.ts';

let db: TestDatabase;
let t: TestApp;
const ORIGIN = new URL(PUBLIC_WEB_URL).origin;
// Vektörlerdeki üretim kökü test köküne çevrilir.
const VECTORS = [...new Set(BAD_REDIRECTS.map((v) => v.replaceAll('https://accrora.cicibyte.com', PUBLIC_WEB_URL)))];

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, { authLimits: { signUpPerIpHour: 10_000, signUpPerIpDay: 10_000, verificationPerIpHour: 10_000, verificationPerIpDay: 10_000, verificationPerAccountHour: 10_000, resetPerIpHour: 10_000, resetPerIpDay: 10_000, resetPerAccountHour: 10_000, signInPerIpHour: 10_000 }, mailLimits: { globalPerHour: 100_000, recipientPerHour: 100_000, recipientPerDay: 100_000 } });
});

after(async () => {
  await t?.close();
  await db?.close();
});

/** Location güvenli mi: yoksa sorun yok; varsa aynı köken ve "//" ile başlamayan yol. */
function assertSafeLocation(location: unknown, label: string) {
  if (location === undefined) return;
  const raw = String(location);
  assert.ok(!raw.startsWith('//') && !raw.startsWith('\\') && !/^\/[\\/]/.test(raw), `${label}: Location ${raw}`);
  const u = new URL(raw, PUBLIC_WEB_URL);
  assert.equal(u.origin, ORIGIN, `${label}: Location ${raw}`);
  assert.ok(!u.pathname.startsWith('//'), `${label}: Location ${raw}`);
}

const q = (field: string, v: string) => `${field}=${encodeURIComponent(v)}`;
/**
 * Vektörün kendisi ham olarak (kodlamadan) sorguya: %2e, %252e gibi kodlamalar olduğu gibi gider. Sorgu bir kez
 * çözüldüğü için ham `/en/x%2fy` Better Auth'a `/en/x/y` olarak ulaşır; bu durumda istek ancak çözülmüş değer kurala
 * uyuyorsa geçebilir (ve Location yine aynı kökende kalmalı).
 */
const rawAllowed = (field: string, query: string) => safeRedirectPath(new URLSearchParams(query).get(field), PUBLIC_WEB_URL) !== null;
const qRaw = (field: string, v: string) => `${field}=${v.replace(/[#&\s\u0000-\u001f]/g, encodeURIComponent)}`;

describe('open redirect: every vector, every endpoint, query and body', () => {
  test('GET /verify-email and GET /reset-password/:token refuse every vector (encoded and raw)', async () => {
    const s = new Session(t, nextIp());
    for (const v of VECTORS) {
      for (const query of [q('callbackURL', v), qRaw('callbackURL', v)]) {
        // callbackURL=/ eski doğrulama bağlantılarının değeridir: dil ana sayfasına çevrilir (ayrı test).
        const paths = [`/auth/reset-password/invalidtoken123?${query}`, ...(v === '/' ? [] : [`/auth/verify-email?token=invalid&${query}`])];
        for (const path of paths) {
          const r = await s.get(path);
          assertSafeLocation(r.headers.location, `${path}`);
          if (r.statusCode !== 400) assert.ok(rawAllowed('callbackURL', query), `${path} → ${r.statusCode} ${r.headers.location ?? ''}`);
        }
      }
    }
  });

  test('sign-up, resend-verification, sign-in and reset request refuse every vector in body and query; no mail goes out', async () => {
    const verified = await signUp(t, 'redir-owner@x.test');
    void verified;
    const before = t.mailer.sent.length;
    const cases: [string, string, Record<string, unknown>][] = [
      ['/auth/sign-up/email', 'callbackURL', { email: 'redir-new@x.test', password: PASSWORD, name: 'R' }],
      ['/auth/send-verification-email', 'callbackURL', { email: 'redir-new@x.test' }],
      ['/auth/sign-in/email', 'callbackURL', { email: 'redir-owner@x.test', password: PASSWORD }],
      ['/auth/request-password-reset', 'redirectTo', { email: 'redir-owner@x.test' }],
      ['/auth/sign-up/email', 'newUserCallbackURL', { email: 'redir-new2@x.test', password: PASSWORD, name: 'R' }],
      ['/auth/sign-up/email', 'errorCallbackURL', { email: 'redir-new3@x.test', password: PASSWORD, name: 'R' }],
    ];
    for (const v of VECTORS) {
      for (const [path, field, base] of cases) {
        const s = new Session(t, nextIp());
        const body = await s.post(path, { ...base, [field]: v });
        assert.equal(body.statusCode, 400, `body ${path} ${field}=${JSON.stringify(v)} → ${body.statusCode}`);
        assertSafeLocation(body.headers.location, path);
        const query = await s.request({ method: 'POST', url: `${path}?${q(field, v)}`, payload: base });
        assert.equal(query.statusCode, 400, `query ${path} ${field}=${JSON.stringify(v)} → ${query.statusCode}`);
        const raw = await s.request({ method: 'POST', url: `${path}?${qRaw(field, v)}`, payload: base });
        assertSafeLocation(raw.headers.location, path);
        if (raw.statusCode !== 400) assert.ok(rawAllowed(field, qRaw(field, v)), `raw query ${path} ${field}=${JSON.stringify(v)} → ${raw.statusCode}`);
      }
    }
    await t.mailIdle();
    // Gönderilen her e-postadaki bağlantı aynı kökende ve /tr/ veya /en/ yönlendirmeli.
    for (const mail of t.mailer.sent.slice(before)) {
      for (const link of mail.text.match(/https?:\/\/\S+/g) ?? []) {
        const u = new URL(link);
        assert.equal(u.origin, ORIGIN, link);
        const cb = u.searchParams.get('callbackURL');
        if (cb !== null) assert.match(cb, /^\/(tr|en)\//, link);
      }
    }
  });

  test('every email link stays on the web origin with a /tr/ or /en/ redirect', async () => {
    await signUp(t, 'redir-mail@x.test');
    const s = new Session(t, nextIp());
    await s.post('/auth/send-verification-email', { email: 'redir-mail2@x.test' });
    await s.post('/auth/sign-up/email', { email: 'redir-mail3@x.test', password: PASSWORD, name: 'M' });
    await s.post('/auth/request-password-reset', { email: 'redir-mail@x.test', redirectTo: '/en/reset-password' });
    await t.mailIdle();
    for (const mail of t.mailer.sent) {
      for (const link of mail.text.match(/https?:\/\/\S+/g) ?? []) {
        const u = new URL(link);
        assert.equal(u.origin, ORIGIN, link);
        const cb = u.searchParams.get('callbackURL');
        if (cb !== null) assert.match(cb, /^\/(tr|en)\//, `${link}: callbackURL ${cb}`);
      }
    }
  });

  test('a sign-up without callbackURL gets a locale default in its verification link; the link still verifies', async () => {
    const s = new Session(t, nextIp());
    const r = await s.request({ method: 'POST', url: '/auth/sign-up/email', payload: { email: 'redir-default@x.test', password: PASSWORD, name: 'D' }, headers: { 'accept-language': 'en-US' } });
    assert.equal(r.statusCode, 200, r.body);
    const mail = await lastMailTo(t, 'redir-default@x.test');
    const link = new URL(mail.text.match(/https?:\/\/\S+verify-email\S+/)![0]);
    assert.equal(link.searchParams.get('callbackURL'), '/en/sign-in?verified=1');
    const v = await s.get(linkPath(mail, 'verify-email'));
    assert.equal(v.statusCode, 302);
    assert.equal(new URL(String(v.headers.location), PUBLIC_WEB_URL).pathname, '/en/sign-in');
  });

  test('an old verification link with callbackURL=/ goes to the locale home, not anywhere else', async () => {
    const s = new Session(t, nextIp());
    const r = await s.request({ method: 'GET', url: '/auth/verify-email?token=invalid&callbackURL=%2F', headers: { 'accept-language': 'tr-TR' } });
    assertSafeLocation(r.headers.location, 'callbackURL=/');
    assert.equal(r.statusCode, 302, r.body);
    assert.equal(new URL(String(r.headers.location), PUBLIC_WEB_URL).pathname, '/tr/');
  });

  test('valid redirects still work', async () => {
    const s = new Session(t, nextIp());
    const r = await s.post('/auth/sign-up/email', { email: 'redir-ok@x.test', password: PASSWORD, name: 'OK', callbackURL: '/en/sign-in?verified=1' });
    assert.equal(r.statusCode, 200);
    const reset = await s.post('/auth/request-password-reset', { email: 'redir-ok@x.test', redirectTo: `${PUBLIC_WEB_URL}/en/reset-password` });
    assert.equal(reset.statusCode, 200);
  });
});
