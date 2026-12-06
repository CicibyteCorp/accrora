// Uçtan uca: mobil uygulamanın ağ katmanı (apps/mobile/src/api/http.ts) gerçek bir porta bağlı API ile.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApi, type Api } from '../../mobile/src/api/http.ts';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, PASSWORD, signUp, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let baseUrl: string;

function device() {
  let token: string | null = null;
  const state = { unauthorized: 0 };
  const api: Api = createApi({
    baseUrl,
    tokens: { get: () => token, set: (v) => { token = v; } },
    onUnauthorized: () => { state.unauthorized++; token = null; },
  });
  return { api, state, token: () => token, drop: () => { token = null; } };
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  await signUp(t, 'phone@client.test');
  baseUrl = await t.app.listen({ port: 0, host: '127.0.0.1' });
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('the mobile network layer against a running API', () => {
  test('signs in, creates a company, posts a balanced journal entry once', async () => {
    const d = device();
    assert.deepEqual(await d.api.auth.signIn('phone@client.test', PASSWORD), { kind: 'signed-in' });
    const org = await d.api.client.createOrganization({ displayName: 'Phone Co', baseCurrency: 'KWD', locale: 'en', timezone: 'Asia/Kuwait' });
    const accounts = await d.api.client.applyTemplate(org.id, 'service');
    const id = (code: string) => accounts.find((a) => a.code === code)!.id;
    const body = {
      date: '2026-12-01', description: 'from phone', idempotencyKey: 'phone-1', post: true,
      lines: [{ accountId: id('1000'), amount: '12.345' }, { accountId: id('4000'), amount: '-12.345' }],
    };
    const first = await d.api.client.createJournalEntry(org.id, body);
    assert.equal(first.status, 'posted');
    // Aynı anahtarla yinelenen gönderim ikinci kayıt açmaz.
    const again = await d.api.client.createJournalEntry(org.id, body);
    assert.equal(again.id, first.id);
    assert.equal((await d.api.client.listJournalEntries(org.id)).length, 1);
    const trial = await d.api.client.trialBalance(org.id, '2026-12-31');
    assert.equal(trial.totalDebit, '12.345');
    assert.equal(trial.balanced, true);
  });

  test('an unbalanced entry is refused by the server', async () => {
    const d = device();
    await d.api.auth.signIn('phone@client.test', PASSWORD);
    const org = await d.api.client.createOrganization({ displayName: 'Unbalanced Co', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' });
    const accounts = await d.api.client.applyTemplate(org.id, 'service');
    const id = (code: string) => accounts.find((a) => a.code === code)!.id;
    await assert.rejects(d.api.client.createJournalEntry(org.id, { date: '2026-12-01', post: true,
      lines: [{ accountId: id('1000'), amount: '2.00' }, { accountId: id('4000'), amount: '-1.00' }] }),
    (e: { status: number }) => e.status >= 400 && e.status < 500);
  });

  test('a revoked session is reported once and not retried', async () => {
    const a = device();
    const b = device();
    await a.api.auth.signIn('phone@client.test', PASSWORD);
    await b.api.auth.signIn('phone@client.test', PASSWORD);
    await b.api.client.revokeOtherSessions();
    await assert.rejects(a.api.client.me(), { status: 401 });
    assert.equal(a.state.unauthorized, 1);
    assert.equal(a.token(), null);
    assert.equal((await b.api.client.me()).user.email, 'phone@client.test');
  });

  test('an unreachable server gives a network error', async () => {
    const api = createApi({ baseUrl: 'http://127.0.0.1:1', tokens: { get: () => null, set: () => {} }, onUnauthorized: () => {} });
    await assert.rejects(api.client.health(), { code: 'network' });
  });
});
