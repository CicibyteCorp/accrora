import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HealthResponse } from '@accrora/api-client/contract';
import { buildApp } from '../src/app.ts';

test('health endpoint answers with the contract shape', async () => {
  const app = await buildApp();
  const response = await app.inject({ method: 'GET', url: '/v1/health' });
  assert.equal(response.statusCode, 200);
  assert.ok(HealthResponse.safeParse(response.json()).success);
  await app.close();
});

test('unknown routes answer with the error shape', async () => {
  const app = await buildApp();
  const response = await app.inject({ method: 'GET', url: '/v1/nope' });
  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.json(), { error: { code: 'not_found', message: 'not found' } });
  await app.close();
});

test('security headers are set', async () => {
  const app = await buildApp();
  const response = await app.inject({ method: 'GET', url: '/v1/health' });
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  await app.close();
});
