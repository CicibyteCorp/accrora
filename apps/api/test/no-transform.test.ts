// Ara katman dönüşümü yok (DECISIONS K84): Cloudflare bölgesinde e-posta gizleme açık; yanıtı yeniden yazıp nonce'suz
// betik ekleyebilir. Her API yanıtı `Cache-Control: no-transform` taşır; var olan değer (ör. `private, no-store`) korunur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.ts';
import { MemoryMailer } from '../src/mail.ts';
import { UnconfiguredScanner } from '../src/malware.ts';

const options = {
  databaseUrl: 'postgres://nobody@127.0.0.1:1/none',
  mailer: new MemoryMailer(),
  publicWebUrl: 'https://web.accrora.test',
  authSecret: 'test-secret-that-is-long-enough-0123456789',
  attachmentsDir: '/tmp/accrora-nt-unused',
  quarantineDir: '/tmp/accrora-nt-quarantine-unused',
  scanner: new UnconfiguredScanner(),
};

test('every API response carries Cache-Control: no-transform (JSON, errors, auth routes)', async () => {
  const app = await buildApp(options);
  try {
    for (const url of ['/v1/health', '/nope', '/auth/ok']) {
      const r = await app.inject({ method: 'GET', url });
      assert.match(String(r.headers['cache-control'] ?? ''), /\bno-transform\b/, `${url} ${r.statusCode}`);
    }
  } finally {
    await app.close();
  }
});

test('no-transform is appended to an existing Cache-Control value, never duplicated', async () => {
  const { withNoTransform } = await import('../src/http.ts');
  assert.equal(withNoTransform(undefined), 'no-transform');
  assert.equal(withNoTransform(''), 'no-transform');
  assert.equal(withNoTransform('private, no-store'), 'private, no-store, no-transform');
  assert.equal(withNoTransform('private, no-store, no-transform'), 'private, no-store, no-transform');
  assert.equal(withNoTransform('No-Transform'), 'No-Transform');
});
