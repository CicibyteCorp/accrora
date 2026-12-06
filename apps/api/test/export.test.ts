// Veri dışa aktarma (K121–K123): şirket başına tek ZIP (CSV, tam JSON, ekler, manifest).
// Önce güvenlik: kiracı yalıtımı, rol ve sahip izni, oturum, köken, CSV formülü, ZIP giriş adları, karantina,
// oturuma bağlı kısa ömürlü indirme bileti, hız/boyut sınırı, geçici dosya yok; sonra doğruluk (gidiş-dönüş).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import {
  createOrganization, createTestApp, lastMailTo, PUBLIC_WEB_URL, Session, signUp, tokenFrom, PASSWORD, nextIp, type TestApp,
} from './helpers/app.ts';
import { parseCsv, unzip, type ZipEntry } from './helpers/unzip.ts';
import { EXCLUDED_TENANT_TABLES, EXPORTED_TABLES } from '../src/export.ts';
import { assertSafeEntryName, safeEntryName } from '../src/zip.ts';

/** Belirli işaret baytlarını içeren dosyayı zararlı sayan, istenince ulaşılamaz olan tarayıcı. */
class MarkScanner {
  flagged = new Set<string>();
  down = false;
  async scan(data: Buffer): Promise<{ clean: true } | { clean: false; signature: string }> {
    if (this.down) {
      const { ScannerUnavailableError } = await import('../src/malware.ts');
      throw new ScannerUnavailableError('ECONNREFUSED');
    }
    for (const m of this.flagged) if (data.includes(m)) return { clean: false, signature: 'Test-Signature' };
    return { clean: true };
  }
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const png = (mark: string) => Buffer.concat([PNG, Buffer.from(mark)]);
const FORMULA = '=HYPERLINK("http://evil.test","x")';

let db: TestDatabase;
let t: TestApp;
const scanner = new MarkScanner();
let alice: Session; // A sahibi
let bob: Session; // B sahibi
let carol: Session; // A muhasebecisi
let dan: Session; // A yöneticisi
let eve: Session; // A izleyicisi
let orgA: string;
let orgB: string;
const ids: Record<string, string> = {};

async function join_(owner: Session, org: string, email: string, role: string): Promise<Session> {
  const r = await owner.post(`/v1/organizations/${org}/invitations`, { email, role });
  assert.equal(r.statusCode, 201, r.body);
  const token = tokenFrom(await lastMailTo(t, email));
  const s = await signUp(t, email);
  assert.equal((await s.post('/v1/invitations/accept', { token })).statusCode, 200);
  return s;
}

async function seed(s: Session, org: string, tag: string) {
  const accounts = (await s.post(`/v1/organizations/${org}/accounts/apply-template`, { templateKey: 'simple', confirm: true })).json() as { id: string; subtype: string }[];
  const cash = accounts.find((a) => a.subtype === 'cash_bank')!.id;
  const bank = accounts.find((a) => a.subtype === 'cash_bank' && a.id !== cash)!.id;
  const sales = accounts.find((a) => a.subtype === 'sales')!.id;
  const software = accounts.find((a) => a.subtype === 'software')!.id;
  const e1 = await s.post(`/v1/organizations/${org}/journal-entries`, {
    date: '2026-11-20', description: `${tag} Çiğdem Şık ğüşıöç ${FORMULA}`, post: true,
    lines: [{ accountId: cash, amount: '12345678901234.56' }, { accountId: sales, amount: '-12345678901234.56' }],
  });
  assert.equal(e1.statusCode, 201, e1.body);
  const e2 = await s.post(`/v1/organizations/${org}/journal-entries`, {
    date: '2026-11-21', description: `${tag} draft`,
    lines: [{ accountId: cash, amount: '0.01' }, { accountId: bank, amount: '9.99' }, { accountId: sales, amount: '-10.00' }],
  });
  assert.equal(e2.statusCode, 201, e2.body);
  const contact = (await s.post(`/v1/organizations/${org}/contacts`, { kind: 'vendor', name: FORMULA, notes: `@SUM(1)\n-2+3\n\tx ${tag}` })).json().id;
  const doc = await s.post(`/v1/organizations/${org}/documents`, {
    kind: 'expense', date: '2026-11-20', amount: '5.00', contactId: contact, categoryAccountId: software, paymentAccountId: bank,
  });
  assert.equal(doc.statusCode, 201, doc.body);
  const docId = doc.json().id;
  const a1 = await s.upload(`/v1/organizations/${org}/documents/${docId}/attachments`, png(`${tag}-clean`), '..\\..\\fiş Ş.png');
  assert.equal(a1.statusCode, 201, a1.body);
  const a2 = await s.upload(`/v1/organizations/${org}/documents/${docId}/attachments`, png(`${tag}-later-bad`), 'bad.png');
  assert.equal(a2.statusCode, 201, a2.body);
  const customer = (await s.post(`/v1/organizations/${org}/contacts`, { kind: 'customer', name: `${tag} Müşteri` })).json().id;
  const inv = await s.post(`/v1/organizations/${org}/invoices`, {
    kind: 'sales', contactId: customer, issueDate: '2026-11-20', dueDate: '2026-12-20', lines: [{ accountId: sales, unitPrice: '40.00' }],
  });
  assert.equal(inv.statusCode, 201, inv.body);
  assert.equal((await s.post(`/v1/organizations/${org}/invoices/${inv.json().id}/post`)).statusCode, 200);
  const pay = await s.post(`/v1/organizations/${org}/invoices/${inv.json().id}/payments`, { date: '2026-11-21', amount: '10.00', cashAccountId: cash });
  assert.equal(pay.statusCode, 201, pay.body);
  return { contact, docId, clean: a1.json().id as string, bad: a2.json().id as string, invoice: inv.json().id as string };
}

/** Dışa aktarma ister ve bileti indirir. */
async function exportZip(s: Session, org: string): Promise<{ zip: Buffer; headers: Record<string, unknown> }> {
  const r = await s.post(`/v1/organizations/${org}/export`, {});
  assert.equal(r.statusCode, 201, r.body);
  const d = await s.get(r.json().downloadPath);
  assert.equal(d.statusCode, 200, d.body.slice(0, 300));
  return { zip: d.rawPayload, headers: d.headers };
}

const entry = (entries: ZipEntry[], name: string) => {
  const e = entries.find((x) => x.name === name);
  assert.ok(e, `missing ${name}; have ${entries.map((x) => x.name).join(', ')}`);
  return e;
};
const manifestOf = (entries: ZipEntry[]) => JSON.parse(entry(entries, 'manifest.json').data.toString('utf8'));

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, { scanner, exportLimits: { requestsPerUserHour: 100, requestsPerUserDay: 100, requestsPerOrgDay: 100 } });
  alice = await signUp(t, 'alice@export.test');
  bob = await signUp(t, 'bob@export.test');
  orgA = await createOrganization(alice, 'Org A');
  orgB = await createOrganization(bob, 'Org B');
  carol = await join_(alice, orgA, 'carol@export.test', 'accountant');
  dan = await join_(alice, orgA, 'dan@export.test', 'admin');
  eve = await join_(alice, orgA, 'eve@export.test', 'viewer');
  const a = await seed(alice, orgA, 'A');
  const b = await seed(bob, orgB, 'B');
  Object.assign(ids, { aClean: a.clean, aBad: a.bad, aDoc: a.docId, bContact: b.contact, bDoc: b.docId, bClean: b.clean, bInvoice: b.invoice });
  const members = (await alice.get(`/v1/organizations/${orgA}/members`)).json() as { userId: string; email: string }[];
  for (const m of members) ids[m.email.split('@')[0]!] = m.userId;
  ids.bob = ((await bob.get(`/v1/organizations/${orgB}/members`)).json() as { userId: string }[])[0]!.userId;
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('catalog coverage', () => {
  test('every tenant-scoped table is either exported or explicitly excluded', async () => {
    const r = await db.owner.query<{ name: string }>(`
      select n.nspname || '.' || c.relname as name
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p') and n.nspname in ('public', 'app')
        and (c.relname = 'organization' or exists (
          select 1 from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
            and a.attname in ('tenant_id', 'organization_id')))
      order by 1`);
    const found = r.rows.map((x) => x.name);
    const exported = EXPORTED_TABLES.map((x) => x.table);
    const excluded = Object.keys(EXCLUDED_TENANT_TABLES);
    const unknown = found.filter((n) => !exported.includes(n) && !excluded.includes(n));
    assert.deepEqual(unknown, [], `tenant tables neither exported nor excluded: ${unknown.join(', ')}`);
    const stale = [...exported, ...excluded].filter((n) => !found.includes(n));
    assert.deepEqual(stale, [], `listed tables that are not tenant tables: ${stale.join(', ')}`);
    assert.deepEqual(exported.filter((n) => excluded.includes(n)), [], 'a table cannot be both exported and excluded');
    for (const must of ['public.invitation', 'public.mail_delivery', 'app.support_ticket']) assert.ok(excluded.includes(must), must);
  });
});

