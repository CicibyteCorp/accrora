// Mobil uygulamada Google ile giriş (DECISIONS K209). Android Credential Manager bir id_token verir: alıcı (aud)
// sunucunun web istemcisi, yetkili taraf (azp) Android istemcisi. Sunucu tek kullanımlık nonce'u kendisi verir,
// id_token'ı web akışındaki denetimlerle doğrular ve yalnız yerel istemciye imzalı oturum belirteci verir.
// Hesap bağlama, e-posta doğrulama ve 2FA kuralları web'deki Google girişiyle aynıdır (K86–K93).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { InjectOptions } from 'fastify';
import { createApi } from '../../mobile/src/api/http.ts';
import { googleFromEnv } from '../src/google.ts';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, nextIp, PASSWORD, PUBLIC_WEB_URL, Session, signUp, type TestApp } from './helpers/app.ts';
import { FAKE_ANDROID_CLIENT_ID, FAKE_CLIENT_ID, FAKE_CLIENT_SECRET, fakeEndpoints, startFakeOidc, type FakeOidc } from './helpers/fake-oidc.ts';
import { totp } from './helpers/totp.ts';

let db: TestDatabase;
let fake: FakeOidc;
let t: TestApp;
let webOnly: TestApp;
let subCounter = 5000;
const nextSub = () => `2${String(subCounter++).padStart(20, '0')}`;

before(async () => {
  db = await createTestDatabase();
  fake = await startFakeOidc();
  const google = { clientId: FAKE_CLIENT_ID, clientSecret: FAKE_CLIENT_SECRET, endpoints: fakeEndpoints(fake) };
  t = await createTestApp(db, { captureLogs: true, google: { ...google, androidClientIds: [FAKE_ANDROID_CLIENT_ID] } });
  webOnly = await createTestApp(db, { google });
});

after(async () => {
  await t?.close();
  await webOnly?.close();
  await fake?.close();
  await db?.close();
});

class Native {
  token = '';
  twoFactor = '';
  readonly ip = nextIp();
  readonly app: TestApp;
  constructor(app: TestApp = t) {
    this.app = app;
  }

  async request(options: InjectOptions & { method: string; url: string }) {
    const headers: Record<string, string> = { 'x-accrora-client': 'android', ...(options.headers as Record<string, string>) };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (this.twoFactor) headers['x-accrora-2fa'] = this.twoFactor;
    const response = await this.app.app.inject({ ...options, headers, remoteAddress: this.ip });
    const token = response.headers['set-auth-token'];
    if (typeof token === 'string') this.token = token;
    const challenge = response.headers['x-accrora-2fa'];
    if (typeof challenge === 'string') this.twoFactor = challenge;
    return response;
  }
  get(url: string) {
    return this.request({ method: 'GET', url });
  }
  post(url: string, payload?: unknown) {
    return this.request({ method: 'POST', url, ...(payload === undefined ? {} : { payload: payload as object }) });
  }
  async nonce(): Promise<string> {
    const r = await this.post('/auth/google/nonce', {});
    assert.equal(r.statusCode, 200, r.body);
    return (r.json() as { nonce: string }).nonce;
  }
  signIn(token: string, nonce: string) {
    return this.post('/auth/sign-in/social', { provider: 'google', idToken: { token, nonce } });
  }
}

/** Tam akış: nonce al, telefonun alacağı id_token'ı üret, giriş yap. */
async function googleSignIn(n: Native, claims: Record<string, unknown>) {
  const nonce = await n.nonce();
  const token = fake.mintIdToken({ nonce, ...claims });
  return { response: await n.signIn(token, nonce), token, nonce };
}

const userByEmail = async (email: string) => (await db.owner.query(`select * from auth_user where email = $1`, [email])).rows[0];
const googleAccounts = async (userId: string) => (await db.owner.query(`select * from auth_account where user_id = $1 and provider_id = 'google'`, [userId])).rows;
const auditCount = async (action: string, userId: string) =>
  (await db.owner.query(`select count(*)::int as n from audit_log where action = $1 and (actor_user_id = $2 or target_id = $2)`, [action, userId])).rows[0].n as number;
