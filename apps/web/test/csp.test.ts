// Web uygulamasının sıkı CSP'si (DECISIONS K73): betikler yalnız istek başına üretilen nonce ile ('strict-dynamic'),
// satır içi betik ve eval yok, çerçeveleme yok. Gerçek tarayıcıda çalıştığını Playwright kanıtlar (apps/e2e/tests/security.spec.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const load = () => import('../lib/csp.ts');

function directives(csp: string): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const part of csp.split(';').map((p) => p.trim()).filter(Boolean)) {
    const [name, ...values] = part.split(/\s+/);
    m.set(name!, values);
  }
  return m;
}

test('scripts run only with the per-request nonce; no inline script, no eval', async () => {
  const { contentSecurityPolicy } = await load();
  const d = directives(contentSecurityPolicy({ nonce: 'abc123', https: false, dev: false }));
  assert.deepEqual(d.get('script-src')?.sort(), ["'nonce-abc123'", "'self'", "'strict-dynamic'"].sort());
  for (const [name, values] of d) {
    if (name.startsWith('script-src')) {
      assert.ok(!values.includes("'unsafe-inline'"), name);
      assert.ok(!values.includes("'unsafe-eval'"), name);
    }
  }
  assert.deepEqual(d.get('default-src'), ["'self'"]);
  assert.deepEqual(d.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(d.get('object-src'), ["'none'"]);
  assert.deepEqual(d.get('base-uri'), ["'none'"]);
  assert.deepEqual(d.get('form-action'), ["'self'"]);
  assert.deepEqual(d.get('connect-src'), ["'self'"]);
  assert.ok(!d.has('upgrade-insecure-requests'));
});

test('https sites also upgrade insecure requests; development alone may allow eval for the dev server', async () => {
  const { contentSecurityPolicy } = await load();
  assert.ok(directives(contentSecurityPolicy({ nonce: 'n', https: true, dev: false })).has('upgrade-insecure-requests'));
  assert.ok(directives(contentSecurityPolicy({ nonce: 'n', https: false, dev: true })).get('script-src')!.includes("'unsafe-eval'"));
});

test('nonces are random, at least 128 bits, base64', async () => {
  const { createNonce } = await load();
  const a = createNonce();
  const b = createNonce();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9+/]+=*$/);
  assert.ok(Buffer.from(a, 'base64').length >= 16);
});

test('security headers: no framing, nosniff, referrer policy; HSTS only on https', async () => {
  const { securityHeaders } = await load();
  const plain = securityHeaders({ https: false });
  assert.equal(plain['X-Frame-Options'], 'DENY');
  assert.equal(plain['X-Content-Type-Options'], 'nosniff');
  assert.equal(plain['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(plain['Strict-Transport-Security'], undefined);
  const secure = securityHeaders({ https: true });
  assert.match(secure['Strict-Transport-Security'] ?? '', /max-age=(\d{8,})/);
});