describe('permissions', () => {
  test('no session: 401 on status, request and download', async () => {
    const anon = new Session(t, nextIp());
    assert.equal((await anon.get(`/v1/organizations/${orgA}/export`)).statusCode, 401);
    assert.equal((await anon.post(`/v1/organizations/${orgA}/export`, {})).statusCode, 401);
    assert.equal((await anon.get(`/v1/organizations/${orgA}/export/download?ticket=x`)).statusCode, 401);
  });

  test('a non-member gets 404 everywhere (tenant isolation)', async () => {
    assert.equal((await bob.get(`/v1/organizations/${orgA}/export`)).statusCode, 404);
    assert.equal((await bob.post(`/v1/organizations/${orgA}/export`, {})).statusCode, 404);
    assert.equal((await bob.put(`/v1/organizations/${orgA}/export/permissions/${ids.carol}`, { allowed: true })).statusCode, 404);
    const own = await bob.post(`/v1/organizations/${orgB}/export`, {});
    assert.equal(own.statusCode, 201);
    // B'nin bileti A'nın yolunda geçmez.
    const ticket = new URL(own.json().downloadPath, 'http://x').searchParams.get('ticket');
    assert.equal((await bob.get(`/v1/organizations/${orgA}/export/download?ticket=${ticket}`)).statusCode, 404);
  });

  test('owner sees status and the accountant toggle (default off)', async () => {
    const r = await alice.get(`/v1/organizations/${orgA}/export`);
    assert.equal(r.statusCode, 200, r.body);
    const s = r.json();
    assert.equal(s.canExport, true);
    assert.equal(s.owner, true);
    assert.ok(s.estimate.records > 0 && s.estimate.attachments === 2);
    assert.deepEqual(s.accountants.map((a: { userId: string; allowed: boolean }) => [a.userId, a.allowed]), [[ids.carol, false]]);
  });

  test('admin, accountant without grant and viewer cannot export', async () => {
    const owner = await alice.post(`/v1/organizations/${orgA}/export`, {});
    const path = owner.json().downloadPath as string;
    for (const s of [dan, carol, eve]) {
      assert.equal((await s.get(`/v1/organizations/${orgA}/export`)).statusCode, 403);
      const p = await s.post(`/v1/organizations/${orgA}/export`, {});
      assert.equal(p.statusCode, 403);
      assert.equal(p.json().error.code, 'forbidden');
      assert.equal((await s.get(path)).statusCode, 403, 'another user cannot use the owner ticket');
    }
  });

  test('only the owner may change the grant; only accountants can receive it', async () => {
    assert.equal((await dan.put(`/v1/organizations/${orgA}/export/permissions/${ids.carol}`, { allowed: true })).statusCode, 403);
    assert.equal((await carol.put(`/v1/organizations/${orgA}/export/permissions/${ids.carol}`, { allowed: true })).statusCode, 403);
    const viewer = await alice.put(`/v1/organizations/${orgA}/export/permissions/${ids.eve}`, { allowed: true });
    assert.equal(viewer.statusCode, 422);
    assert.equal(viewer.json().error.code, 'export_grant_role');
    assert.equal((await alice.put(`/v1/organizations/${orgA}/export/permissions/${ids.dan}`, { allowed: true })).statusCode, 422);
    assert.equal((await alice.put(`/v1/organizations/${orgA}/export/permissions/${ids.bob}`, { allowed: true })).statusCode, 404);
    assert.equal((await alice.put(`/v1/organizations/${orgA}/export/permissions/${ids.carol}`, { allowed: 'yes' })).statusCode, 400);
  });

  test('accountant with the grant exports (without the audit log); revoking stops it', async () => {
    const g = await alice.put(`/v1/organizations/${orgA}/export/permissions/${ids.carol}`, { allowed: true });
    assert.equal(g.statusCode, 200, g.body);
    const st = await carol.get(`/v1/organizations/${orgA}/export`);
    assert.equal(st.statusCode, 200);
    assert.equal(st.json().owner, false);
    assert.equal(st.json().accountants, undefined, 'only the owner sees the grant list');
    const { zip } = await exportZip(carol, orgA);
    const m = manifestOf(unzip(zip));
    assert.equal(m.exportedBy.role, 'accountant');
    assert.equal(m.tables['public.audit_log'].records, 0);
    assert.equal(m.omitted['public.audit_log'], 'role');
    // İzin varken bile başka kullanıcının biletini kullanamaz.
    const owner = await alice.post(`/v1/organizations/${orgA}/export`, {});
    assert.equal((await carol.get(owner.json().downloadPath)).statusCode, 403);
    // Bilet alındıktan sonra izin geri alınırsa indirme reddedilir.
    const pending = await carol.post(`/v1/organizations/${orgA}/export`, {});
    assert.equal((await alice.put(`/v1/organizations/${orgA}/export/permissions/${ids.carol}`, { allowed: false })).statusCode, 200);
    assert.equal((await carol.get(pending.json().downloadPath)).statusCode, 403);
    assert.equal((await carol.post(`/v1/organizations/${orgA}/export`, {})).statusCode, 403);
  });

  test('a role change away from accountant drops the effect of the grant', async () => {
    await alice.put(`/v1/organizations/${orgA}/export/permissions/${ids.carol}`, { allowed: true });
    assert.equal((await alice.patch(`/v1/organizations/${orgA}/members/${ids.carol}`, { role: 'admin' })).statusCode, 200);
    assert.equal((await carol.post(`/v1/organizations/${orgA}/export`, {})).statusCode, 403);
    assert.equal((await alice.patch(`/v1/organizations/${orgA}/members/${ids.carol}`, { role: 'accountant' })).statusCode, 200);
    await alice.put(`/v1/organizations/${orgA}/export/permissions/${ids.carol}`, { allowed: false });
  });
});

