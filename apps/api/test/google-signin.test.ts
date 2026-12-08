// Google ile kayıt / giriş (DECISIONS K86–K93). Gerçek Google'a hiçbir istek gitmez: sahte OIDC sağlayıcısı
// (helpers/fake-oidc.ts) 127.0.0.1'de çalışır, id_token'ları bir test anahtarıyla imzalar.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import {
  createTestApp, lastMailTo, mailsTo, nextIp, PASSWORD, PUBLIC_WEB_URL, Session, signUp, tokenFrom, type TestApp,
} from './helpers/app.ts';
import { FAKE_CLIENT_ID, FAKE_CLIENT_SECRET, fakeEndpoints, startFakeOidc, type FakeIdentity, type FakeOidc } from './helpers/fake-oidc.ts';
import { freshTotp } from './helpers/totp.ts';

const EDGE = '10.231.10.2';
let db: TestDatabase;
let fake: FakeOidc;
let t: TestApp;
let subCounter = 1000;
const nextSub = () => `1${String(subCounter++).padStart(20, '0')}`;

before(async () => {
  db = await createTestDatabase();
  fake = await startFakeOidc();
  t = await createTestApp(db, {
    captureLogs: true,
    trustProxy: [EDGE],
    google: googleConfig(),
  });
});

after(async () => {
  await t?.close();
  await fake?.close();
  await db?.close();
});

const googleConfig = () => ({ clientId: FAKE_CLIENT_ID, clientSecret: FAKE_CLIENT_SECRET, endpoints: fakeEndpoints(fake) });

const START = { provider: 'google', callbackURL: '/en/organizations', newUserCallbackURL: '/en/organizations?welcome=1', errorCallbackURL: '/en/sign-in?google=error', disableRedirect: true };

/** Girişi başlatır: Better Auth'un verdiği yetkilendirme adresi. */
async function start(s: Session, body: Record<string, unknown> = {}) {
  const r = await s.post('/auth/sign-in/social', { ...START, ...body });
  return r;
}

/** Tarayıcı yerine: yetkilendirme adresine gider, sahte sağlayıcının geri yönlendirdiği API yolunu döndürür. */
async function authorize(url: string): Promise<string> {
  const r = await fetch(url, { redirect: 'manual' });
  assert.equal(r.status, 302, `authorize ${r.status}`);
  const back = new URL(r.headers.get('location')!);
  assert.equal(back.origin + back.pathname, `${PUBLIC_WEB_URL}/api/auth/callback/google`);
  return back.pathname.replace(/^\/api/, '') + back.search;
}

/** Tam akış: başlat → sağlayıcı → geri dönüş. */
async function google(s: Session, identity: FakeIdentity, body: Record<string, unknown> = {}) {
  fake.next(identity);
  const r = await start(s, body);
  assert.equal(r.statusCode, 200, r.body);
  const callbackPath = await authorize(r.json().url);
  const cb = await s.get(callbackPath);
  // Better Auth site içi yolu göreli yazar; tarayıcı onu geri dönüşün kökenine (web kökeni) göre çözer.
  const raw = cb.headers.location;
  return { cb, callbackPath, location: raw === undefined ? '' : new URL(String(raw), PUBLIC_WEB_URL).href };
}

const hasSession = (s: Session) => /session_token=/.test(s.cookie);
const errorOf = (location: string) => new URL(location, PUBLIC_WEB_URL).searchParams.get('error');

async function userByEmail(email: string) {
  return (await db.owner.query(`select * from auth_user where email = $1`, [email])).rows[0];
}
async function googleAccounts(userId: string) {
  return (await db.owner.query(`select * from auth_account where user_id = $1 and provider_id = 'google'`, [userId])).rows;
}
async function sessionCount(userId: string) {
  return (await db.owner.query(`select count(*)::int as n from auth_session where user_id = $1`, [userId])).rows[0].n as number;
}
async function auditCount(action: string, userId: string) {
  return (await db.owner.query(`select count(*)::int as n from audit_log where action = $1 and (actor_user_id = $2 or target_id = $2)`, [action, userId])).rows[0].n as number;
}