const sessionCount = async (userId: string) => (await db.owner.query(`select count(*)::int as n from auth_session where user_id = $1`, [userId])).rows[0].n as number;

describe('configuration', () => {
  test('GOOGLE_ANDROID_CLIENT_IDS is read only next to the web client and must be Google client IDs in production', () => {
    const base = { GOOGLE_CLIENT_ID: 'web.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'secret' };
    assert.equal(googleFromEnv(base)?.androidClientIds, undefined);
    assert.deepEqual(googleFromEnv({ ...base, GOOGLE_ANDROID_CLIENT_IDS: 'a.apps.googleusercontent.com, b.apps.googleusercontent.com' })?.androidClientIds,
      ['a.apps.googleusercontent.com', 'b.apps.googleusercontent.com']);
    assert.throws(() => googleFromEnv({ GOOGLE_ANDROID_CLIENT_IDS: 'a.apps.googleusercontent.com' }), 'Android client without the web client');
    assert.throws(() => googleFromEnv({ ...base, NODE_ENV: 'production', GOOGLE_ANDROID_CLIENT_IDS: 'not-a-google-client' }));
    assert.throws(() => googleFromEnv({ ...base, GOOGLE_ANDROID_CLIENT_IDS: 'bad value with spaces' }));
    assert.throws(() => googleFromEnv({ ...base, GOOGLE_ANDROID_CLIENT_IDS: 'web.apps.googleusercontent.com' }), 'the web client cannot be an Android client');
  });

  test('the providers list says whether the mobile app may offer Google', async () => {
    assert.deepEqual((await new Session(t, nextIp()).get('/v1/auth/providers')).json(), { google: true, googleNative: true });
    assert.deepEqual((await new Session(webOnly, nextIp()).get('/v1/auth/providers')).json(), { google: true, googleNative: false });
  });

  test('without an Android client the native Google endpoints do not exist', async () => {
    const n = new Native(webOnly);
    assert.equal((await n.post('/auth/google/nonce', {})).statusCode, 404);
    const nonce = 'A'.repeat(43);
    assert.equal((await n.signIn(fake.mintIdToken({ sub: nextSub(), email: 'x@gmail.test', nonce }), nonce)).statusCode, 404);
  });
});

describe('nonce', () => {
  test('is issued only to the native client, fresh each time, never cached', async () => {
    const n = new Native();
    const a = await n.post('/auth/google/nonce', {});
    const b = await n.post('/auth/google/nonce', {});
    assert.equal(a.statusCode, 200, a.body);
    const body = a.json() as { nonce: string; clientId: string };
    assert.match(body.nonce, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(body.clientId, FAKE_CLIENT_ID);
    assert.notEqual(body.nonce, (b.json() as { nonce: string }).nonce);
    assert.match(String(a.headers['cache-control']), /no-store/);
    // Sunucuda yalnız özeti durur.
    const stored = await db.owner.query(`select identifier, value from auth_verification where identifier like 'google-nonce:%'`);
    assert.ok(stored.rows.length >= 2);
    assert.ok(stored.rows.every((r) => !String(r.identifier).includes(body.nonce) && !String(r.value).includes(body.nonce)));
  });

  test('the web cannot ask for one, and GET does not exist', async () => {
    const s = new Session(t, nextIp());
    assert.equal((await s.post('/auth/google/nonce', {})).statusCode, 404);
    assert.equal((await new Native().get('/auth/google/nonce')).statusCode, 404);
  });

  test('each nonce signs in once; an unknown or expired nonce signs in never', async () => {
    const email = 'once@gmail.test';
    const sub = nextSub();
    const n = new Native();
    const { response, token, nonce } = await googleSignIn(n, { sub, email });
    assert.equal(response.statusCode, 200, response.body);
    const again = new Native();
    assert.equal((await again.signIn(token, nonce)).statusCode, 401, 'the same nonce and token a second time');
    assert.equal(again.token, '');

    const invented = 'B'.repeat(43);
    assert.equal((await again.signIn(fake.mintIdToken({ sub, email, nonce: invented }), invented)).statusCode, 401, 'a nonce the server never issued');

    const old = await again.nonce();
    await db.owner.query(`update auth_verification set expires_at = now() - interval '1 second' where identifier like 'google-nonce:%'`);
    assert.equal((await again.signIn(fake.mintIdToken({ sub, email, nonce: old }), old)).statusCode, 401, 'an expired nonce');
    assert.equal(again.token, '');
  });

  test('a forged token does not use up the nonce', async () => {
    const n = new Native();
    const nonce = await n.nonce();
    const claims = { sub: nextSub(), email: 'forged-first@gmail.test', nonce };
    assert.equal((await n.signIn(fake.mintIdToken(claims, { wrongKey: true }), nonce)).statusCode, 401);
    const ok = await n.signIn(fake.mintIdToken(claims), nonce);
    assert.equal(ok.statusCode, 200, ok.body);
  });
});

describe('sign-in', () => {
  test('a new Google user gets an account and a signed token in a header; no cookie, no stored Google tokens', async () => {
    const email = 'new-phone@gmail.test';
    const n = new Native();
    const { response, token } = await googleSignIn(n, { sub: nextSub(), email, name: 'Phone Person' });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.headers['set-cookie'], undefined);
    assert.ok(n.token, 'bearer token');
    assert.match(String(response.headers['cache-control']), /no-store/);
    const me = await n.get('/v1/me');
    assert.equal(me.statusCode, 200, me.body);

    const user = await userByEmail(email);
    assert.equal(user.email_verified, true);
    assert.equal(user.name, 'Phone Person');
    const [account] = await googleAccounts(user.id);
    assert.ok(account);
    assert.equal(account.id_token, null);
    assert.equal(account.access_token, null);
    assert.equal(await auditCount('auth.google_signed_up', user.id), 1);
    assert.equal(await auditCount('auth.google_signed_in', user.id), 1);
    // id_token ve oturum belirteci istek günlüğüne düşmez.
    const logs = t.logs.join('');
    assert.ok(!logs.includes(token));
    assert.ok(!logs.includes(token.split('.')[1]!));
    assert.ok(!logs.includes(n.token));
  });

  test('the same Google account signs in again to the same user', async () => {
    const email = 'again@gmail.test';
    const sub = nextSub();
    assert.equal((await googleSignIn(new Native(), { sub, email })).response.statusCode, 200);
    const user = await userByEmail(email);
    const second = new Native();
    assert.equal((await googleSignIn(second, { sub, email })).response.statusCode, 200);
    assert.equal(((await second.get('/v1/me')).json() as { user: { id: string } }).user.id, user.id);
    assert.equal((await googleAccounts(user.id)).length, 1);
  });

  test('links to an existing verified password account with the same address, like the web', async () => {
    const email = 'linked@native-google.test';
    const password = await signUp(t, email);
    const user = await userByEmail(email);
    const n = new Native();
    const { response } = await googleSignIn(n, { sub: nextSub(), email });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(((await n.get('/v1/me')).json() as { user: { id: string } }).user.id, user.id);
    assert.equal(await auditCount('auth.google_linked', user.id), 1);
    // Parola girişi değişmedi.
    assert.equal((await password.get('/v1/me')).statusCode, 200);
    void PASSWORD;
  });

  test('does not link to an unverified local account and records the refusal', async () => {
    const email = 'unverified@native-google.test';
    const s = new Session(t, nextIp());
    const created = await s.post('/auth/sign-up/email', { email, password: PASSWORD, name: 'Unverified' });
    assert.equal(created.statusCode, 200, created.body);
    const user = await userByEmail(email);
    assert.equal(user.email_verified, false);
    const n = new Native();
    const { response } = await googleSignIn(n, { sub: nextSub(), email });
    assert.equal(response.statusCode, 401, response.body);
    assert.equal(n.token, '');
    assert.equal((await googleAccounts(user.id)).length, 0);
    assert.equal(await sessionCount(user.id), 0);
    assert.equal(await auditCount('auth.google_link_refused', user.id), 1);
  });

  test('refuses every tampered or wrong-audience token and creates nothing', async () => {
    const now = Math.floor(Date.now() / 1000);
    const cases: [string, Record<string, unknown>, { wrongKey?: boolean; alg?: string }?][] = [
      ['wrong signature', {}, { wrongKey: true }],
      ['alg none', {}, { alg: 'none' }],
      ['audience is someone else', { aud: 'someone-else.apps.googleusercontent.com' }],
      ['audience is the Android client', { aud: FAKE_ANDROID_CLIENT_ID }],
      ['authorized party is the web client', { azp: FAKE_CLIENT_ID }],
      ['authorized party is another app', { azp: 'other-app.apps.googleusercontent.com' }],
      ['no authorized party', { azp: undefined }],
      ['wrong issuer', { iss: 'https://evil.example' }],
      ['expired', { iat: now - 7200, exp: now - 3600 }],
      ['issued in the future', { iat: now + 3600 }],
      ['unverified Google address', { email_verified: false }],
      ['no email', { email: undefined }],
    ];
    for (const [label, claims, options] of cases) {
      const email = `tamper-${label.replace(/\W+/g, '-')}@gmail.test`;
      const n = new Native();
      const nonce = await n.nonce();
      const token = fake.mintIdToken({ sub: nextSub(), email, nonce, ...claims }, options);
      const r = await n.signIn(token, nonce);
      assert.ok(r.statusCode === 401 || r.statusCode === 403, `${label}: ${r.statusCode} ${r.body}`);
      assert.equal(n.token, '', label);
      assert.equal(await userByEmail(email), undefined, label);
    }
  });

  test('the nonce in the token must be the nonce sent with it', async () => {
    const n = new Native();
    const sent = await n.nonce();
    const other = await n.nonce();
    const r = await n.signIn(fake.mintIdToken({ sub: nextSub(), email: 'swap@gmail.test', nonce: other }), sent);
    assert.equal(r.statusCode, 401);
    const missing = await n.signIn(fake.mintIdToken({ sub: nextSub(), email: 'swap@gmail.test' }), sent);
    assert.equal(missing.statusCode, 401);
  });
});

describe('request shape', () => {
  test('only provider and idToken {token, nonce} are accepted from the phone', async () => {
    const n = new Native();
    const nonce = await n.nonce();
    const token = fake.mintIdToken({ sub: nextSub(), email: 'shape@gmail.test', nonce });
    const bodies: unknown[] = [
      { provider: 'google' },
      { provider: 'google', idToken: { token } },
      { provider: 'google', idToken: { token, nonce: 'short' } },
      { provider: 'google', idToken: { token, nonce, accessToken: 'ya29.x' } },
      { provider: 'google', idToken: { token, nonce, user: { name: { firstName: 'x' } } } },
      { provider: 'google', idToken: { token, nonce }, callbackURL: '/en/organizations' },
      { provider: 'google', idToken: { token, nonce }, scopes: ['https://www.googleapis.com/auth/drive'] },
      { provider: 'apple', idToken: { token, nonce } },
      { provider: 'google', idToken: token },
      { provider: 'google', idToken: { token: 'x'.repeat(9000), nonce } },
    ];
    for (const body of bodies) {
      const r = await n.post('/auth/sign-in/social', body);
      assert.equal(r.statusCode, 400, `${JSON.stringify(body).slice(0, 120)}: ${r.statusCode} ${r.body}`);
    }
    assert.equal((await n.signIn(token, nonce)).statusCode, 200, 'the nonce was not used by the refused requests');
  });

  test('the web cannot sign in with an id_token', async () => {
    const s = new Session(t, nextIp());
    const nonce = 'C'.repeat(43);
    const r = await s.post('/auth/sign-in/social', { provider: 'google', idToken: { token: fake.mintIdToken({ sub: nextSub(), email: 'web@gmail.test', nonce }), nonce } });
    assert.equal(r.statusCode, 400, r.body);
    assert.equal(await userByEmail('web@gmail.test'), undefined);
  });

  test('a browser cannot use the native path', async () => {
    const r = await t.app.inject({
      method: 'POST', url: '/auth/google/nonce', payload: {}, remoteAddress: nextIp(),
      headers: { 'x-accrora-client': 'android', origin: PUBLIC_WEB_URL, 'sec-fetch-site': 'same-origin' },
    });
    assert.equal(r.statusCode, 403);
  });

  test('the phone cannot start the web redirect flow', async () => {
    const r = await new Native().post('/auth/sign-in/social', { provider: 'google', disableRedirect: true });
    assert.equal(r.statusCode, 400);
  });
});

describe('two-factor', () => {
  test('Google on the phone does not skip the second step', async () => {
    const email = 'mfa@native-google.test';
    const s = await signUp(t, email);
    const enabled = await s.post('/auth/two-factor/enable', { password: PASSWORD });
    assert.equal(enabled.statusCode, 200, enabled.body);
    const secret = new URL((enabled.json() as { totpURI: string }).totpURI).searchParams.get('secret')!;
    assert.equal((await s.post('/auth/two-factor/verify-totp', { code: totp(secret) })).statusCode, 200);
    const user = await userByEmail(email);
    const before = await sessionCount(user.id);

    const n = new Native();
    const { response } = await googleSignIn(n, { sub: nextSub(), email });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal((response.json() as { twoFactorRedirect?: boolean }).twoFactorRedirect, true);
    assert.equal(n.token, '', 'no token before the second step');
    assert.ok(n.twoFactor, 'challenge header');
    assert.equal(await sessionCount(user.id), before, 'the Google step leaves no session behind');
    assert.equal((await n.get('/v1/me')).statusCode, 401);

    const second = await n.post('/auth/two-factor/verify-totp', { code: totp(secret) });
    assert.equal(second.statusCode, 200, second.body);
    assert.ok(n.token);
    n.twoFactor = '';
    assert.equal((await n.get('/v1/me')).statusCode, 200);
  });
});

describe('the mobile network layer', () => {
  test('asks for a nonce and signs in with the token the phone returns', async () => {
    const baseUrl = await t.app.listen({ port: 0, host: '127.0.0.1' });
    // Telefonun HTTP yığını gibi: yalnız verilen başlıklar (Node fetch'i sec-fetch-mode ekler).
    const deviceFetch: typeof fetch = (input, init = {}) => new Promise((resolve, reject) => {
      const body = init.body as string | undefined;
      const headers = { ...(init.headers as Record<string, string>), ...(body !== undefined ? { 'content-length': String(Buffer.byteLength(body)) } : {}) };
      const req = request(String(input), { method: init.method ?? 'GET', headers, signal: init.signal ?? undefined }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const out = new Headers();
          for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) out.set(k, Array.isArray(v) ? v.join(', ') : v);
          resolve(new Response(chunks.length ? Buffer.concat(chunks) : null, { status: res.statusCode!, headers: out }));
        });
        res.on('error', reject);
      });
      req.on('error', reject);
      req.end(body);
    });
    let token: string | null = null;
    const api = createApi({ baseUrl, fetch: deviceFetch, tokens: { get: () => token, set: (v) => { token = v; } }, onUnauthorized: () => { token = null; } });

    assert.equal(await api.auth.googleAvailable(), true);
    const { nonce, clientId } = await api.auth.googleNonce();
    assert.equal(clientId, FAKE_CLIENT_ID);
    const result = await api.auth.signInWithGoogle(fake.mintIdToken({ sub: nextSub(), email: 'layer@gmail.test', nonce }), nonce);
    assert.deepEqual(result, { kind: 'signed-in' });
    assert.ok(token);
    const me = await api.client.me();
    assert.equal(me.user.email, 'layer@gmail.test');
  });
});