describe('request hardening (K45)', () => {
  const routes = () => [
    { method: 'POST', url: `/v1/organizations/${orgA}/export`, payload: {} },
    { method: 'PUT', url: `/v1/organizations/${orgA}/export/permissions/${ids.carol}`, payload: { allowed: true } },
  ];

  test('missing or foreign Origin is refused before anything happens', async () => {
    for (const r of routes()) {
      for (const origin of [undefined, 'https://evil.test', `${PUBLIC_WEB_URL}.evil.test`, 'null']) {
        const headers: Record<string, string> = { cookie: alice.cookie, 'content-type': 'application/json' };
        if (origin) headers.origin = origin;
        const res = await t.app.inject({ method: r.method as 'POST', url: r.url, headers, payload: JSON.stringify(r.payload) });
        assert.equal(res.statusCode, 403, `${r.method} ${r.url} origin=${origin}`);
        assert.equal(res.json().error.code, 'origin_forbidden');
      }
    }
  });

  test('text/plain bodies are refused (415)', async () => {
    for (const r of routes()) {
      const res = await alice.request({ method: r.method, url: r.url, headers: { 'content-type': 'text/plain' }, payload: JSON.stringify(r.payload) });
      assert.equal(res.statusCode, 415, `${r.method} ${r.url}`);
    }
  });

  test('the download ticket is single-use, bound to the session and the user', async () => {
    const r = await alice.post(`/v1/organizations/${orgA}/export`, {});
    assert.equal(r.statusCode, 201);
    const body = r.json();
    assert.match(body.downloadPath, /^\/v1\/organizations\/[0-9a-f-]{36}\/export\/download\?ticket=[A-Za-z0-9_-]{43}$/);
    assert.ok(Date.parse(body.expiresAt) - Date.now() <= 120_000, 'short-lived');
    // Aynı kullanıcı, başka oturum: reddedilir.
    const other = new Session(t, nextIp());
    assert.equal((await other.post('/auth/sign-in/email', { email: 'alice@export.test', password: PASSWORD })).statusCode, 200);
    assert.equal((await other.get(body.downloadPath)).statusCode, 403);
    // Oturumsuz: 401 (bilet tek başına yetmez).
    assert.equal((await new Session(t, nextIp()).get(body.downloadPath)).statusCode, 401);
    const ok = await alice.get(body.downloadPath);
    assert.equal(ok.statusCode, 200);
    const again = await alice.get(body.downloadPath);
    assert.equal(again.statusCode, 403);
    assert.equal(again.json().error.code, 'export_ticket_invalid');
    assert.equal((await alice.get(`/v1/organizations/${orgA}/export/download?ticket=${'A'.repeat(43)}`)).statusCode, 403);
    assert.equal((await alice.get(`/v1/organizations/${orgA}/export/download`)).statusCode, 403);
  });

  test('download headers: attachment, zip, no-store, nosniff, no CORS, streamed (no content-length)', async () => {
    const { headers } = await exportZip(alice, orgA);
    assert.equal(headers['content-type'], 'application/zip');
    assert.match(String(headers['content-disposition']), /^attachment; filename="accrora-export-[0-9a-f]{8}-\d{8}T\d{6}Z\.zip"$/);
    assert.match(String(headers['cache-control']), /no-store/);
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['access-control-allow-origin'], undefined);
    assert.equal(headers['content-length'], undefined, 'the archive is streamed, not buffered');
  });
});

