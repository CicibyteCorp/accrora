// Köken (CSRF) denetimi: çerezle kimliklenen ve GET/HEAD olmayan her /v1 isteğinde Origin tam olarak
// publicWebUrl olmalı; gövde yalnız application/json (ek yüklemede application/octet-stream).
// Rotalar registeredRoutes'tan dolaşılır: yeni bir uç nokta eklenince test onu kendiliğinden kapsar.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Account } from '@accrora/api-client/contract';
import { registeredRoutes } from '../src/app.ts';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, PUBLIC_WEB_URL, signUp, type Session, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let org: string;
const ids: Record<string, string> = {};

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@origin.test');
  org = (await owner.post('/v1/organizations', { displayName: 'Origin Co', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id;
  const accounts = Account.array().parse((await owner.post(`/v1/organizations/${org}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json());
  const by = (code: string) => accounts.find((a) => a.code === code)!.id;
  ids.accountId = by('6000');
  const entry = await owner.post(`/v1/organizations/${org}/journal-entries`, { date: '2026-11-20', lines: [{ accountId: by('1000'), amount: '1.00' }, { accountId: by('4000'), amount: '-1.00' }] });
  ids.entryId = entry.json().id;
  ids.contactId = (await owner.post(`/v1/organizations/${org}/contacts`, { kind: 'vendor', name: 'V' })).json().id;
  ids.documentId = (await owner.post(`/v1/organizations/${org}/documents`, { kind: 'expense', date: '2026-11-20', amount: '2.00', categoryAccountId: by('6000'), paymentAccountId: by('1010') })).json().id;
  const members = (await owner.get(`/v1/organizations/${org}/members`)).json();
  ids.userId = members[0].userId;
  ids.invitationId = (await owner.post(`/v1/organizations/${org}/invitations`, { email: 'x@origin.test', role: 'viewer' })).json().id;
  ids.attachmentId = '00000000-0000-4000-8000-000000000000';
  const customer = (await owner.post(`/v1/organizations/${org}/contacts`, { kind: 'customer', name: 'C' })).json().id;
  ids.invoiceId = (await owner.post(`/v1/organizations/${org}/invoices`, { kind: 'sales', contactId: customer, issueDate: '2026-11-20', dueDate: '2026-11-30',
    lines: [{ accountId: by('4000'), unitPrice: '5.00' }] })).json().id;
  await owner.post(`/v1/organizations/${org}/invoices/${ids.invoiceId}/post`);
  ids.paymentId = (await owner.post(`/v1/organizations/${org}/invoices/${ids.invoiceId}/payments`, { date: '2026-11-21', amount: '1.00', cashAccountId: by('1010') })).json().id;
  assert.ok(ids.invoiceId && ids.paymentId, 'invoice fixtures');
});

after(async () => {
  await t?.close();
  await db?.close();
});

function stateChanging() {
  const routes = registeredRoutes(t.app).filter((r) => r.url.startsWith('/v1/') && !['GET', 'HEAD', 'OPTIONS'].includes(r.method));
  assert.ok(routes.length >= 30, `expected many state-changing routes, got ${routes.length}`);
  return routes.map((r) => ({
    ...r,
    path: r.url.replace(':id', org).replace(/:(\w+)/g, (_, name: string) => ids[name] ?? '00000000-0000-4000-8000-000000000000'),
  }));
}

async function snapshot() {
  const r = await db.owner.query(`
    select (select count(*) from journal_entry)::int as entries,
           (select count(*) from journal_entry where status <> 'draft')::int as moved,
           (select count(*) from ledger_document)::int as documents,
           (select count(*) from contact)::int as contacts,
           (select count(*) from account where status = 'archived')::int as archived,
           (select count(*) from invitation where revoked_at is not null)::int as revoked,
           (select count(*) from organization)::int as orgs,
           (select count(*) from attachment)::int as attachments,
           (select count(*) from invoice)::int as invoices,
           (select count(*) from payment)::int as payments,
           (select count(*) from document_void)::int as voids,
           (select count(*) from invoice_profile)::int as profiles`);
  return r.rows[0];
}

describe('cross-site requests with a valid session cookie', () => {
  test('a foreign Origin is refused on every state-changing route', async () => {
    const before = await snapshot();
    for (const r of stateChanging()) {
      for (const origin of ['https://other.cicibyte.com', 'null', `${PUBLIC_WEB_URL}.evil.test`, PUBLIC_WEB_URL.replace('http:', 'https:')]) {
        const res = await owner.request({ method: r.method, url: r.path, payload: {}, headers: { origin } });
        assert.equal(res.statusCode, 403, `${r.method} ${r.url} with ${origin}: ${res.statusCode} ${res.body}`);
        assert.equal(res.json().error.code, 'origin_forbidden');
      }
    }
    assert.deepEqual(await snapshot(), before, 'nothing changed');
  });

  test('a missing Origin is refused on every state-changing route', async () => {
    const before = await snapshot();
    for (const r of stateChanging()) {
      const res = await t.app.inject({ method: r.method as 'POST', url: r.path, headers: { cookie: owner.cookie }, remoteAddress: owner.ip });
      assert.equal(res.statusCode, 403, `${r.method} ${r.url}: ${res.statusCode} ${res.body}`);
    }
    assert.deepEqual(await snapshot(), before);
  });

  test('a text/plain or form body is refused even with the right Origin', async () => {
    const before = await snapshot();
    for (const r of stateChanging()) {
      for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
        const res = await owner.request({ method: r.method, url: r.path, payload: '{}', headers: { 'content-type': type } });
        assert.equal(res.statusCode, 415, `${r.method} ${r.url} as ${type}: ${res.statusCode} ${res.body}`);
      }
    }
    assert.deepEqual(await snapshot(), before);
  });

  test('octet-stream is accepted only on the attachment and import upload routes', async () => {
    for (const r of stateChanging().filter((x) => !x.url.endsWith('/attachments') && x.url !== '/v1/organizations/:id/imports')) {
      const res = await owner.request({ method: r.method, url: r.path, payload: Buffer.from('x'), headers: { 'content-type': 'application/octet-stream' } });
      assert.equal(res.statusCode, 415, `${r.method} ${r.url}: ${res.statusCode}`);
    }
  });

  test('the original scenario: posting a draft cross-site does not post it', async () => {
    const res = await owner.request({ method: 'POST', url: `/v1/organizations/${org}/journal-entries/${ids.entryId}/post`, headers: { origin: 'https://other.cicibyte.com', 'content-type': 'text/plain' }, payload: '' });
    assert.equal(res.statusCode, 403);
    const e = await db.owner.query(`select status from journal_entry where id = $1`, [ids.entryId]);
    assert.equal(e.rows[0].status, 'draft');
  });

  test('same-origin JSON and bodyless requests still work', async () => {
    const ok = await owner.post(`/v1/organizations/${org}/contacts`, { kind: 'customer', name: 'Allowed' });
    assert.equal(ok.statusCode, 201);
    const bodyless = await owner.request({ method: 'POST', url: `/v1/organizations/${org}/contacts/${ids.contactId}/archive` });
    assert.equal(bodyless.statusCode, 200, bodyless.body);
    await owner.request({ method: 'POST', url: `/v1/organizations/${org}/contacts/${ids.contactId}/unarchive` });
  });

  test('percent-encoded /v1 paths are covered by the origin and session hooks (routeOptions.url)', async () => {
    // Oturum kancası: kodlu yolda da kullanıcıyı yükler (yoksa rota 401 döner).
    for (const path of ['/%76%31/me', '/v%31/me', '/%76%31/organizations']) {
      const res = await owner.get(path);
      assert.equal(res.statusCode, 200, `${path}: ${res.statusCode} ${res.body}`);
    }
    // Köken kancası: kodlu yolda yabancı Origin yine 403, düz metin gövde yine 415.
    const before = await snapshot();
    for (const path of [`/%76%31/organizations/${org}/contacts`, `/v1/%6frganizations/${org}/contacts`, `/%76%31/organizations/${org}/journal-entries/${ids.entryId}/post`]) {
      const foreign = await owner.request({ method: 'POST', url: path, payload: { kind: 'customer', name: 'Encoded' }, headers: { origin: 'https://other.cicibyte.com' } });
      assert.equal(foreign.statusCode, 403, `${path}: ${foreign.statusCode} ${foreign.body}`);
      assert.equal(foreign.json().error.code, 'origin_forbidden');
      const plain = await owner.request({ method: 'POST', url: path, payload: '{}', headers: { 'content-type': 'text/plain' } });
      assert.equal(plain.statusCode, 415, `${path}: ${plain.statusCode} ${plain.body}`);
    }
    assert.deepEqual(await snapshot(), before);
  });

  test('auth routes also require the web Origin for state-changing requests', async () => {
    for (const path of ['/auth/sign-in/email', '/auth/sign-up/email', '/auth/request-password-reset', '/auth/reset-password', '/auth/send-verification-email', '/auth/sign-out', '/%61uth/sign-out']) {
      const res = await owner.request({ method: 'POST', url: path, payload: { email: 'owner@origin.test' }, headers: { origin: 'https://other.cicibyte.com' } });
      assert.ok(res.statusCode === 403 || res.statusCode === 404, `${path}: ${res.statusCode} ${res.body}`);
    }
    assert.equal((await owner.get('/v1/me')).statusCode, 200, 'still signed in');
  });
});
