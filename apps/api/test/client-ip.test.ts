// Vekil arkasında gerçek istemci adresi (yayın engeli, DECISIONS K70): yönlendirme başlıklarına yalnız
// yapılandırılmış güvenilir vekilden (TRUST_PROXY = kenar vekilinin adresi) gelen istekte güvenilir.
// CF-Connecting-IP API'de hiçbir koşulda okunmaz; onu yalnız kenar vekili, yalnız tünel ağından gelen
// istekte X-Forwarded-For'a çevirir (infra/prod/nginx.conf).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, PASSWORD, PUBLIC_WEB_URL, signUp, type TestApp } from './helpers/app.ts';

const EDGE = '10.231.10.2';
let db: TestDatabase;
let t: TestApp;

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, { trustProxy: [EDGE] });
  await signUp(t, 'ip-user@x.test');
});

after(async () => {
  await t?.close();
  await db?.close();
});

/** Giriş yapar; oturumun kaydettiği istemci adresini döner. */
async function signInFrom(remoteAddress: string, headers: Record<string, string> = {}): Promise<{ status: number; ip: string | null }> {
  const r = await t.app.inject({
    method: 'POST', url: '/auth/sign-in/email', remoteAddress,
    headers: { origin: PUBLIC_WEB_URL, ...headers },
    payload: { email: 'ip-user@x.test', password: PASSWORD },
  });
  if (r.statusCode !== 200) return { status: r.statusCode, ip: null };
  const s = await db.owner.query(`select ip_address from auth_session order by created_at desc limit 1`);
  return { status: r.statusCode, ip: s.rows[0]?.ip_address ?? null };
}

const failFrom = (remoteAddress: string, headers: Record<string, string>, email: string) => t.app.inject({
  method: 'POST', url: '/auth/sign-in/email', remoteAddress,
  headers: { origin: PUBLIC_WEB_URL, ...headers },
  payload: { email, password: 'definitely the wrong password' },
});

describe('TRUST_PROXY parsing', () => {
  test('only explicit IP addresses and CIDR ranges are accepted', async () => {
    const { parseTrustProxy } = await import('../src/client-ip.ts');
    assert.deepEqual(parseTrustProxy('10.231.10.2'), ['10.231.10.2']);
    assert.deepEqual(parseTrustProxy(' 10.231.10.0/24 , 127.0.0.1 '), ['10.231.10.0/24', '127.0.0.1']);
    assert.deepEqual(parseTrustProxy('::1'), ['::1']);
    for (const bad of ['true', '*', 'all', 'loopback', 'edge.example', '10.0.0.0/33', '10.0.0.300', '', ' , ']) {
      assert.throws(() => parseTrustProxy(bad), /TRUST_PROXY/, bad);
    }
    assert.equal(parseTrustProxy(undefined), undefined);
  });
});

describe('client address behind the edge proxy', () => {
  test('X-Forwarded-For from the trusted proxy is the client address', async () => {
    const r = await signInFrom(EDGE, { 'x-forwarded-for': '198.51.100.7' });
    assert.equal(r.status, 200);
    assert.equal(r.ip, '198.51.100.7');
  });

  test('only the right-most hop is used: a client-supplied chain cannot choose the address', async () => {
    const r = await signInFrom(EDGE, { 'x-forwarded-for': '203.0.113.99, 198.51.100.8' });
    assert.equal(r.ip, '198.51.100.8');
  });

  test('forwarding headers from an untrusted source are ignored', async () => {
    const r = await signInFrom('192.0.2.50', {
      'x-forwarded-for': '198.51.100.9', 'cf-connecting-ip': '198.51.100.10', 'x-real-ip': '198.51.100.11', 'x-accrora-client-ip': '198.51.100.12',
    });
    assert.equal(r.status, 200);
    assert.equal(r.ip, '192.0.2.50');
  });

  test('CF-Connecting-IP is never read by the API, even from the trusted proxy', async () => {
    const r = await signInFrom(EDGE, { 'cf-connecting-ip': '198.51.100.20' });
    assert.equal(r.ip, EDGE);
  });

  test('each real client behind the proxy has its own rate-limit bucket', async () => {
    const a = { 'x-forwarded-for': '198.51.100.30' };
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await failFrom(EDGE, a, `nobody${i}@x.test`)).statusCode);
    assert.equal(codes.at(-1), 429, `client A is throttled: ${codes}`);
    // Aynı vekil, başka istemci: kısıtlanmaz (eskiden tek ortak kovaydı).
    const b = await failFrom(EDGE, { 'x-forwarded-for': '198.51.100.31' }, 'nobody-b@x.test');
    assert.equal(b.statusCode, 401);
  });

  test('rotating spoofed headers from an untrusted source does not reset the bucket', async () => {
    let last = 0;
    for (let i = 0; i < 7; i++) {
      const spoof = `203.0.113.${i + 1}`;
      last = (await failFrom('192.0.2.60', { 'x-forwarded-for': spoof, 'cf-connecting-ip': spoof }, `spoof${i}@x.test`)).statusCode;
    }
    assert.equal(last, 429);
  });

  test('rotating CF-Connecting-IP through the trusted proxy does not reset the bucket', async () => {
    let last = 0;
    for (let i = 0; i < 7; i++) {
      last = (await failFrom(EDGE, { 'x-forwarded-for': '198.51.100.40', 'cf-connecting-ip': `203.0.113.${i + 10}` }, `cf${i}@x.test`)).statusCode;
    }
    assert.equal(last, 429);
  });
});