describe('audit trail', () => {
  test('requests, downloads and permission changes are audited for the tenant', async () => {
    await exportZip(alice, orgA);
    const r = await db.owner.query<{ action: string; actor_user_id: string; metadata: Record<string, unknown> }>(
      `select action, actor_user_id, metadata from audit_log where tenant_id = $1 and action like 'export.%' order by id`, [orgA]);
    const actions = r.rows.map((x) => x.action);
    for (const a of ['export.requested', 'export.downloaded', 'export.permission_changed']) assert.ok(actions.includes(a), a);
    const grant = r.rows.find((x) => x.action === 'export.permission_changed')!;
    assert.equal(grant.actor_user_id, ids.alice);
    assert.equal(grant.metadata.userId, ids.carol);
    assert.ok(r.rows.filter((x) => x.action === 'export.downloaded').every((x) => typeof x.metadata.ticketId === 'string'));
    const leaked = await db.owner.query(`select 1 from audit_log where action like 'export.%' and metadata::text ~ 'ticket=|[A-Za-z0-9_-]{43}'`);
    assert.equal(leaked.rowCount, 0, 'the raw ticket is never written');
    const b = await db.owner.query(`select 1 from audit_log where tenant_id = $1 and action like 'export.%' and actor_user_id <> $2`, [orgB, ids.bob]);
    assert.equal(b.rowCount, 0);
  });
});

