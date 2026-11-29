// Üretim yığını: web, sunucu tarafında API'ye (giriş yöntemleri, K86) konteyner adıyla ulaşmalı; varsayılan
// 127.0.0.1 üretimde web konteynerinin kendisidir ve Google düğmesi sessizce kaybolur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../../../', import.meta.url);

test('the production web service is told where the API is', async () => {
  const compose = await readFile(new URL('infra/prod/compose.yaml', root), 'utf8');
  const web = compose.split(/^ {2}web:$/m)[1]?.split(/^ {2}[a-z]+:$/m)[0] ?? '';
  assert.match(web, /^ {6}ACCRORA_API_ORIGIN: http:\/\/accrora-prod-api:8061$/m);
});

test('the production install fails when the web container cannot ask the API for sign-in methods', async () => {
  const up = await readFile(new URL('infra/prod/up.sh', root), 'utf8');
  assert.match(up, /docker exec accrora-prod-web node -e .*ACCRORA_API_ORIGIN.*\/v1\/auth\/providers/);
});
