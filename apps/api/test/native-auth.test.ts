// Yerel (mobil) istemci kimlik yolu (K153): çerezsiz, `Authorization: Bearer <imzalı belirteç>`.
// Yol yalnız `x-accrora-client` başlığıyla ve Origin / Sec-Fetch-* TAŞIMAYAN istekle açılır (Cookie silinir): tarayıcı
// bu koşulu sağlayamaz. Web yolu değişmez: belirteç tarayıcıya verilmez, Authorization yok sayılır.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { InjectOptions } from 'fastify';
import { registeredRoutes } from '../src/app.ts';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createOrganization, createTestApp, nextIp, PASSWORD, signUp, type Session, type TestApp } from './helpers/app.ts';
import { freshTotp, totp } from './helpers/totp.ts';

let db: TestDatabase;
let t: TestApp;
let alice: Session;
let aliceOrg: string;

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, { captureLogs: true });
  alice = await signUp(t, 'alice@native.test');
  aliceOrg = await createOrganization(alice, 'Alice Co');
  await signUp(t, 'bob@native.test');
});

after(async () => {
  await t?.close();
  await db?.close();
});

class Native {
  token = '';
  twoFactor = '';
  readonly ip = nextIp();

  async request(options: InjectOptions & { method: string; url: string }) {
    const headers: Record<string, string> = { 'x-accrora-client': 'android', ...(options.headers as Record<string, string>) };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (this.twoFactor) headers['x-accrora-2fa'] = this.twoFactor;
    const response = await t.app.inject({ ...options, headers, remoteAddress: this.ip });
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
}

async function nativeSignIn(email: string, password = PASSWORD): Promise<Native> {
  const n = new Native();
  const r = await n.post('/auth/sign-in/email', { email, password });
  assert.equal(r.statusCode, 200, r.body);
  return n;
}

describe('native sign-in', () => {
  test('returns a signed token in a header and no cookie', async () => {
    const n = new Native();
    const r = await n.post('/auth/sign-in/email', { email: 'alice@native.test', password: PASSWORD });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.headers['set-cookie'], undefined);
    assert.ok(n.token.includes('.'), 'token carries a signature');
    assert.match(String(r.headers['cache-control']), /no-store/);
  });

  test('the token reads and writes /v1 without cookie or Origin', async () => {
    const n = await nativeSignIn('alice@native.test');
    const me = await n.get('/v1/me');
    assert.equal(me.statusCode, 200, me.body);
    assert.match(String(me.headers['cache-control']), /no-store/);
    const created = await n.post('/v1/organizations', { displayName: 'From Phone', baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul' });
    assert.equal(created.statusCode, 201, created.body);
  });

  test('a wrong password gives 401 and no token', async () => {
    const n = new Native();
    const r = await n.post('/auth/sign-in/email', { email: 'alice@native.test', password: 'not the password 123' });
    assert.equal(r.statusCode, 401);
    assert.equal(n.token, '');
  });

  test('the unsigned session token from the response body is not accepted', async () => {
    const n = new Native();
    const r = await n.post('/auth/sign-in/email', { email: 'alice@native.test', password: PASSWORD });
    const raw = (r.json() as { token?: string }).token;
    assert.ok(raw);
    const forged = new Native();
    forged.token = raw!;
    assert.equal((await forged.get('/v1/me')).statusCode, 401);
    forged.token = `${raw}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
    assert.equal((await forged.get('/v1/me')).statusCode, 401);
  });

  test('sign-out ends the token', async () => {
    const n = await nativeSignIn('alice@native.test');
    const token = n.token;
    const out = await n.post('/auth/sign-out', {});
    assert.equal(out.statusCode, 200, out.body);
    n.token = token;
    assert.equal((await n.get('/v1/me')).statusCode, 401);
  });
});

describe('the native path cannot be used from a browser', () => {
  const browserMarks: Record<string, string>[] = [
    { origin: 'http://web.accrora.test' },
    { origin: 'https://evil.example' },
    { origin: 'null' },
    { 'sec-fetch-site': 'same-origin' },
  ];

  test('sign-in with any browser mark is refused', async () => {
    for (const headers of browserMarks) {
      const n = new Native();
      const r = await n.request({ method: 'POST', url: '/auth/sign-in/email', payload: { email: 'alice@native.test', password: PASSWORD }, headers });
      assert.equal(r.statusCode, 403, `${JSON.stringify(headers)}: ${r.statusCode} ${r.body}`);
      assert.equal(n.token, '');
    }
  });

  test('a bearer request with any browser mark is refused', async () => {
    const n = await nativeSignIn('alice@native.test');
    for (const headers of browserMarks) {
      const r = await n.request({ method: 'GET', url: '/v1/me', headers });
      assert.equal(r.statusCode, 403, `${JSON.stringify(headers)}: ${r.statusCode} ${r.body}`);
    }
  });

  test('a web session cookie does not authenticate a native request', async () => {
    const n = new Native();
    const r = await n.request({ method: 'GET', url: '/v1/me', headers: { cookie: alice.cookie } });
    assert.equal(r.statusCode, 401, r.body);
  });

  test('a web sign-in never receives the bearer token', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/auth/sign-in/email', remoteAddress: nextIp(),
      headers: { origin: 'http://web.accrora.test' }, payload: { email: 'alice@native.test', password: PASSWORD } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.headers['set-auth-token'], undefined);
    assert.ok(!String(r.headers['access-control-expose-headers'] ?? '').includes('set-auth-token'));
    assert.ok(r.headers['set-cookie']);
  });

  test('Authorization without the native header is ignored', async () => {
    const n = await nativeSignIn('alice@native.test');
    const read = await t.app.inject({ method: 'GET', url: '/v1/me', remoteAddress: nextIp(), headers: { authorization: `Bearer ${n.token}` } });
    assert.equal(read.statusCode, 401);
    const write = await t.app.inject({ method: 'POST', url: '/v1/organizations', remoteAddress: nextIp(), headers: { authorization: `Bearer ${n.token}` },
      payload: { displayName: 'No', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' } });
    assert.equal(write.statusCode, 403);
  });
});

describe('native requests keep every other control', () => {
  test('another tenant stays invisible on every organization route', async () => {
    const bob = await nativeSignIn('bob@native.test');
    const routes = registeredRoutes(t.app).filter((r) => r.url.startsWith('/v1/organizations/:id') && r.method === 'GET');
    assert.ok(routes.length >= 15, `expected many tenant routes, got ${routes.length}`);
    for (const r of routes) {
      const path = r.url.replace(':id', aliceOrg).replace(/:\w+/g, '00000000-0000-4000-8000-000000000000');
      const res = await bob.get(path);
      assert.equal(res.statusCode, 404, `GET ${r.url}: ${res.statusCode} ${res.body}`);
    }
  });

  test('state-changing /v1 requests still require JSON', async () => {
    const n = await nativeSignIn('alice@native.test');
    const r = await n.request({ method: 'POST', url: '/v1/organizations', payload: 'displayName=x', headers: { 'content-type': 'text/plain' } });
    assert.equal(r.statusCode, 415, r.body);
  });

  test('state-changing /v1 requests without a bearer token are refused', async () => {
    const n = new Native();
    const r = await n.post('/v1/organizations', { displayName: 'x', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' });
    assert.equal(r.statusCode, 401, r.body);
  });

  test('the platform panel does not exist for native clients', async () => {
    const n = await nativeSignIn('alice@native.test');
    for (const r of registeredRoutes(t.app).filter((x) => x.url.startsWith('/v1/platform/'))) {
      const res = await n.request({ method: r.method, url: r.url.replace(/:\w+/g, '00000000-0000-4000-8000-000000000000') });
      assert.equal(res.statusCode, 404, `${r.method} ${r.url}: ${res.statusCode}`);
    }
  });

  test('only the listed auth endpoints exist for native clients', async () => {
    const n = await nativeSignIn('alice@native.test');
    for (const url of ['/auth/two-factor/enable', '/auth/two-factor/disable', '/auth/sign-in/social', '/auth/update-user', '/auth/delete-user']) {
      const r = await n.post(url, {});
      assert.equal(r.statusCode, 404, `${url}: ${r.statusCode} ${r.body}`);
    }
  });

  test('tokens never reach the request log', async () => {
    const n = await nativeSignIn('alice@native.test');
    await n.get('/v1/me');
    const text = t.logs.join('');
    assert.ok(!text.includes(n.token));
    assert.ok(!text.includes(n.token.split('.')[0]!));
  });
});

describe('two-factor', () => {
  test('no token before the second step; the challenge travels in a header', async () => {
    const carol = await signUp(t, 'carol@native.test');
    const enabled = await carol.post('/auth/two-factor/enable', { password: PASSWORD });
    assert.equal(enabled.statusCode, 200, enabled.body);
    const uri = (enabled.json() as { totpURI: string }).totpURI;
    const confirm = await carol.post('/auth/two-factor/verify-totp', { code: totp(new URL(uri).searchParams.get('secret')!) });
    assert.equal(confirm.statusCode, 200, confirm.body);

    const n = new Native();
    const first = await n.post('/auth/sign-in/email', { email: 'carol@native.test', password: PASSWORD });
    assert.equal(first.statusCode, 200, first.body);
    assert.equal((first.json() as { twoFactorRedirect?: boolean }).twoFactorRedirect, true);
    assert.equal(n.token, '');
    assert.equal(first.headers['set-cookie'], undefined);
    assert.ok(n.twoFactor, 'challenge header');

    const wrong = await n.post('/auth/two-factor/verify-totp', { code: '000000' });
    assert.notEqual(wrong.statusCode, 200);
    assert.equal(n.token, '');

    const second = await n.post('/auth/two-factor/verify-totp', { code: totp(new URL(uri).searchParams.get('secret')!) });
    assert.equal(second.statusCode, 200, second.body);
    assert.ok(n.token);
    n.twoFactor = '';
    assert.equal((await n.get('/v1/me')).statusCode, 200);
  });
});

// Üretimde kök https'tir ve kimlik çerezlerinin adı `__Host-` öneklidir (K73): belirteç ve 2FA zorluğu
// bu adlardan okunur, yani http kökteki testler üretim yolunu sınamaz.
describe('native sign-in on an https (production) site', () => {
  let prod: TestApp;
  before(async () => {
    prod = await createTestApp(db, { publicWebUrl: 'https://app.accrora.test' });
  });
  after(async () => {
    await prod?.close();
  });

  function device() {
    const ip = nextIp();
    const state = { token: '', twoFactor: '' };
    const send = async (method: 'GET' | 'POST', url: string, payload?: object) => {
      const headers: Record<string, string> = { 'x-accrora-client': 'android' };
      if (state.token) headers.authorization = `Bearer ${state.token}`;
      if (state.twoFactor) headers['x-accrora-2fa'] = state.twoFactor;
      const r = await prod.app.inject({ method, url, headers, remoteAddress: ip, ...(payload ? { payload } : {}) });
      if (typeof r.headers['set-auth-token'] === 'string') state.token = r.headers['set-auth-token'];
      if (typeof r.headers['x-accrora-2fa'] === 'string') state.twoFactor = r.headers['x-accrora-2fa'];
      return r;
    };
    return { state, send };
  }

  test('password sign-in issues a working token and no cookie; change-password and sign-out work', async () => {
    await signUp(t, 'dora@native.test');
    const d = device();
    const r = await d.send('POST', '/auth/sign-in/email', { email: 'dora@native.test', password: PASSWORD });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.headers['set-cookie'], undefined);
    assert.ok(d.state.token);
    assert.equal((await d.send('GET', '/v1/me')).statusCode, 200);
    const changed = await d.send('POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: `${PASSWORD} next`, revokeOtherSessions: true });
    assert.equal(changed.statusCode, 200, changed.body);
    assert.equal((await d.send('GET', '/v1/me')).statusCode, 200, 'the device stays signed in after changing the password');
    const token = d.state.token;
    assert.equal((await d.send('POST', '/auth/sign-out', {})).statusCode, 200);
    d.state.token = token;
    assert.equal((await d.send('GET', '/v1/me')).statusCode, 401);
  });

  test('two-factor: the challenge header round-trips and only the second step gives a token', async () => {
    const erin = await signUp(t, 'erin@native.test');
    const enabled = await erin.post('/auth/two-factor/enable', { password: PASSWORD });
    const secret = new URL((enabled.json() as { totpURI: string }).totpURI).searchParams.get('secret')!;
    assert.equal((await erin.post('/auth/two-factor/verify-totp', { code: await freshTotp(secret) })).statusCode, 200);

    const d = device();
    const first = await d.send('POST', '/auth/sign-in/email', { email: 'erin@native.test', password: PASSWORD });
    assert.equal((first.json() as { twoFactorRedirect?: boolean }).twoFactorRedirect, true, first.body);
    assert.equal(d.state.token, '');
    assert.ok(d.state.twoFactor);
    const second = await d.send('POST', '/auth/two-factor/verify-totp', { code: await freshTotp(secret) });
    assert.equal(second.statusCode, 200, second.body);
    assert.ok(d.state.token);
    d.state.twoFactor = '';
    assert.equal((await d.send('GET', '/v1/me')).statusCode, 200);
  });
});