describe('archive content', () => {
  let entries: ZipEntry[];
  let manifest: Record<string, any>;
  let zip: Buffer;

  before(async () => {
    zip = (await exportZip(alice, orgA)).zip;
    entries = unzip(zip);
    manifest = manifestOf(entries);
  });

  test('layout: manifest, data.json, one CSV per table, attachments', () => {
    const names = entries.map((e) => e.name);
    assert.ok(names.includes('manifest.json') && names.includes('data.json'));
    for (const tbl of EXPORTED_TABLES) assert.ok(names.includes(`csv/${tbl.file}.csv`), tbl.file);
    assert.equal(manifest.format, 'accrora-export');
    assert.equal(manifest.formatVersion, 1);
    assert.equal(manifest.organization.id, orgA);
    assert.equal(manifest.organization.name, 'Org A');
    assert.equal(manifest.organization.baseCurrency, 'USD');
    assert.ok(!Number.isNaN(Date.parse(manifest.createdAt)));
    assert.equal(manifest.snapshot.isolation, 'repeatable read');
    assert.equal(manifest.snapshot.readOnly, true);
  });

  test('tenant isolation: nothing from another organization', async () => {
    const all = zip.toString('latin1') + entries.map((e) => e.data.toString('utf8')).join('\n');
    for (const id of [orgB, ids.bContact, ids.bDoc, ids.bClean, ids.bInvoice, ids.bob]) assert.ok(!all.includes(id!), `leaked ${id}`);
    const data = JSON.parse(entry(entries, 'data.json').data.toString('utf8'));
    assert.deepEqual(data.tables['public.organization'].map((o: { id: string }) => o.id), [orgA]);
    for (const [name, rows] of Object.entries(data.tables) as [string, Record<string, string | null>[]][]) {
      for (const row of rows) if ('tenant_id' in row) assert.equal(row.tenant_id, orgA, name);
    }
  });

  test('no secrets, sessions, tokens or excluded tables', async () => {
    const text = entries.map((e) => `${e.name}\n${e.data.toString('utf8')}`).join('\n');
    const secrets = await db.owner.query<{ v: string }>(`
      select password as v from auth_account where password is not null
      union all select token from auth_session union all select token_hash from invitation
      union all select secret from auth_two_factor union all select value from auth_verification`);
    assert.ok(secrets.rows.length > 0);
    for (const s of secrets.rows) assert.ok(!text.includes(s.v), 'secret value leaked');
    for (const name of Object.keys(EXCLUDED_TENANT_TABLES)) {
      assert.equal(manifest.tables[name], undefined, name);
      assert.ok(!entries.some((e) => e.name === `csv/${name.split('.')[1]}.csv`), name);
    }
    for (const word of ['auth_session', 'auth_account', 'token_hash', 'support_ticket', 'mail_delivery', 'platform_audit']) {
      assert.ok(!entries.some((e) => e.name.includes(word)), word);
    }
    const audit = parseCsv(entry(entries, 'csv/audit_log.csv').data.toString('utf8'));
    assert.ok(!audit[0]!.includes('ip_address') && !audit[0]!.includes('user_agent'), 'audit log is exported without IP and browser');
  });

  test('manifest lists the SHA-256 of every file and the hashes match', () => {
    const listed = new Map((manifest.files as { path: string; sha256: string; bytes: number }[]).map((f) => [f.path, f]));
    for (const e of entries) {
      if (e.name === 'manifest.json') continue;
      const f = listed.get(e.name);
      assert.ok(f, `manifest misses ${e.name}`);
      assert.equal(f.sha256, createHash('sha256').update(e.data).digest('hex'), e.name);
      assert.equal(f.bytes, e.data.length, e.name);
    }
    assert.equal(listed.size, entries.length - 1);
  });

  test('round trip: per-table counts match the database', async () => {
    const data = JSON.parse(entry(entries, 'data.json').data.toString('utf8'));
    for (const tbl of EXPORTED_TABLES) {
      const [schema, rel] = tbl.table.split('.');
      const where = tbl.table === 'public.organization' ? 'id = $1' : 'tenant_id = $1';
      const r = await db.owner.query<{ n: number }>(`select count(*)::int as n from ${schema}."${rel}" where ${where}`, [orgA]);
      const csv = parseCsv(entry(entries, `csv/${tbl.file}.csv`).data.toString('utf8'));
      // Denetim kaydı dışa aktarma isteğinin kendisini de içerebilir: anlık görüntüde olan kadar.
      if (tbl.table === 'public.audit_log') {
        assert.ok(manifest.tables[tbl.table].records <= r.rows[0]!.n);
      } else {
        assert.equal(manifest.tables[tbl.table].records, r.rows[0]!.n, tbl.table);
      }
      assert.equal(csv.length - 1, manifest.tables[tbl.table].records, `${tbl.table} csv`);
      assert.equal(data.tables[tbl.table].length, manifest.tables[tbl.table].records, `${tbl.table} json`);
      assert.deepEqual(csv[0], manifest.tables[tbl.table].columns.map((c: { name: string }) => c.name));
    }
  });

  test('amounts are lossless decimal strings; journal balances per entry and in total', async () => {
    const data = JSON.parse(entry(entries, 'data.json').data.toString('utf8'));
    const lines = data.tables['public.journal_line'] as Record<string, string>[];
    assert.ok(lines.length >= 5);
    for (const l of lines) assert.match(l.amount_minor!, /^-?\d+$/);
    assert.ok(lines.some((l) => l.amount_minor === '1234567890123456'), 'beyond 2^53 kept exactly');
    const per = new Map<string, bigint>();
    let debit = 0n;
    let credit = 0n;
    for (const l of lines) {
      const v = BigInt(l.amount_minor!);
      per.set(l.entry_id!, (per.get(l.entry_id!) ?? 0n) + v);
      if (v > 0n) debit += v; else credit -= v;
    }
    for (const [e, sum] of per) assert.equal(sum, 0n, `entry ${e} unbalanced`);
    assert.equal(debit, credit);
    const db_ = await db.owner.query<{ d: string; c: string }>(
      `select coalesce(sum(amount_minor) filter (where amount_minor > 0), 0)::text as d, coalesce(-sum(amount_minor) filter (where amount_minor < 0), 0)::text as c from journal_line where tenant_id = $1`, [orgA]);
    assert.equal(debit.toString(), db_.rows[0]!.d);
    assert.equal(credit.toString(), db_.rows[0]!.c);
    assert.deepEqual(manifest.checks.journal, { entries: per.size, lines: lines.length, debitMinor: debit.toString(), creditMinor: credit.toString(), balanced: true });
    // CSV'de tutar sütunu kaçışsız ve tam.
    const csv = parseCsv(entry(entries, 'csv/journal_line.csv').data.toString('utf8'));
    const col = csv[0]!.indexOf('amount_minor');
    assert.ok(csv.slice(1).some((r) => r[col] === '-1234567890123456'));
  });

  test('CSV: UTF-8 BOM, Turkish letters intact, formulas neutralized (K43); JSON keeps the raw text', () => {
    const raw = entry(entries, 'csv/contact.csv').data;
    assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    const contacts = parseCsv(raw.toString('utf8'));
    const nameCol = contacts[0]!.indexOf('name');
    const notesCol = contacts[0]!.indexOf('notes');
    const vendor = contacts.find((r) => r[nameCol]!.includes('HYPERLINK'))!;
    assert.equal(vendor[nameCol], `'${FORMULA}`);
    assert.equal(vendor[notesCol], `'@SUM(1)\n'-2+3\n\tx A`, 'K43: formula characters escaped on every line; a tab only at the cell start');
    for (const file of entries.filter((e) => e.name.startsWith('csv/'))) {
      for (const row of parseCsv(file.data.toString('utf8')).slice(1)) {
        for (const cell of row) for (const line of cell.split(/\r\n|\r|\n/)) {
          if (/^-?\d+(\.\d+)?$/.test(line)) continue;
          assert.ok(!/^[ \t]*[=+\-@]/.test(line), `${file.name}: unescaped formula ${JSON.stringify(cell)}`);
        }
      }
    }
    const journal = entry(entries, 'csv/journal_entry.csv').data.toString('utf8');
    assert.ok(journal.includes('Çiğdem Şık ğüşıöç'));
    const data = JSON.parse(entry(entries, 'data.json').data.toString('utf8'));
    assert.ok(data.tables['public.contact'].some((c: { name: string }) => c.name === FORMULA));
  });

  test('ZIP entry names are safe and attachment names sanitized', () => {
    for (const e of entries) {
      assert.doesNotThrow(() => assertSafeEntryName(e.name), e.name);
      assert.ok(!e.name.startsWith('/') && !e.name.includes('\\') && !e.name.split('/').some((s) => s === '..' || s === '.' || s === ''), e.name);
      assert.ok(!/[\u0000-\u001f\u007f:*?"<>|]/.test(e.name), e.name);
    }
    const att = entries.filter((e) => e.name.startsWith('attachments/'));
    assert.ok(att.some((e) => e.name.startsWith(`attachments/${ids.aClean}-`) && e.name.endsWith('.png')));
  });
});

describe('attachments and scanning', () => {
  test('only scanned-clean attachments are included; infected and unscanned are listed as skipped', async () => {
    scanner.flagged.add('A-later-bad');
    try {
      const entries = unzip((await exportZip(alice, orgA)).zip);
      const m = manifestOf(entries);
      const names = entries.map((e) => e.name);
      assert.ok(names.some((n) => n.startsWith(`attachments/${ids.aClean}-`)));
      assert.ok(!names.some((n) => n.includes(ids.aBad!)), 'flagged attachment is not in the archive');
      assert.deepEqual(m.attachments.skipped.map((s: { id: string; reason: string }) => [s.id, s.reason]), [[ids.aBad, 'quarantined']]);
      assert.equal(m.attachments.included, 1);
      const clean = entries.find((e) => e.name.startsWith(`attachments/${ids.aClean}-`))!;
      const row = await db.owner.query<{ sha256: string }>('select sha256 from attachment where id = $1', [ids.aClean]);
      assert.equal(createHash('sha256').update(clean.data).digest('hex'), row.rows[0]!.sha256);
    } finally {
      scanner.flagged.clear();
    }
    scanner.down = true;
    try {
      const entries = unzip((await exportZip(alice, orgA)).zip);
      const m = manifestOf(entries);
      assert.ok(!entries.some((e) => e.name.startsWith('attachments/')));
      assert.deepEqual(m.attachments.skipped.map((s: { reason: string }) => s.reason).sort(), ['unscanned', 'unscanned']);
    } finally {
      scanner.down = false;
    }
  });

  test('a file whose bytes changed on disk is skipped (integrity), names with dots are sanitized', async () => {
    const r = await db.owner.query<{ storage_key: string }>('select storage_key from attachment where id = $1', [ids.aClean]);
    const id = randomUUID();
    const key = `${orgA}/${randomUUID()}`;
    const body = png('A-dots');
    await mkdir(join(t.attachmentsDir, orgA), { recursive: true });
    await writeFile(join(t.attachmentsDir, key), body);
    await db.owner.query(
      `insert into attachment (id, tenant_id, document_id, storage_key, display_name, content_type, size_bytes, sha256)
       values ($1, $2, $3, $4, $5, 'image/png', $6, $7)`,
      [id, orgA, ids.aDoc, key, '.. ..png', body.length, createHash('sha256').update(body).digest('hex')]);
    const original = join(t.attachmentsDir, r.rows[0]!.storage_key);
    const { readFile } = await import('node:fs/promises');
    const saved = await readFile(original);
    await writeFile(original, png('tampered'));
    try {
      const entries = unzip((await exportZip(alice, orgA)).zip);
      const m = manifestOf(entries);
      assert.ok(m.attachments.skipped.some((s: { id: string; reason: string }) => s.id === ids.aClean && s.reason === 'integrity'));
      const dotted = entries.find((e) => e.name.startsWith(`attachments/${id}-`));
      assert.ok(dotted, 'dotted name included');
      assert.doesNotThrow(() => assertSafeEntryName(dotted.name));
    } finally {
      await writeFile(original, saved);
    }
  });
});

describe('company logo (K150, K152)', () => {
  const uploadLogo = (s: Session, body: Buffer) =>
    s.request({ method: 'POST', url: `/v1/organizations/${orgA}/logo`, payload: body, headers: { 'content-type': 'application/octet-stream' } });
  const logoEntries = (entries: ZipEntry[]) => entries.filter((e) => e.name.startsWith('logo/'));
  const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  let first: { id: string; body: Buffer };

  test('without a logo the manifest says null and the archive has no logo entry', async () => {
    const entries = unzip((await exportZip(alice, orgA)).zip);
    assert.deepEqual(logoEntries(entries), []);
    assert.equal(manifestOf(entries).logo, null);
  });

  test('the active logo is exported as logo/<sanitized name>.<ext> with sha256, media type and size in the manifest', async () => {
    const body = png('A-logo-1');
    const r = await uploadLogo(alice, body);
    assert.equal(r.statusCode, 201, r.body);
    first = { id: r.json().id, body };
    const entries = unzip((await exportZip(alice, orgA)).zip);
    const logos = logoEntries(entries);
    assert.deepEqual(logos.map((e) => e.name), ['logo/Org A.png']);
    assert.doesNotThrow(() => assertSafeEntryName(logos[0]!.name));
    assert.ok(logos[0]!.data.equals(body), 'logo bytes are copied unchanged');
    const row = await db.owner.query<{ sha256: string; size_bytes: number }>('select sha256, size_bytes from organization_logo where id = $1', [first.id]);
    assert.equal(sha(logos[0]!.data), row.rows[0]!.sha256);
    const m = manifestOf(entries);
    assert.deepEqual(m.logo, { id: first.id, path: 'logo/Org A.png', contentType: 'image/png', bytes: body.length, sha256: sha(body) });
    assert.deepEqual(m.files.find((f: { path: string }) => f.path === 'logo/Org A.png'), { path: 'logo/Org A.png', bytes: body.length, sha256: sha(body) });
    assert.equal(m.formatVersion, 1, 'a new optional manifest field and archive path keep format version 1');
  });

  test('the logo is rescanned like attachments (K123): infected or unscanned logos are left out and listed', async () => {
    scanner.flagged.add('A-logo-1');
    try {
      const entries = unzip((await exportZip(alice, orgA)).zip);
      assert.deepEqual(logoEntries(entries), []);
      const m = manifestOf(entries);
      assert.equal(m.logo.id, first.id);
      assert.equal(m.logo.skipped, 'quarantined');
      assert.equal(m.logo.path, undefined);
    } finally {
      scanner.flagged.clear();
    }
    scanner.down = true;
    try {
      const entries = unzip((await exportZip(alice, orgA)).zip);
      assert.deepEqual(logoEntries(entries), []);
      assert.equal(manifestOf(entries).logo.skipped, 'unscanned');
    } finally {
      scanner.down = false;
    }
  });

  test('a logo whose stored bytes changed is skipped (integrity)', async () => {
    const r = await db.owner.query<{ storage_key: string }>('select storage_key from organization_logo where id = $1', [first.id]);
    const file = join(t.attachmentsDir, r.rows[0]!.storage_key);
    const { readFile } = await import('node:fs/promises');
    const saved = await readFile(file);
    await writeFile(file, png('A-logo-tampered'));
    try {
      const entries = unzip((await exportZip(alice, orgA)).zip);
      assert.deepEqual(logoEntries(entries), []);
      assert.equal(manifestOf(entries).logo.skipped, 'integrity');
    } finally {
      await writeFile(file, saved);
    }
  });

  test('a replaced or removed (soft-hidden) logo is not exported', async () => {
    const body2 = png('A-logo-2');
    const r = await uploadLogo(alice, body2);
    assert.equal(r.statusCode, 201, r.body);
    let entries = unzip((await exportZip(alice, orgA)).zip);
    assert.deepEqual(logoEntries(entries).map((e) => sha(e.data)), [sha(body2)], 'only the active logo');
    assert.ok(!entries.some((e) => e.data.includes(Buffer.from('A-logo-1'))), 'the replaced logo is nowhere in the archive');
    assert.equal(manifestOf(entries).logo.id, r.json().id);
    assert.equal((await alice.request({ method: 'DELETE', url: `/v1/organizations/${orgA}/logo` })).statusCode, 200);
    entries = unzip((await exportZip(alice, orgA)).zip);
    assert.deepEqual(logoEntries(entries), []);
    assert.ok(!entries.some((e) => e.data.includes(Buffer.from('A-logo-2'))), 'the removed logo is nowhere in the archive');
    assert.equal(manifestOf(entries).logo, null, 'removed logos are not recorded in the manifest');
    // Kaldırılan logo kaydı ve dosyası yerinde kalır (K150: yumuşak kaldırma).
    const rows = await db.owner.query<{ n: number }>('select count(*)::int as n from organization_logo where tenant_id = $1', [orgA]);
    assert.equal(rows.rows[0]!.n, 2);
    // Sonraki testler için yeniden etkin logo.
    assert.equal((await uploadLogo(alice, png('A-logo-3'))).statusCode, 201);
  });

  test('a non-member or a member without export rights never gets the logo through export', async () => {
    assert.equal((await bob.post(`/v1/organizations/${orgA}/export`, {})).statusCode, 404);
    for (const s of [dan, eve]) assert.equal((await s.post(`/v1/organizations/${orgA}/export`, {})).statusCode, 403);
    const own = unzip((await exportZip(bob, orgB)).zip);
    assert.deepEqual(logoEntries(own), []);
    assert.equal(manifestOf(own).logo, null);
    assert.ok(!own.some((e) => e.data.includes(Buffer.from('A-logo-'))));
  });
});

describe('zip entry name rules (unit)', () => {
  test('unsafe names are rejected', () => {
    for (const bad of ['../x', 'a/../b', '/etc/passwd', 'a\\b', 'C:/x', 'c:x', 'a//b', './a', 'a/', '', 'a\u0000b', 'a\nb']) {
      assert.throws(() => assertSafeEntryName(bad), new RegExp(''), JSON.stringify(bad));
    }
    assert.doesNotThrow(() => assertSafeEntryName('attachments/x-fiş Ş.png'));
  });
  test('display names become single safe segments', () => {
    for (const raw of ['..', '../../etc/passwd', 'a\\b.png', 'C:evil.png', ' . ', 'x\u202e.png', 'a:b*?"<>|.pdf']) {
      const s = safeEntryName(raw);
      assert.ok(s.length > 0 && s.length <= 120, raw);
      assert.ok(!/[\\/:*?"<>|\u0000-\u001f\u202e]/.test(s), `${raw} -> ${s}`);
      assert.ok(s !== '.' && s !== '..' && !s.startsWith('.'), `${raw} -> ${s}`);
    }
    assert.equal(safeEntryName('fiş Ş.png'), 'fiş Ş.png');
  });
});

describe('limits', () => {
  test('rate limit per user and per organization, size cap, short ticket lifetime', async () => {
    // Kovalar veritabanında: bu uygulama yeni kullanıcı ve organizasyonla çalışır (önceki testlerin sayaçları karışmaz).
    const low = await createTestApp(db, { exportLimits: { requestsPerUserHour: 2, requestsPerUserDay: 50, requestsPerOrgDay: 3, ticketTtlSeconds: 1 } });
    try {
      const a = await signUp(low, 'rl-owner@export.test');
      const org = await createOrganization(a, 'RL Org');
      const r0 = await a.post(`/v1/organizations/${org}/invitations`, { email: 'rl-acc@export.test', role: 'accountant' });
      assert.equal(r0.statusCode, 201);
      const tokenMail = await lastMailTo(low, 'rl-acc@export.test');
      const c = await signUp(low, 'rl-acc@export.test');
      assert.equal((await c.post('/v1/invitations/accept', { token: tokenFrom(tokenMail) })).statusCode, 200);
      const accId = ((await a.get(`/v1/organizations/${org}/members`)).json() as { userId: string; role: string }[]).find((m) => m.role === 'accountant')!.userId;
      assert.equal((await a.put(`/v1/organizations/${org}/export/permissions/${accId}`, { allowed: true })).statusCode, 200);
      const first = await a.post(`/v1/organizations/${org}/export`, {});
      assert.equal(first.statusCode, 201, first.body);
      await new Promise((r) => setTimeout(r, 1200));
      const late = await a.get(first.json().downloadPath);
      assert.equal(late.statusCode, 403, 'expired ticket');
      assert.equal((await a.post(`/v1/organizations/${org}/export`, {})).statusCode, 201);
      const third = await a.post(`/v1/organizations/${org}/export`, {});
      assert.equal(third.statusCode, 429, 'per-user hourly limit');
      assert.equal(third.json().error.code, 'rate_limited');
      assert.equal((await c.post(`/v1/organizations/${org}/export`, {})).statusCode, 201);
      const orgLimit = await c.post(`/v1/organizations/${org}/export`, {});
      assert.equal(orgLimit.statusCode, 429, 'per-organization daily limit');
    } finally {
      await low.close();
    }
    const tiny = await createTestApp(db, { exportLimits: { maxBytes: 1000, requestsPerUserHour: 1000, requestsPerUserDay: 1000, requestsPerOrgDay: 1000 } });
    try {
      const a = new Session(tiny, nextIp());
      assert.equal((await a.post('/auth/sign-in/email', { email: 'alice@export.test', password: PASSWORD })).statusCode, 200);
      const r = await a.post(`/v1/organizations/${orgA}/export`, {});
      assert.equal(r.statusCode, 413);
      assert.equal(r.json().error.code, 'export_too_large');
    } finally {
      await tiny.close();
    }
  });

  test('no temporary file is left behind', async () => {
    const before_ = new Set(await readdir(tmpdir()));
    await exportZip(alice, orgA);
    const added = (await readdir(tmpdir())).filter((f) => !before_.has(f) && !/^accrora-(attachments|quarantine)-/.test(f));
    assert.deepEqual(added, []);
  });
});


