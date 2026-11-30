// Dışa aktarma, bağımsız inceleme bulguları (K123 eki): havuz kilitlenmesi, eşzamanlılık yarışı, günlükte bilet,
// nginx ara belleği, geri basınç ve takılan istemci. Kilitlenme olursa dosya asılı kalmasın diye her bekleme sınırlıdır.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createOrganization, createTestApp, nextIp, PASSWORD, Session, signUp, type TestApp } from './helpers/app.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const within = <T>(p: Promise<T>, ms: number): Promise<T | 'timeout'> => Promise.race([p, sleep(ms).then(() => 'timeout' as const)]);
const slow = { delay: 0, async scan(_: Buffer): Promise<{ clean: true }> { if (this.delay) await sleep(this.delay); return { clean: true }; } };

let db: TestDatabase;
let t: TestApp;
let alice: Session;
let bob: Session;
let orgA = '';
let orgB = '';

async function seedFiles(s: Session, org: string, files: Buffer[]) {
  const acc = (await s.post(`/v1/organizations/${org}/accounts/apply-template`, { templateKey: 'simple', confirm: true })).json() as { id: string; subtype: string }[];
  const bank = acc.find((a) => a.subtype === 'cash_bank')!.id;
  const software = acc.find((a) => a.subtype === 'software')!.id;
  const doc = await s.post(`/v1/organizations/${org}/documents`, { kind: 'expense', date: '2026-11-20', amount: '5.00', categoryAccountId: software, paymentAccountId: bank });
  assert.equal(doc.statusCode, 201, doc.body);
  for (const [i, f] of files.entries()) {
    const r = await s.upload(`/v1/organizations/${org}/documents/${doc.json().id}/attachments`, f, `f-${i}.png`);
    assert.equal(r.statusCode, 201, r.body);
  }
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, {
    scanner: slow, captureLogs: true,
    exportLimits: { requestsPerUserHour: 500, requestsPerUserDay: 500, requestsPerOrgDay: 500, ticketTtlSeconds: 120, idleTimeoutSeconds: 3 },
  });
  alice = await signUp(t, 'alice@review.test');
  bob = await signUp(t, 'bob@review.test');
  orgA = await createOrganization(alice, 'Alice Co');
  orgB = await createOrganization(bob, 'Bob Co');
  await seedFiles(alice, orgA, Array.from({ length: 7 }, () => Buffer.concat([PNG, randomBytes(7 * 1024 * 1024)])));
});

after(async () => {
  setTimeout(() => process.exit(1), 15_000).unref();
  await within((async () => { await t?.close(); await db?.close(); })(), 12_000);
});

// Dışa aktarma havuzunun açık işlemleri. Test rolü başka oturumların durumunu göremez (pg_stat_activity'de
// "insufficient privilege"); açık işlem pg_locks'taki virtualxid kilidinden anlaşılır.
const openExportTx = async () => (await db.owner.query<{ n: number }>(
  `select count(distinct a.pid)::int n from pg_stat_activity a join pg_locks l on l.pid = a.pid and l.locktype = 'virtualxid'
   where a.datname = current_database() and a.application_name = 'accrora-api-export'`)).rows[0]!.n;