describe('enablement', () => {
  test('both variables enable it; one alone stops startup with a clear error; none disables it', async () => {
    const { googleFromEnv } = await import('../src/google.ts');
    assert.equal(googleFromEnv({}), null);
    const on = googleFromEnv({ GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'shh-secret-value' });
    assert.equal(on?.clientId, 'abc.apps.googleusercontent.com');
    assert.equal(on?.endpoints, undefined, 'real Google endpoints unless a test issuer is set');
    for (const env of [{ GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com' }, { GOOGLE_CLIENT_SECRET: 'shh-secret-value' }]) {
      assert.throws(() => googleFromEnv(env), (e: Error) => /GOOGLE_CLIENT_(ID|SECRET)/.test(e.message) && !e.message.includes('shh-secret-value') && !e.message.includes('abc.apps'));
    }
    // Değer biçimi: boşluk veya satır sonu içeren kimlik reddedilir; üretimde kimlik Google biçiminde olmalı.
    assert.throws(() => googleFromEnv({ GOOGLE_CLIENT_ID: 'a b', GOOGLE_CLIENT_SECRET: 'x' }));
    assert.throws(() => googleFromEnv({ NODE_ENV: 'production', GOOGLE_CLIENT_ID: 'not-google', GOOGLE_CLIENT_SECRET: 'x' }));
  });

  test('the fake issuer is accepted only outside production and only on loopback', async () => {
    const { googleFromEnv } = await import('../src/google.ts');
    const base = { GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'x', ACCRORA_GOOGLE_TEST_ISSUER: 'http://127.0.0.1:3399' };
    assert.equal(googleFromEnv({ ...base, NODE_ENV: 'test' })?.endpoints?.tokenEndpoint, 'http://127.0.0.1:3399/token');
    assert.throws(() => googleFromEnv({ ...base, NODE_ENV: 'production' }));
    assert.throws(() => googleFromEnv(base), 'NODE_ENV must be set explicitly');
    assert.throws(() => googleFromEnv({ ...base, NODE_ENV: 'test', ACCRORA_GOOGLE_TEST_ISSUER: 'https://evil.example' }));
    assert.throws(() => googleFromEnv({ NODE_ENV: 'test', ACCRORA_GOOGLE_TEST_ISSUER: 'http://127.0.0.1:3399' }), 'test issuer without credentials');
  });

  test('without configuration the endpoints are off and the providers list says so', async () => {
    const off = await createTestApp(db);
    try {
      const s = new Session(off, nextIp());
      assert.deepEqual((await s.get('/v1/auth/providers')).json(), { google: false, googleNative: false });
      assert.equal((await s.post('/auth/sign-in/social', START)).statusCode, 404);
      assert.equal((await s.get('/auth/callback/google?code=x&state=y')).statusCode, 404);
    } finally {
      await off.close();
    }
    const s = new Session(t, nextIp());
    const r = await s.get('/v1/auth/providers');
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.json(), { google: true, googleNative: false });
  });

  // K98: web sunucusunun bütün sunucu tarafı istekleri tek adresten gelir; genel sınır (300/dk) dolunca sağlayıcı
  // listesi 429 verirse Google düğmesi kaybolur. Liste genel sınırdan ayrı ve daha yüksek bir IP başına sınırda.
  test('providers still answers 200 with the right value after the global limit is exhausted from one IP', { timeout: 60_000 }, async () => {
    const s = new Session(t, nextIp());
    let last = 0;
    for (let i = 0; i < 301; i++) last = (await s.get('/v1/health')).statusCode;
    assert.equal(last, 429, 'the global limit is exhausted for this address');
    for (let i = 0; i < 20; i++) {
      const r = await s.get('/v1/auth/providers');
      assert.equal(r.statusCode, 200, `providers request ${i + 1}`);
      assert.deepEqual(r.json(), { google: true, googleNative: false });
    }
    // Liste isteği genel kovayı da tüketmez: başka bir uç hâlâ 429, liste hâlâ 200.
    assert.equal((await s.get('/v1/health')).statusCode, 429);
  });

  test('providers has its own per-IP cap (600/min) that does not touch the global bucket', { timeout: 60_000 }, async () => {
    const s = new Session(t, nextIp());
    const codes: number[] = [];
    for (let i = 0; i < 601; i++) codes.push((await s.get('/v1/auth/providers')).statusCode);
    assert.equal(codes.slice(0, 600).every((c) => c === 200), true, 'the first 600 answer');
    assert.equal(codes[600], 429, 'the 601st from one address is throttled');
    assert.equal((await s.get('/v1/health')).statusCode, 200, 'the global bucket of this address is untouched');
  });
});

describe('authorization request', () => {
  test('only openid email profile, PKCE S256, state and nonce; no offline access', async () => {
    const s = new Session(t, nextIp());
    const r = await start(s);
    assert.equal(r.statusCode, 200, r.body);
    const url = new URL(r.json().url);
    assert.equal(url.origin + url.pathname, `${fake.issuer}/authorize`);
    const p = url.searchParams;
    assert.deepEqual(p.get('scope')!.split(' ').sort(), ['email', 'openid', 'profile']);
    assert.equal(p.get('code_challenge_method'), 'S256');
    assert.ok((p.get('code_challenge') ?? '').length >= 43);
    assert.ok((p.get('state') ?? '').length >= 32);
    assert.ok((p.get('nonce') ?? '').length >= 16);
    assert.equal(p.get('redirect_uri'), `${PUBLIC_WEB_URL}/api/auth/callback/google`);
    assert.equal(p.get('response_type'), 'code');
    assert.equal(p.get('access_type'), null);
    assert.equal(p.get('include_granted_scopes'), null);
    assert.ok(/state=/.test(s.cookie), 'state is bound to this browser by a cookie');
  });

  test('client-supplied scopes, parameters, id tokens and extra fields are refused', async () => {
    for (const extra of [
      { scopes: ['https://www.googleapis.com/auth/drive'] },
      { additionalParams: { access_type: 'offline', prompt: 'consent' } },
      { idToken: { token: 'eyJhbGciOiJub25lIn0.e30.' } },
      { loginHint: 'victim@x.test' },
      { requestSignUp: true },
      { additionalData: { x: 1 } },
      { provider: 'github' },
    ]) {
      const s = new Session(t, nextIp());
      const r = await start(s, extra);
      assert.equal(r.statusCode, 400, `${JSON.stringify(extra)} ${r.body}`);
      assert.equal(hasSession(s), false);
    }
    // Sorgu dizesinde de.
    const s = new Session(t, nextIp());
    const q = await s.request({ method: 'POST', url: '/auth/sign-in/social?scopes=drive', payload: START });
    assert.equal(q.statusCode, 400, q.body);
  });

  test('redirect targets only on PUBLIC_WEB_URL, in body and query; sibling origins refused', async () => {
    for (const field of ['callbackURL', 'newUserCallbackURL', 'errorCallbackURL']) {
      for (const bad of ['https://evil.example/x', '//evil.example/x', 'http://evil.web.accrora.test/x', '/\\evil.example', `${PUBLIC_WEB_URL}.evil.example/`]) {
        const s = new Session(t, nextIp());
        const r = await start(s, { [field]: bad });
        assert.equal(r.statusCode, 400, `${field}=${bad} ${r.body}`);
        const q = await s.request({ method: 'POST', url: `/auth/sign-in/social?${field}=${encodeURIComponent(bad)}`, payload: START });
        assert.equal(q.statusCode, 400, `query ${field}=${bad}`);
      }
    }
    for (const origin of ['http://evil.web.accrora.test', 'http://accrora.test', 'null', 'https://web.accrora.test']) {
      const s = new Session(t, nextIp());
      const r = await s.request({ method: 'POST', url: '/auth/sign-in/social', payload: START, headers: { origin } });
      assert.equal(r.statusCode, 403, origin);
    }
  });

  test('percent-encoded, doubled-slash and case variants of the social paths do not bypass the checks', async () => {
    const s = new Session(t, nextIp());
    for (const url of ['/auth/sign-in/%73ocial', '/auth//sign-in/social', '/auth/sign-in//social', '/auth/%63allback/google?code=a&state=b']) {
      const method = url.includes('callback') ? 'GET' : 'POST';
      for (const payload of [{ ...START, scopes: ['drive'] }, START]) {
        const r = await s.request({ method, url, ...(method === 'POST' ? { payload } : {}) });
        assert.equal(r.statusCode, 404, `${url} ${r.statusCode}`);
      }
    }
    for (const url of ['/auth/sign-in/social/', '/auth/Sign-In/Social']) {
      const r = await s.request({ method: 'POST', url, payload: { ...START, scopes: ['drive'] } });
      assert.ok(r.statusCode === 400 || r.statusCode === 404, `${url} ${r.statusCode}`);
    }
  });

  test('account-linking and token endpoints are closed; the callback takes GET only', async () => {
    const s = await signUp(t, 'closed@x.test');
    for (const path of ['/auth/link-social', '/auth/unlink-account', '/auth/get-access-token', '/auth/refresh-token', '/auth/account-info', '/auth/list-accounts']) {
      for (const method of ['GET', 'POST'] as const) {
        const r = await s.request({ method, url: path, ...(method === 'POST' ? { payload: { provider: 'google', providerId: 'google' } } : {}) });
        assert.equal(r.statusCode, 404, `${method} ${path} ${r.statusCode}`);
      }
    }
    const r = await s.request({ method: 'POST', url: '/auth/callback/google', payload: { code: 'x', state: 'y' } });
    assert.equal(r.statusCode, 404);
  });
});

describe('sign-up and sign-in', () => {
  test('a new verified Google user gets an account, a session and no stored Google tokens', async () => {
    const s = new Session(t, nextIp());
    const sub = nextSub();
    const { cb, location } = await google(s, { sub, email: 'New.Person@Gmail.test', email_verified: true, name: 'New Person', picture: 'https://lh3.example/p.png' });
    assert.equal(cb.statusCode, 302, cb.body);
    assert.equal(location, `${PUBLIC_WEB_URL}/en/organizations?welcome=1`);
    assert.ok(hasSession(s));
    const me = (await s.get('/v1/me')).json();
    assert.equal(me.user.email, 'new.person@gmail.test');
    const u = await userByEmail('new.person@gmail.test');
    assert.equal(u.email_verified, true);
    assert.equal(u.name, 'New Person');
    assert.equal(u.image, null, 'the Google picture URL is not stored');
    const [acc] = await googleAccounts(u.id);
    assert.equal(acc.account_id, sub);
    assert.equal(acc.access_token, null);
    assert.equal(acc.refresh_token, null);
    assert.equal(acc.id_token, null);
    assert.equal(acc.access_token_expires_at, null);
    assert.equal(acc.password, null);
    assert.equal(await auditCount('auth.google_signed_up', u.id), 1);
    assert.equal(await auditCount('auth.google_signed_in', u.id), 1);
    // PKCE: belirteç isteği code_verifier taşıdı (sahte sağlayıcı S256 ile denetler).
    assert.ok(fake.tokenRequests.at(-1)!.params.code_verifier);

    // İkinci giriş: yeni kullanıcı yok, belirteç yine saklanmaz, varsayılan geri dönüş adresi.
    const again = new Session(t, nextIp());
    const second = await google(again, { sub, email: 'new.person@gmail.test', email_verified: true, name: 'New Person' });
    assert.equal(second.location, `${PUBLIC_WEB_URL}/en/organizations`);
    assert.ok(hasSession(again));
    const accs = await googleAccounts(u.id);
    assert.equal(accs.length, 1);
    assert.equal(accs[0].access_token, null);
    assert.equal(accs[0].id_token, null);
    assert.equal(await auditCount('auth.google_signed_in', u.id), 2);
  });

  test('Google sign-up skips the verification password page: verified by Google, signed in, no verification mail (K88, K114)', async () => {
    const s = new Session(t, nextIp());
    const email = 'no-password-page@gmail.test';
    const { cb, location } = await google(s, { sub: nextSub(), email, email_verified: true, name: 'G' });
    assert.equal(cb.statusCode, 302, cb.body);
    assert.ok(!location.includes('verify-email'), location);
    assert.ok(hasSession(s));
    assert.equal((await s.get('/v1/me')).statusCode, 200);
    assert.equal((await userByEmail(email)).email_verified, true);
    assert.equal((await mailsTo(t, email)).length, 0, 'no verification mail for a Google account');
  });

  test('email_verified must be true', async () => {
    for (const email_verified of [false, 'false', undefined]) {
      const s = new Session(t, nextIp());
      const email = `unverified-${String(email_verified)}@gmail.test`;
      const identity: FakeIdentity = { sub: nextSub(), email, name: 'U' };
      if (email_verified !== undefined) identity.email_verified = email_verified;
      else identity.extra = { email_verified: undefined };
      const { location } = await google(s, identity);
      assert.equal(errorOf(location), 'email_not_verified', location);
      assert.ok(location.startsWith(`${PUBLIC_WEB_URL}/en/sign-in?google=error`), location);
      assert.equal(hasSession(s), false);
      assert.equal(await userByEmail(email), undefined);
    }
  });

  test('forged, foreign, expired or unbound id tokens are refused', async () => {
    for (const tamper of ['signature', 'audience', 'issuer', 'expired', 'nonce', 'alg-none'] as const) {
      const s = new Session(t, nextIp());
      const email = `tamper-${tamper}@gmail.test`;
      const { location } = await google(s, { sub: nextSub(), email, email_verified: true, name: 'T', tamper });
      assert.ok(errorOf(location), `${tamper}: ${location}`);
      assert.equal(hasSession(s), false, tamper);
      assert.equal(await userByEmail(email), undefined, tamper);
    }
  });

  test('a cancelled consent comes back as an error without an account', async () => {
    const s = new Session(t, nextIp());
    const { location } = await google(s, { sub: nextSub(), email: 'cancel@gmail.test', cancel: true });
    assert.equal(errorOf(location), 'access_denied');
    assert.equal(hasSession(s), false);
  });

  test('the name is cleaned; non-ASCII and lookalike addresses are refused', async () => {
    const s = new Session(t, nextIp());
    const long = 'x'.repeat(400);
    await google(s, { sub: nextSub(), email: 'named@gmail.test', email_verified: true, name: `Evil\r\nBcc: a@b.test https://evil.example ${long}` });
    const u = await userByEmail('named@gmail.test');
    assert.ok(u, 'user created');
    assert.doesNotMatch(u.name, /[\r\n]/);
    assert.doesNotMatch(u.name, /https?:\/\//);
    assert.doesNotMatch(u.name, /evil\.example/);
    assert.ok([...u.name].length <= 201, `length ${[...u.name].length}`);

    for (const email of ['аlice@gmail.test', 'alice@gmаil.test', 'ali​ce@gmail.test', 'Ålice@gmail.test', 'a@b@gmail.test', 'alice@xn--gmil-3na.test\r\nBcc: x@y.test']) {
      const v = new Session(t, nextIp());
      const { location } = await google(v, { sub: nextSub(), email, email_verified: true, name: 'L' });
      assert.equal(errorOf(location), 'invalid_email', `${email}: ${location}`);
      assert.equal(hasSession(v), false);
    }
    const n = await db.owner.query(`select count(*)::int as n from auth_user where email !~ '^[ -~]+$'`);
    assert.equal(n.rows[0].n, 0);
  });

  test('state and PKCE: another browser, a missing state, a doubled parameter and a replay all fail', async () => {
    // Başka bir tarayıcı (durum çerezi yok).
    const a = new Session(t, nextIp());
    fake.next({ sub: nextSub(), email: 'state-a@gmail.test', email_verified: true });
    const path = await authorize((await start(a)).json().url);
    const b = new Session(t, nextIp());
    const cross = await b.get(path);
    assert.ok(errorOf(String(cross.headers.location)), String(cross.headers.location));
    assert.equal(hasSession(b), false);
    assert.equal(await userByEmail('state-a@gmail.test'), undefined);

    // Durum olmadan.
    const noState = await a.get(path.replace(/[?&]state=[^&]*/, ''));
    assert.ok(errorOf(String(noState.headers.location)));
    assert.equal(hasSession(a), false);

    // Çift parametre.
    const doubled = await a.get(`${path}&state=other`);
    assert.equal(doubled.statusCode, 400, `doubled ${doubled.statusCode}`);
    for (const dup of ['code=again', 'error=access_denied&error=x']) {
      assert.equal((await a.get(`${path}&${dup}`)).statusCode, 400, dup);
    }
    assert.equal(hasSession(a), false);

    // Asıl istek hâlâ geçer (bozuk denemeler durumu tüketmediyse) ya da hiç oturum açılmaz; ardından tekrar başarısız.
    const ok = await a.get(path);
    const okSession = hasSession(a);
    const replay = new Session(t, nextIp());
    replay.cookie = a.cookie;
    const again = await replay.get(path);
    assert.ok(errorOf(String(again.headers.location)) || again.statusCode === 400, `replay ${again.statusCode} ${again.headers.location}`);
    const u = await userByEmail('state-a@gmail.test');
    if (okSession) assert.equal(await sessionCount(u.id), 1, String(ok.headers.location));
  });

  test('a double callback with the same code on two real connections yields at most one session', async () => {
    if (!t.app.server.listening) await t.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (t.app.server.address() as AddressInfo).port;
    try {
      for (let round = 0; round < 3; round++) {
        const s = new Session(t, nextIp());
        const email = `double-${round}@gmail.test`;
        fake.next({ sub: nextSub(), email, email_verified: true });
        const path = await authorize((await start(s)).json().url);
        const call = () => fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', headers: { cookie: s.cookie } });
        const results = await Promise.all([call(), call(), call()]);
        const withSession = results.filter((r) => r.headers.getSetCookie().some((c) => /session_token=[^;]+/.test(c) && !/max-age=0/i.test(c)));
        assert.ok(withSession.length <= 1, `round ${round}: ${withSession.length} sessions issued`);
        const u = await userByEmail(email);
        if (u) assert.ok((await sessionCount(u.id)) <= 1);
        const users = await db.owner.query(`select count(*)::int as n from auth_user where email = $1`, [email]);
        assert.ok(users.rows[0].n <= 1);
      }
    } finally {
      // Test uygulaması kapanışta dinlemeyi de bırakır.
    }
  });
});

describe('callback parameters, redirect targets and lock pressure', () => {
  test('unknown and provider-specific callback parameters are dropped, not refused; sign-in works', async () => {
    const s = new Session(t, nextIp());
    fake.next({ sub: nextSub(), email: 'params@gmail.test', email_verified: true });
    const path = await authorize((await start(s)).json().url);
    const extra = ['session_state=abc.def', 'iss=' + encodeURIComponent(fake.issuer), 'hd=gmail.test', 'prompt=consent', 'authuser=1',
      'user=%7B%22email%22%3A%22evil%40x.test%22%7D', 'device_id=x', 'brand_new_param=1'].join('&');
    const cb = await s.get(`${path}&${extra}`);
    assert.equal(cb.statusCode, 302, cb.body);
    assert.ok(hasSession(s), String(cb.headers.location));
    assert.equal((await s.get('/v1/me')).json().user.email, 'params@gmail.test');
  });

  test('a dot-segment or foreign error target is refused before Google is contacted', async () => {
    const { BAD_REDIRECTS } = await import('../../../packages/core/test/redirect-vectors.ts');
    const vectors = [...new Set(['/en/..//evil.example', '/en/%2e%2e//evil.example', ...BAD_REDIRECTS.map((v) => v.replaceAll('https://accrora.cicibyte.com', PUBLIC_WEB_URL))])];
    for (const field of ['callbackURL', 'newUserCallbackURL', 'errorCallbackURL']) {
      for (const v of vectors) {
        const s = new Session(t, nextIp());
        const r = await start(s, { [field]: v });
        assert.equal(r.statusCode, 400, `${field}=${JSON.stringify(v)} → ${r.statusCode}`);
      }
    }
    // Geri dönüş hatası (iptal) güvenli hedefe gider; Location hiçbir zaman // ile başlamaz.
    const s = new Session(t, nextIp());
    const { cb } = await google(s, { sub: nextSub(), email: 'err-target@gmail.test', cancel: true });
    const loc = String(cb.headers.location);
    assert.ok(!loc.startsWith('//') && new URL(loc, PUBLIC_WEB_URL).origin === new URL(PUBLIC_WEB_URL).origin, loc);
  });

  test('20 concurrent callbacks all finish and another user can change the password meanwhile; no lock is left behind', { timeout: 90_000 }, async () => {
    // Ayrı uygulama: gerçek bağlantılar 127.0.0.1'den gelir; her geri dönüş kendi istemci adresiyle (vekil başlığı),
    // böylece hız sınırları değil kilit/havuz davranışı ölçülür.
    const pt = await createTestApp(db, { trustProxy: ['127.0.0.1'], google: googleConfig() });
    try {
      await pt.app.listen({ port: 0, host: '127.0.0.1' });
      const port = (pt.app.server.address() as AddressInfo).port;
      const other = await signUp(pt, 'pressure-other@x.test');
      const flows = [];
      for (let i = 0; i < 20; i++) {
        const s = new Session(pt, nextIp());
        fake.next({ sub: nextSub(), email: `pressure-${i}@gmail.test`, email_verified: true });
        const r = await s.post('/auth/sign-in/social', START);
        flows.push({ s, path: await authorize(r.json().url) });
      }
      const deadline = <T>(p: Promise<T>, ms: number, label: string) => Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} did not finish in ${ms} ms`)), ms))]);
      const calls = flows.map(({ s, path }) => fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', headers: { cookie: s.cookie, 'x-forwarded-for': s.ip } }));
      const change = other.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'pressure password changed 2026' });
      const results = await deadline(Promise.all(calls), 30_000, 'callbacks');
      const ok = results.filter((r) => r.headers.getSetCookie().some((c) => /session_token=[^;]+/.test(c) && !/max-age=0/i.test(c)));
      assert.equal(ok.length, 20, `${ok.length}/20 callbacks opened a session: ${results.map((r) => r.headers.get('location')).filter((l) => l && /error/.test(l)).slice(0, 3).join(' | ')}`);
      const changed = await deadline(change, 30_000, 'change-password');
      assert.equal(changed.statusCode, 200, changed.body);
      const locks = await db.owner.query(`select count(*)::int as n from pg_locks where locktype = 'advisory' and database = (select oid from pg_database where datname = current_database())`);
      assert.equal(locks.rows[0].n, 0, 'no advisory lock is left held');
    } finally {
      // Asılı bir havuz testi sonsuza dek tutmasın.
      await Promise.race([pt.close(), new Promise((r) => setTimeout(r, 10_000))]);
    }
  });

  test('a hung token endpoint times out, the user sees an error and nothing is left locked', { timeout: 60_000 }, async () => {
    const slow = await createTestApp(db, { google: { ...googleConfig(), httpTimeoutMs: 1000 } });
    try {
      const s = new Session(slow, nextIp());
      fake.next({ sub: nextSub(), email: 'slow@gmail.test', email_verified: true, tokenDelayMs: 4000 });
      const r = await s.post('/auth/sign-in/social', START);
      const path = await authorize(r.json().url);
      const t0 = Date.now();
      const cb = await s.get(path);
      assert.ok(Date.now() - t0 < 3500, `took ${Date.now() - t0} ms`);
      assert.ok(errorOf(new URL(String(cb.headers.location), PUBLIC_WEB_URL).href), String(cb.headers.location));
      assert.equal(hasSession(s), false);
      const locks = await db.owner.query(`select count(*)::int as n from pg_locks where locktype = 'advisory' and database = (select oid from pg_database where datname = current_database())`);
      assert.equal(locks.rows[0].n, 0);
    } finally {
      await slow.close();
    }
  });
});

describe('database guarantees (0019)', () => {
  test('the database refuses provider tokens on social accounts and a second owner of one Google account', async () => {
    const s = new Session(t, nextIp());
    const sub = nextSub();
    await google(s, { sub, email: 'db-guard@gmail.test', email_verified: true });
    const u = await userByEmail('db-guard@gmail.test');
    const other = await signUp(t, 'db-guard-other@x.test');
    const otherId = (await other.get('/v1/me')).json().user.id;
    const insert = (id: string, userId: string, accountId: string, token: string | null) => db.owner.query(
      `insert into auth_account (id, account_id, provider_id, user_id, access_token, created_at, updated_at) values ($1, $2, 'google', $3, $4, now(), now())`,
      [id, accountId, userId, token]);
    await assert.rejects(insert('acc-guard-1', otherId, sub, null), (e: { code?: string }) => e.code === '23505', 'one Google account, one user');
    await assert.rejects(insert('acc-guard-2', otherId, nextSub(), 'ya29.token'), (e: { code?: string }) => e.code === '23514', 'no stored token');
    await assert.rejects(db.owner.query(`update auth_account set refresh_token = 'x' where user_id = $1 and provider_id = 'google'`, [u.id]), (e: { code?: string }) => e.code === '23514');
    // Parola hesabı etkilenmez.
    assert.equal((await db.owner.query(`select count(*)::int as n from auth_account where provider_id = 'credential' and password is not null`)).rows[0].n > 0, true);
  });
});

describe('linking and account pre-hijacking', () => {
  test('an unverified password account with the same email is not linked; the attacker gains nothing', async () => {
    const attacker = new Session(t, nextIp());
    assert.equal((await attacker.post('/auth/sign-up/email', { email: 'victim@x.test', password: 'attacker password 123456', name: 'Mallory' })).statusCode, 200);
    const u = await userByEmail('victim@x.test');
    assert.equal(u.email_verified, false);

    const victim = new Session(t, nextIp());
    const { location } = await google(victim, { sub: nextSub(), email: 'victim@x.test', email_verified: true, name: 'Victim' });
    assert.equal(errorOf(location), 'account_not_linked', location);
    assert.equal(hasSession(victim), false);
    assert.equal((await googleAccounts(u.id)).length, 0, 'no link to the unverified account');
    assert.equal(await sessionCount(u.id), 0, 'no session for anyone');
    assert.equal((await userByEmail('victim@x.test')).email_verified, false, 'Google did not verify the attacker account');
    // Saldırganın parolası doğrulanmamış hesapta işe yaramaz.
    assert.equal((await attacker.post('/auth/sign-in/email', { email: 'victim@x.test', password: 'attacker password 123456' })).statusCode, 403);
    assert.equal(await auditCount('auth.google_link_refused', u.id), 1);
  });

  test('a verified account with the same email (any case) is linked; password and email stay', async () => {
    const owner = await signUp(t, 'linker@x.test');
    const u = await userByEmail('linker@x.test');
    const g = new Session(t, nextIp());
    const sub = nextSub();
    const { location } = await google(g, { sub, email: 'Linker@X.test', email_verified: true, name: 'Renamed At Google' });
    assert.equal(location, `${PUBLIC_WEB_URL}/en/organizations`);
    assert.ok(hasSession(g));
    assert.equal((await g.get('/v1/me')).json().user.id, u.id);
    assert.equal((await googleAccounts(u.id)).length, 1);
    const after = await userByEmail('linker@x.test');
    assert.equal(after.name, u.name, 'linking does not overwrite the name');
    assert.equal(await auditCount('auth.google_linked', u.id), 1);
    assert.equal((await owner.get('/v1/me')).statusCode, 200, 'existing sessions stay');
    const pw = new Session(t, nextIp());
    assert.equal((await pw.post('/auth/sign-in/email', { email: 'linker@x.test', password: PASSWORD })).statusCode, 200);
  });

  test('after an email change at Google the account is found by its Google ID; nothing is re-bound', async () => {
    const s = new Session(t, nextIp());
    const sub = nextSub();
    await google(s, { sub, email: 'before-change@gmail.test', email_verified: true, name: 'C' });
    const u = await userByEmail('before-change@gmail.test');
    const other = await signUp(t, 'after-change@x.test');
    const otherId = (await other.get('/v1/me')).json().user.id;

    const later = new Session(t, nextIp());
    await google(later, { sub, email: 'after-change@x.test', email_verified: true, name: 'C' });
    assert.equal((await later.get('/v1/me')).json().user.id, u.id, 'signed in by sub, not by the new email');
    assert.equal((await userByEmail('before-change@gmail.test')).id, u.id, 'local email unchanged');
    assert.equal((await googleAccounts(otherId)).length, 0, 'the other user with that email is not linked');

    // Google'daki yeni adres doğrulanmamışsa giriş yok.
    const unverified = new Session(t, nextIp());
    const { location } = await google(unverified, { sub, email: 'after-change-2@x.test', email_verified: false });
    assert.equal(errorOf(location), 'email_not_verified');
    assert.equal(hasSession(unverified), false);
  });

  test('a callback whose state is being processed elsewhere is refused at once and opens no session', async () => {
    const s = new Session(t, nextIp());
    fake.next({ sub: nextSub(), email: 'state-lock@gmail.test', email_verified: true });
    const path = await authorize((await start(s)).json().url);
    const state = new URL(path, PUBLIC_WEB_URL).searchParams.get('state')!;
    const lock = await db.app.connect();
    try {
      await lock.query(`select pg_advisory_lock(hashtextextended($1, 0))`, [`accrora.oauth-state:${state}`]);
      const busy = await s.get(path);
      assert.equal(errorOf(String(busy.headers.location)), 'concurrent_change');
      assert.equal(hasSession(s), false);
      assert.equal(await userByEmail('state-lock@gmail.test'), undefined, 'the code was not exchanged');
    } finally {
      await lock.query(`select pg_advisory_unlock_all()`);
      lock.release();
    }
    // Kilit bırakılınca aynı geri dönüş tamamlanır (durum tüketilmemişti).
    await s.get(path);
    assert.ok(hasSession(s));
  });

  test('a Google sign-in while a password reset of the same user runs gets no session', async () => {
    const s = await signUp(t, 'race@x.test');
    const u = await userByEmail('race@x.test');
    // Sıfırlamanın tuttuğu kullanıcı başına kilit (app.ts withPasswordLock) elle tutulur.
    const lock = await db.app.connect();
    try {
      await lock.query(`select pg_advisory_lock(hashtextextended($1, 0))`, [`accrora.password:${u.id}`]);
      const g = new Session(t, nextIp());
      const { location } = await google(g, { sub: nextSub(), email: 'race@x.test', email_verified: true });
      assert.equal(errorOf(location), 'concurrent_change', location);
      assert.equal(hasSession(g), false);
    } finally {
      await lock.query(`select pg_advisory_unlock_all()`);
      lock.release();
    }
    assert.equal((await s.get('/v1/me')).statusCode, 200);
    assert.equal(await sessionCount(u.id), 1);
  });
});

describe('two-factor authentication cannot be bypassed', () => {
  test('a user with 2FA gets the second step after Google; no session before the code', async () => {
    const s = await signUp(t, 'tfa-google@x.test');
    const enable = await s.post('/auth/two-factor/enable', { password: PASSWORD });
    assert.equal(enable.statusCode, 200, enable.body);
    const secret = new URL(enable.json().totpURI).searchParams.get('secret')!;
    assert.equal((await s.post('/auth/two-factor/verify-totp', { code: await freshTotp(secret) })).statusCode, 200);
    const u = await userByEmail('tfa-google@x.test');

    const sub = nextSub();
    for (let i = 0; i < 2; i++) {
      const before = await sessionCount(u.id);
      // İlk sefer bağlama, ikinci sefer bağlı hesapla giriş.
      const g = new Session(t, nextIp());
      const { cb, callbackPath, location } = await google(g, { sub, email: 'tfa-google@x.test', email_verified: true });
      assert.equal(cb.statusCode, 302);
      const target = new URL(location);
      assert.equal(target.origin + target.pathname, `${PUBLIC_WEB_URL}/en/sign-in`, location);
      assert.equal(target.searchParams.get('twoFactor'), '1');
      assert.equal(target.searchParams.get('next'), '/en/organizations');
      assert.equal(hasSession(g), false, 'no session cookie before the second step');
      for (const c of [cb.headers['set-cookie']].flat()) {
        if (c && /session_token=/.test(c)) assert.match(c, /session_token=;|max-age=0/i, 'any session cookie is an expiry');
      }
      assert.ok(/two_factor=/.test(g.cookie));
      assert.equal((await g.get('/v1/me')).statusCode, 401);
      assert.equal(await sessionCount(u.id), before, 'the Google session was not kept');

      // Geri dönüşü doğrudan yeniden çağırmak oturum vermez.
      const direct = new Session(t, nextIp());
      direct.cookie = g.cookie;
      const replay = await direct.get(callbackPath);
      assert.equal(hasSession(direct), false, `replay ${replay.headers.location}`);

      // Yanlış kod reddedilir, doğru kod oturum açar.
      assert.notEqual((await g.post('/auth/two-factor/verify-totp', { code: '000000' })).statusCode, 200);
      const ok = await g.post('/auth/two-factor/verify-totp', { code: await freshTotp(secret) });
      assert.equal(ok.statusCode, 200, ok.body);
      assert.equal((await g.get('/v1/me')).json().user.id, u.id);
    }
    assert.ok(await auditCount('auth.google_signed_in', u.id) >= 2);
  });

  test('a session cookie forged from the callback response is not valid', async () => {
    // 2FA'lı kullanıcının geri dönüş yanıtındaki her çerez değeri denenir: hiçbiri /v1/me açmaz.
    const s = await signUp(t, 'tfa-forge@x.test');
    const enable = await s.post('/auth/two-factor/enable', { password: PASSWORD });
    const secret = new URL(enable.json().totpURI).searchParams.get('secret')!;
    await s.post('/auth/two-factor/verify-totp', { code: await freshTotp(secret) });
    const g = new Session(t, nextIp());
    const { cb } = await google(g, { sub: nextSub(), email: 'tfa-forge@x.test', email_verified: true });
    for (const c of [cb.headers['set-cookie']].flat().filter(Boolean) as string[]) {
      const pair = c.split(';')[0]!;
      const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
      if (!value) continue;
      const probe = new Session(t, nextIp());
      probe.cookie = `better-auth.session_token=${value}; ${name}=${value}`;
      assert.equal((await probe.get('/v1/me')).statusCode, 401, name);
    }
  });
});

describe('invitations, Google-only accounts, audit and limits', () => {
  test('an invitation can be accepted after a Google sign-up, only by the invited address', async () => {
    const owner = await signUp(t, 'inv-owner@x.test');
    const org = (await owner.post('/v1/organizations', { displayName: 'Inv Co', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id;
    assert.equal((await owner.post(`/v1/organizations/${org}/invitations`, { email: 'invitee@gmail.test', role: 'viewer' })).statusCode, 201);
    const token = tokenFrom(await lastMailTo(t, 'invitee@gmail.test'));

    const intruder = new Session(t, nextIp());
    await google(intruder, { sub: nextSub(), email: 'intruder@gmail.test', email_verified: true }, { callbackURL: `/en/invitations/accept?token=${token}` });
    assert.ok(hasSession(intruder));
    assert.equal((await intruder.post('/v1/invitations/accept', { token })).statusCode, 400);

    const invitee = new Session(t, nextIp());
    const { location } = await google(invitee, { sub: nextSub(), email: 'Invitee@Gmail.test', email_verified: true },
      { callbackURL: `/en/invitations/accept?token=${token}`, newUserCallbackURL: `/en/invitations/accept?token=${token}` });
    assert.equal(location, `${PUBLIC_WEB_URL}/en/invitations/accept?token=${token}`);
    const r = await invitee.post('/v1/invitations/accept', { token });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().organizationId, org);
  });

  test('Google-only account: reset sets a password (same response as for anyone), change-password needs one', async () => {
    const g = new Session(t, nextIp());
    await google(g, { sub: nextSub(), email: 'gonly@gmail.test', email_verified: true, name: 'G Only' });
    assert.ok(hasSession(g));
    const u = await userByEmail('gonly@gmail.test');

    const change = await g.post('/auth/change-password', { currentPassword: 'whatever whatever', newPassword: 'a brand new password 2026' });
    assert.notEqual(change.statusCode, 200);

    const anon = new Session(t, nextIp());
    const known = await anon.post('/auth/request-password-reset', { email: 'gonly@gmail.test', redirectTo: '/en/reset-password' });
    const unknown = await anon.post('/auth/request-password-reset', { email: 'nobody-here@gmail.test', redirectTo: '/en/reset-password' });
    assert.equal(known.statusCode, unknown.statusCode);
    assert.equal(known.body, unknown.body);
    const mails = await mailsTo(t, 'gonly@gmail.test');
    assert.equal(mails.length, 1);
    const resetToken = new URL(mails[0]!.text.match(/https?:\/\/\S+reset-password#token=\S+/)![0]).hash.replace('#token=', '');
    assert.match(mails[0]!.text, /Google/, 'the email says how Google-only accounts are affected');
    const done = await anon.post('/auth/reset-password', { token: decodeURIComponent(resetToken), newPassword: 'google only now has a password' });
    assert.equal(done.statusCode, 200, done.body);
    assert.equal((await g.get('/v1/me')).statusCode, 401, 'reset signs out the Google session too');
    const pw = new Session(t, nextIp());
    assert.equal((await pw.post('/auth/sign-in/email', { email: 'gonly@gmail.test', password: 'google only now has a password' })).statusCode, 200);
    // Google ile giriş sürer.
    const again = new Session(t, nextIp());
    await google(again, { sub: (await googleAccounts(u.id))[0].account_id, email: 'gonly@gmail.test', email_verified: true });
    assert.ok(hasSession(again));
  });

  test('code and state never reach the logs', async () => {
    const s = new Session(t, nextIp());
    fake.next({ sub: nextSub(), email: 'logs@gmail.test', email_verified: true });
    const r = await start(s);
    const url = new URL(r.json().url);
    const path = await authorize(url.toString());
    const q = new URL(path, PUBLIC_WEB_URL).searchParams;
    await s.get(path);
    await s.get(path); // yeniden kullanım: hata yolu da günlüğe bir şey yazar
    await s.get('/auth/callback/google?code=4%2Fsecret-code-value&state=secret-state-value&error_description=Bearer%20abc');
    const logs = t.logs.join('\n');
    assert.ok(logs.length > 0);
    for (const secret of [q.get('code')!, encodeURIComponent(q.get('code')!), q.get('state')!, url.searchParams.get('nonce')!, url.searchParams.get('code_challenge')!, 'secret-code-value', 'secret-state-value']) {
      assert.equal(logs.includes(secret), false, `log contains ${secret.slice(0, 6)}…`);
    }
    const { redactRequestUrl } = await import('../src/app.ts');
    assert.equal(redactRequestUrl('/auth/callback/google?code=abc&state=def'), '/auth/callback/[redacted]?code=[redacted]&state=[redacted]');
    assert.equal(redactRequestUrl('/callback/google?code=abc&state=def&scope=x'), '/callback/google?code=[redacted]&state=[redacted]&scope=x');
    assert.equal(redactRequestUrl('/x?code=abc&state=def'), '/x?code=[redacted]&state=[redacted]');
  });

  test('social endpoints are rate limited per client address (IPv6 /64), spoofed headers do not help', async () => {
    const rl = await createTestApp(db, { trustProxy: [EDGE], authLimits: { googleStartPerIpHour: 4, googleCallbackPerIpHour: 4 }, google: googleConfig() });
    try {
      const client = '2001:db8:1:2::10';
      const sameNet = '2001:db8:1:2:ffff::99';
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        const r = await rl.app.inject({
          method: 'POST', url: '/auth/sign-in/social', remoteAddress: EDGE, payload: START,
          headers: { origin: PUBLIC_WEB_URL, 'x-forwarded-for': i % 2 ? client : sameNet, 'x-accrora-client-ip': `198.51.100.${i}`, 'cf-connecting-ip': `203.0.113.${i}` },
        });
        statuses.push(r.statusCode);
      }
      assert.deepEqual(statuses.slice(0, 4), [200, 200, 200, 200]);
      assert.equal(statuses[4], 429);
      // Geri dönüş ucu da (GET) sınırlıdır.
      const cb: number[] = [];
      for (let i = 0; i < 6; i++) {
        const r = await rl.app.inject({ method: 'GET', url: '/auth/callback/google?code=x&state=y', remoteAddress: EDGE, headers: { 'x-forwarded-for': '2001:db8:9:9::1' } });
        cb.push(r.statusCode);
      }
      assert.equal(cb[3], 302, JSON.stringify(cb));
      assert.equal(cb[5], 429, JSON.stringify(cb));
      // Başka ağ etkilenmez.
      const other = await rl.app.inject({ method: 'POST', url: '/auth/sign-in/social', remoteAddress: EDGE, payload: START, headers: { origin: PUBLIC_WEB_URL, 'x-forwarded-for': '2001:db8:1:3::1' } });
      assert.equal(other.statusCode, 200);
    } finally {
      await rl.close();
    }
  });
});
