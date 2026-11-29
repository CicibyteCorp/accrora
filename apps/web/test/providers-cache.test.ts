// Giriş yöntemleri listesinin web sunucusundaki kısa önbelleği (DECISIONS K98): API 429 veya hata verse de son iyi
// değer kullanılır, böylece yük altında Google düğmesi kaybolmaz. Hiç iyi değer yoksa Google kapalı sayılır (K86).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const T = { timeout: 10_000 };
const lib = () => import('../lib/auth-providers.ts');

function fakeApi(responses: (number | Error)[]) {
  const calls: string[] = [];
  const fetchFn = async (url: string | URL | Request) => {
    calls.push(String(url));
    const next = responses.length > 1 ? responses.shift()! : responses[0]!;
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify({ google: true }), { status: next, headers: { 'content-type': 'application/json' } });
  };
  return { fetchFn: fetchFn as typeof fetch, calls };
}

test('a good answer is cached for the TTL: one API call for many page renders', T, async () => {
  const { createProviderLookup } = await lib();
  let now = 1_000;
  const api = fakeApi([200]);
  const lookup = createProviderLookup({ fetchFn: api.fetchFn, now: () => now, ttlMs: 60_000, origin: 'http://api.test' });
  for (let i = 0; i < 10; i++) assert.deepEqual(await lookup(), { google: true });
  assert.equal(api.calls.length, 1);
  assert.equal(api.calls[0], 'http://api.test/v1/auth/providers');
  now += 60_001;
  await lookup();
  assert.equal(api.calls.length, 2, 'asks again after the TTL');
});

test('when the API answers 429 the last good value is kept (the Google button does not disappear)', T, async () => {
  const { createProviderLookup } = await lib();
  let now = 0;
  const api = fakeApi([200, 429, 429, 429]);
  const lookup = createProviderLookup({ fetchFn: api.fetchFn, now: () => now, ttlMs: 60_000, origin: 'http://api.test' });
  assert.deepEqual(await lookup(), { google: true });
  now += 61_000;
  assert.deepEqual(await lookup(), { google: true }, '429 after expiry: last good value');
  now += 61_000;
  assert.deepEqual(await lookup(), { google: true }, 'still the last good value');
});

test('network errors and 5xx also fall back to the last good value', T, async () => {
  const { createProviderLookup } = await lib();
  let now = 0;
  const api = fakeApi([200, new Error('ECONNREFUSED'), 503]);
  const lookup = createProviderLookup({ fetchFn: api.fetchFn, now: () => now, ttlMs: 60_000, origin: 'http://api.test' });
  await lookup();
  now += 61_000;
  assert.deepEqual(await lookup(), { google: true });
  now += 61_000;
  assert.deepEqual(await lookup(), { google: true });
});

test('without any good answer Google counts as disabled; a failure is retried soon, not on every render', T, async () => {
  const { createProviderLookup } = await lib();
  let now = 0;
  const api = fakeApi([429, 429, 200]);
  const lookup = createProviderLookup({ fetchFn: api.fetchFn, now: () => now, ttlMs: 60_000, retryMs: 5_000, origin: 'http://api.test' });
  assert.deepEqual(await lookup(), { google: false });
  assert.deepEqual(await lookup(), { google: false });
  assert.equal(api.calls.length, 1, 'no new request inside the retry window');
  now += 5_001;
  assert.deepEqual(await lookup(), { google: false });
  now += 5_001;
  assert.deepEqual(await lookup(), { google: true }, 'recovers when the API answers');
});

test('concurrent renders share one in-flight request', T, async () => {
  const { createProviderLookup } = await lib();
  const api = fakeApi([200]);
  const lookup = createProviderLookup({ fetchFn: api.fetchFn, now: () => 0, ttlMs: 60_000, origin: 'http://api.test' });
  const all = await Promise.all(Array.from({ length: 20 }, () => lookup()));
  assert.equal(api.calls.length, 1);
  for (const v of all) assert.deepEqual(v, { google: true });
});
