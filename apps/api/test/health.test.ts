import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HealthResponse } from '@accrora/api-client/contract';
import { buildApp } from '../src/app.ts';
import { MemoryMailer } from '../src/mail.ts';
import { UnconfiguredScanner } from '../src/malware.ts';

// Veritabanı gerekmez: havuz ilk sorguya kadar bağlanmaz.
const options = {
  databaseUrl: 'postgres://nobody@127.0.0.1:1/none',
  mailer: new MemoryMailer(),
  publicWebUrl: 'http://web.accrora.test',
  authSecret: 'test-secret-that-is-long-enough-0123456789',
  attachmentsDir: '/tmp/accrora-health-unused',
  quarantineDir: '/tmp/accrora-health-quarantine-unused',
  scanner: new UnconfiguredScanner(),
};

test('health endpoint answers with the contract shape', async () => {
  const app = await buildApp(options);
  const response = await app.inject({ method: 'GET', url: '/v1/health' });
  assert.equal(response.statusCode, 200);
  assert.ok(HealthResponse.safeParse(response.json()).success);
  await app.close();
});

test('unknown routes answer with the error shape', async () => {
  const app = await buildApp(options);
  const response = await app.inject({ method: 'GET', url: '/nope' });
  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.json(), { error: { code: 'not_found', message: 'not found' } });
  await app.close();
});

test('security headers are set', async () => {
  const app = await buildApp(options);
  const response = await app.inject({ method: 'GET', url: '/v1/health' });
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  await app.close();
});
