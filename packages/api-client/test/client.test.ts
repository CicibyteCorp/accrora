import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, createClient } from '../src/index.ts';

type Seen = { url: string; init: RequestInit };

function fakeFetch(status: number, body: unknown, seen: Seen[] = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), init: init ?? {} });
    return new Response(body === undefined ? '' : JSON.stringify(body), { status });
  }) as typeof fetch;
}

const orgId = '7c4f6b2e-9a51-4d3e-8f60-2b1a9c8d7e6f';

test('sends JSON with cookies and validates the response', async () => {
  const seen: Seen[] = [];
  const org = { id: orgId, displayName: 'Acme', legalName: null, baseCurrency: 'USD', locale: 'en', timezone: 'UTC', country: null, countryPackId: null, countryPackVersion: null, address: null, logoId: null, role: 'owner' };
  const client = createClient({ baseUrl: '/api', fetch: fakeFetch(200, org, seen) });
  const result = await client.createOrganization({ displayName: 'Acme', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' });
  assert.deepEqual(result, org);
  assert.equal(seen[0]?.url, '/api/v1/organizations');
  assert.equal(seen[0]?.init.method, 'POST');
  assert.equal(seen[0]?.init.credentials, 'include');
  assert.equal(JSON.parse(String(seen[0]?.init.body)).displayName, 'Acme');
});

test('encodes path parameters', async () => {
  const seen: Seen[] = [];
  const client = createClient({ baseUrl: '', fetch: fakeFetch(200, [], seen) });
  await client.listMembers('../x?y');
  assert.equal(seen[0]?.url, '/v1/organizations/..%2Fx%3Fy/members');
});

test('turns an error body into ApiError', async () => {
  const client = createClient({ baseUrl: '', fetch: fakeFetch(404, { error: { code: 'not_found', message: 'nope' } }) });
  await assert.rejects(client.getOrganization(orgId), (e: unknown) =>
    e instanceof ApiError && e.status === 404 && e.code === 'not_found');
});

test('rejects a response that does not match the contract', async () => {
  const client = createClient({ baseUrl: '', fetch: fakeFetch(200, { status: 'maybe' }) });
  await assert.rejects(client.health(), (e: unknown) => e instanceof ApiError && e.code === 'invalid_response');
});

test('rejects a non-JSON error page', async () => {
  const client = createClient({
    baseUrl: '',
    fetch: (async () => new Response('<html>bad gateway</html>', { status: 502 })) as typeof fetch,
  });
  await assert.rejects(client.health(), (e: unknown) => e instanceof ApiError && e.status === 502);
});

test('the contract accepts only currencies the accounting core supports', async () => {
  const { CreateOrganizationBody } = await import('../src/contract.ts');
  const { supportedCurrencies } = await import('@accrora/core');
  const base = { displayName: 'A', locale: 'en', timezone: 'UTC' } as const;
  for (const c of supportedCurrencies) assert.ok(CreateOrganizationBody.safeParse({ ...base, baseCurrency: c }).success, c);
  for (const c of ['XXX', 'usd', 'US']) assert.equal(CreateOrganizationBody.safeParse({ ...base, baseCurrency: c }).success, false, c);
});

test('ledger amounts are sent and validated as strings, never numbers', async () => {
  const { JournalLineInput } = await import('../src/contract.ts');
  assert.ok(JournalLineInput.safeParse({ accountId: orgId, amount: '-12.50' }).success);
  assert.equal(JournalLineInput.safeParse({ accountId: orgId, amount: -12.5 }).success, false);
  assert.equal(JournalLineInput.safeParse({ accountId: orgId, amount: '1e3' }).success, false);
  const seen: Seen[] = [];
  const client = createClient({ baseUrl: '', fetch: fakeFetch(200, { baseCurrency: 'USD', requireApproval: false, lockedThrough: '2026-01-31', fiscalYearStartMonth: 1 }, seen) });
  await client.setLockDate(orgId, '2026-01-31');
  assert.equal(seen[0]?.init.method, 'PUT');
  assert.deepEqual(JSON.parse(String(seen[0]?.init.body)), { lockedThrough: '2026-01-31' });
});

test('the contract bounds amount digits and dates', async () => {
  const { Amount, IsoDate } = await import('../src/contract.ts');
  assert.ok(Amount.safeParse('999999999999999.99').success);
  assert.equal(Amount.safeParse('9999999999999999.00').success, false);
  assert.ok(IsoDate.safeParse('2026-11-28').success);
  for (const d of ['0000-01-01', '1899-12-31', '2201-01-01']) assert.equal(IsoDate.safeParse(d).success, false, d);
});

test('an organization from an older API without the address field reads as address null (K147)', async () => {
  const old = { id: orgId, displayName: 'Old', legalName: null, baseCurrency: 'USD', locale: 'en', timezone: 'Europe/Kiev', country: null, countryPackId: null, countryPackVersion: null, role: 'viewer' };
  const client = createClient({ baseUrl: '', fetch: fakeFetch(200, old) });
  const o = await client.getOrganization(orgId);
  assert.equal(o.address, null);
  assert.equal(o.logoId, null);
  assert.equal(o.timezone, 'Europe/Kiev');
});