describe('review findings', () => {
  test('2) parallel downloads of one organization: exactly one 200', async () => {
    const paths: string[] = [];
    for (let i = 0; i < 5; i++) paths.push((await alice.post(`/v1/organizations/${orgA}/export`, {})).json().downloadPath);
    slow.delay = 300;
    try {
      const r = await within(Promise.all(paths.map((p) => alice.get(p))), 60_000);
      assert.notEqual(r, 'timeout');
      if (r !== 'timeout') {
        const codes = r.map((x) => x.statusCode);
        assert.equal(codes.filter((c) => c === 200).length, 1, codes.join(' '));
        assert.ok(codes.every((c) => c === 200 || c === 429), codes.join(' '));
      }
    } finally {
      slow.delay = 0;
    }
    // Yuva bırakıldı: sonraki indirme yine geçer.
    const again = await alice.post(`/v1/organizations/${orgA}/export`, {});
    assert.equal((await alice.get(again.json().downloadPath)).statusCode, 200);
  });

  test('3) the download ticket never appears in the logs', async () => {
    const r = await alice.post(`/v1/organizations/${orgA}/export`, {});
    const ticket = new URL(r.json().downloadPath, 'http://x').searchParams.get('ticket')!;
    assert.equal((await alice.get(r.json().downloadPath)).statusCode, 200);
    const text = t.logs.join('\n');
    assert.ok(text.includes('/export/download?ticket=[redacted]'), 'the redacted URL is logged');
    assert.ok(!text.includes(ticket), 'raw ticket leaked into the log');
  });

  test('4) download disables proxy buffering (no temp file at the edge); nginx honours it', async () => {
    const r = await alice.post(`/v1/organizations/${orgA}/export`, {});
    const d = await alice.get(r.json().downloadPath);
    assert.equal(d.headers['x-accel-buffering'], 'no');
    const conf = await readFile(new URL('../../../infra/prod/nginx.conf', import.meta.url), 'utf8');
    assert.ok(!/proxy_ignore_headers[^;]*X-Accel-Buffering/i.test(conf), 'nginx must not ignore X-Accel-Buffering');
  });

  test('5) a client that stops reading: memory stays bounded, the snapshot stays open, then idle limit aborts and releases', async () => {
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (t.app.server.address() as { port: number }).port;
    const path = (await alice.post(`/v1/organizations/${orgA}/export`, {})).json().downloadPath as string;
    const mem0 = process.memoryUsage().arrayBuffers;
    const sock = connect(port, '127.0.0.1');
    sock.on('error', () => {});
    sock.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nCookie: ${alice.cookie}\r\n\r\n`);
    sock.pause();
    await sleep(1500);
    const grown = (process.memoryUsage().arrayBuffers - mem0) / 1048576;
    const open = await openExportTx();
    assert.ok(grown < 25, `buffered ${grown.toFixed(1)} MB in process memory while the client was paused`);
    assert.equal(open, 1, `the export is still waiting for the client (backpressure), not finished in memory`);
    // Boşta kalma sınırı (3 sn): akış kesilir, işlem geri alınır, yuva bırakılır.
    await sleep(4500);
    assert.equal(await openExportTx(), 0, 'no transaction held after the idle limit');
    sock.destroy();
    const next = await alice.post(`/v1/organizations/${orgA}/export`, {});
    assert.equal((await within(alice.get(next.json().downloadPath), 30_000) as { statusCode: number }).statusCode, 200, 'slot released');
  });
});

// Kilitlenme testi en sonda ve kendi uygulamasıyla: süre sınırı aşılırsa askıdaki işlemler sonlandırılır,
// uygulama kapatılır; makine asla asılı kalmaz (koşu ayrıca --test-timeout ve --test-force-exit ile).
describe('review finding 1 (isolated app)', () => {
  test('1) 25 parallel export requests finish and an unrelated user is served meanwhile (no pool deadlock)', async () => {
    const t1 = await createTestApp(db, { exportLimits: { requestsPerUserHour: 500, requestsPerUserDay: 500, requestsPerOrgDay: 500 } });
    let hung = false;
    try {
      const a = new Session(t1, nextIp());
      assert.equal((await a.post('/auth/sign-in/email', { email: 'alice@review.test', password: PASSWORD })).statusCode, 200);
      const b = new Session(t1, nextIp());
      assert.equal((await b.post('/auth/sign-in/email', { email: 'bob@review.test', password: PASSWORD })).statusCode, 200);
      const all = within(Promise.all(Array.from({ length: 25 }, () => a.post(`/v1/organizations/${orgA}/export`, {}))), 15_000);
      const other = await within(b.get(`/v1/organizations/${orgB}/export`), 8_000);
      const done = await all;
      hung = done === 'timeout' || other === 'timeout';
      assert.notEqual(done, 'timeout', '25 parallel requests must answer');
      assert.notEqual(other, 'timeout', 'an unrelated user must be served');
      if (done !== 'timeout') for (const r of done) assert.ok([201, 429].includes(r.statusCode), String(r.statusCode));
      if (other !== 'timeout') assert.equal(other.statusCode, 200);
    } finally {
      if (hung) {
        // Askıdaki işlemleri sonlandır: bekleyen istekler hata alır, havuz boşalır.
        await db.owner.query(`select pg_terminate_backend(pid) from pg_stat_activity
          where datname = current_database() and application_name like 'accrora-api%' and xact_start is not null`).catch(() => {});
      }
      await within(t1.close(), 10_000);
    }
  });
});
