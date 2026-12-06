// Şirket logosu (K150): PNG, JPEG veya WebP, en çok 1 MiB, SVG yok; tür içerikten; ClamAV yolu (K74); yalnız sahip/yönetici
// yükler ve kaldırır; yalnız üyeler alır (sabit Content-Type, nosniff, sandbox CSP, no-store); kaldırma yumuşaktır
// (dosya ve kayıt kalır); köken kuralı (K45) ve kiracı yalıtımı (RLS).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join as pathJoin } from 'node:path';
import { Organization } from '@accrora/api-client/contract';
import { asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, EICAR, lastMailTo, Session, signUp, tokenFrom, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let admin: Session;
let accountant: Session;
let member: Session;
let viewer: Session;
let outsider: Session;
let org: string;
let otherOrg: string;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAOklEQVR42u3OMQ0AAAgDsB14xArycUE4mlRAU9OvREhISEhISEhISEhISEhISEhISEhISEhISEjozgKg52tq1F6H/gAAAABJRU5ErkJggg==', 'base64');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0'), Buffer.alloc(64, 1)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(32, 2)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const logoUrl = (id = org) => `/v1/organizations/${id}/logo`;

async function join(email: string, role: string): Promise<Session> {
  const r = await owner.post(`/v1/organizations/${org}/invitations`, { email, role });
  assert.equal(r.statusCode, 201, r.body);
  const token = tokenFrom(await lastMailTo(t, email));
  const s = await signUp(t, email);
  assert.equal((await s.post('/v1/invitations/accept', { token })).statusCode, 200);
  return s;
}

function upload(s: Session, body: Buffer, id = org, headers: Record<string, string> = {}) {
  return s.request({ method: 'POST', url: logoUrl(id), payload: body, headers: { 'content-type': 'application/octet-stream', ...headers } });
}

async function storedFiles(): Promise<string[]> {
  const dirs = await readdir(t.attachmentsDir).catch(() => [] as string[]);
  const out: string[] = [];
  for (const d of dirs) for (const f of await readdir(pathJoin(t.attachmentsDir, d))) out.push(`${d}/${f}`);
  return out;
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@logo.test');
  org = (await owner.post('/v1/organizations', { displayName: 'Logo Co', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id;
  admin = await join('admin@logo.test', 'admin');
  accountant = await join('accountant@logo.test', 'accountant');
  member = await join('member@logo.test', 'member');
  viewer = await join('viewer@logo.test', 'viewer');
  outsider = await signUp(t, 'outsider@logo-other.test');
  otherOrg = (await outsider.post('/v1/organizations', { displayName: 'Other', baseCurrency: 'EUR', locale: 'en', timezone: 'UTC' })).json().id;
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('upload: only owner and admin', () => {
  test('without a logo the organization says logoId null and the logo is 404', async () => {
    const o = Organization.parse((await member.get(`/v1/organizations/${org}`)).json()) as Organization & { logoId?: unknown };
    assert.equal(o.logoId, null);
    assert.equal((await member.get(logoUrl())).statusCode, 404);
  });

  test('accountant, member and viewer get 403 before the body is read; outsiders 404; anonymous 401', async () => {
    const huge = Buffer.alloc(2 * 1024 * 1024, 1);
    for (const s of [accountant, member, viewer]) assert.equal((await upload(s, huge)).statusCode, 403);
    assert.equal((await upload(outsider, PNG)).statusCode, 404);
    const anon = new Session(t, '10.9.9.9');
    assert.equal((await upload(anon, PNG)).statusCode, 401);
    assert.equal(t.scanner.scanned, 0, 'refused uploads never reach the scanner');
  });

  test('the owner uploads a PNG: scanned, stored, audited; the organization now carries the logo id', async () => {
    const before = t.scanner.scanned;
    const r = await upload(owner, PNG);
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(t.scanner.scanned, before + 1);
    const body = r.json() as { id: string; contentType: string; size: number };
    assert.equal(body.contentType, 'image/png');
    assert.equal(body.size, PNG.length);
    const o = Organization.parse((await viewer.get(`/v1/organizations/${org}`)).json()) as Organization & { logoId?: unknown };
    assert.equal(o.logoId, body.id);
    // Organizasyon listesi (kiracı bağlamı olmadan) de logoyu bilir; başka kiracının logosu listede görünmez.
    const list = (await member.get('/v1/organizations')).json() as { id: string; logoId: string | null }[];
    assert.equal(list.find((x) => x.id === org)?.logoId, body.id);
    const theirs = (await outsider.get('/v1/organizations')).json() as { id: string; logoId: string | null }[];
    assert.deepEqual(theirs.map((x) => x.logoId), [null]);
    const audit = (await owner.get(`/v1/organizations/${org}/audit`)).json() as { action: string }[];
    assert.ok(audit.some((a) => a.action === 'organization.logo_changed'));
  });

  test('admin may replace it with JPEG or WebP; the previous logo is hidden, its file kept', async () => {
    const filesBefore = (await storedFiles()).length;
    assert.equal((await upload(admin, JPEG)).statusCode, 201);
    assert.equal((await upload(admin, WEBP)).statusCode, 201);
    assert.equal((await storedFiles()).length, filesBefore + 2);
    const rows = (await db.owner.query(`select content_type, removed_at from organization_logo where tenant_id = $1 order by created_at`, [org])).rows;
    assert.deepEqual(rows.map((x) => [x.content_type, x.removed_at === null]), [['image/png', false], ['image/jpeg', false], ['image/webp', true]]);
    const g = await member.get(logoUrl());
    assert.equal(g.headers['content-type'], 'image/webp');
  });

  test('content is checked: SVG, PDF, HTML, GIF and empty files are refused; the declared type is ignored', async () => {
    for (const [body, code] of [
      [SVG, 415], [Buffer.from('%PDF-1.7\n'), 415], [Buffer.from('<!doctype html><p>x'), 415], [Buffer.from('GIF89a\x01\0\x01\0'), 415],
    ] as const) {
      const r = await upload(owner, body);
      assert.equal(r.statusCode, code, `${body.subarray(0, 8).toString()} ${r.body}`);
    }
    assert.equal((await upload(owner, Buffer.alloc(0))).statusCode, 400);
    // Görüntü türüyle bildirilen gövde de yalnız octet-stream olarak kabul edilir.
    assert.equal((await upload(owner, PNG, org, { 'content-type': 'image/png' })).statusCode, 415);
    assert.equal((await upload(owner, SVG, org, { 'content-type': 'image/svg+xml' })).statusCode, 415);
  });

  test('more than 1 MiB is refused with 413', async () => {
    const big = Buffer.concat([PNG.subarray(0, 8), Buffer.alloc(1024 * 1024, 7)]);
    assert.equal((await upload(owner, big)).statusCode, 413);
    const exact = Buffer.concat([PNG.subarray(0, 8), Buffer.alloc(1024 * 1024 - 8, 7)]);
    assert.equal((await upload(owner, exact)).statusCode, 201);
  });

  test('malware is quarantined (422) and the logo does not change; an unreachable scanner refuses (503)', async () => {
    const current = (Organization.parse((await owner.get(`/v1/organizations/${org}`)).json()) as Organization & { logoId?: string }).logoId;
    const infected = Buffer.concat([PNG.subarray(0, 8), Buffer.from(EICAR)]);
    const r = await upload(owner, infected);
    assert.equal(r.statusCode, 422);
    assert.equal(r.json().error.code, 'malware_detected');
    assert.ok((await readdir(t.quarantineDir)).length > 0);
    const after = (Organization.parse((await owner.get(`/v1/organizations/${org}`)).json()) as Organization & { logoId?: string }).logoId;
    assert.equal(after, current);
    t.scanner.down = true;
    try {
      assert.equal((await upload(owner, PNG)).statusCode, 503);
    } finally {
      t.scanner.down = false;
    }
  });

  test('origin rule: cross-origin or originless upload and removal are refused', async () => {
    for (const origin of ['http://evil.test', 'null']) {
      assert.equal((await upload(owner, PNG, org, { origin })).statusCode, 403, origin);
      assert.equal((await owner.request({ method: 'DELETE', url: logoUrl(), headers: { origin } })).statusCode, 403, origin);
    }
  });
});

describe('serving: members only, fixed type, no sniffing, no caching', () => {
  test('every member gets the bytes with safe headers', async () => {
    assert.equal((await upload(owner, PNG)).statusCode, 201);
    for (const s of [owner, admin, accountant, member, viewer]) {
      const r = await s.get(logoUrl());
      assert.equal(r.statusCode, 200);
      assert.equal(r.headers['content-type'], 'image/png');
      assert.equal(r.headers['x-content-type-options'], 'nosniff');
      assert.match(String(r.headers['cache-control']), /no-store/);
      assert.match(String(r.headers['content-security-policy']), /sandbox/);
      assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin');
      assert.ok(Buffer.from(r.rawPayload).equals(PNG));
    }
  });

  test('non-members and anonymous visitors cannot fetch it; another tenant id does not leak it', async () => {
    assert.equal((await outsider.get(logoUrl())).statusCode, 404);
    assert.equal((await new Session(t, '10.9.9.8').get(logoUrl())).statusCode, 401);
    assert.equal((await owner.get(logoUrl(otherOrg))).statusCode, 404);
    assert.equal((await owner.get('/v1/organizations/not-a-uuid/logo')).statusCode, 404);
  });

  test('a tampered stored file is not served', async () => {
    const [row] = (await db.owner.query(`select storage_key from organization_logo where tenant_id = $1 and removed_at is null`, [org])).rows;
    const { writeFile } = await import('node:fs/promises');
    await writeFile(pathJoin(t.attachmentsDir, row.storage_key), Buffer.from('<svg/>'));
    assert.equal((await member.get(logoUrl())).statusCode, 409);
    assert.equal((await upload(owner, PNG)).statusCode, 201);
  });
});

describe('removal is soft', () => {
  test('accountant, member, viewer cannot remove; outsiders 404', async () => {
    for (const s of [accountant, member, viewer]) assert.equal((await s.delete(logoUrl())).statusCode, 403);
    assert.equal((await outsider.delete(logoUrl())).statusCode, 404);
  });

  test('the owner removes the logo: hidden everywhere, the record and the file stay; audited', async () => {
    const files = (await storedFiles()).length;
    const rowsBefore = (await db.owner.query(`select count(*)::int as n from organization_logo where tenant_id = $1`, [org])).rows[0].n;
    const r = await owner.delete(logoUrl());
    assert.equal(r.statusCode, 200, r.body);
    assert.equal((await member.get(logoUrl())).statusCode, 404);
    const o = Organization.parse((await member.get(`/v1/organizations/${org}`)).json()) as Organization & { logoId?: unknown };
    assert.equal(o.logoId, null);
    assert.equal((await storedFiles()).length, files);
    assert.equal((await db.owner.query(`select count(*)::int as n from organization_logo where tenant_id = $1`, [org])).rows[0].n, rowsBefore);
    const audit = (await owner.get(`/v1/organizations/${org}/audit`)).json() as { action: string }[];
    assert.ok(audit.some((a) => a.action === 'organization.logo_removed'));
    // Logo yokken kaldırmak 404.
    assert.equal((await owner.delete(logoUrl())).statusCode, 404);
  });
});

describe('database rules', () => {
  test('the app role cannot delete logo rows, change their file, or read another tenant', async () => {
    const ownerId = (await db.owner.query(`select created_by from organization where id = $1`, [org])).rows[0].created_by as string;
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: org }, (c) => c.query(`delete from organization_logo where tenant_id = $1`, [org])), /permission denied/);
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: org }, (c) => c.query(`update organization_logo set storage_key = storage_key where tenant_id = $1`, [org])), /permission denied/);
    const seen = await asApp(db.app, { userId: ownerId, tenantId: org }, async (c) => (await c.query(`select count(*)::int as n from organization_logo where tenant_id = $1`, [otherOrg])).rows[0].n);
    assert.equal(seen, 0);
  });

  test('a removed logo cannot be brought back by an update; at most one visible logo per organization', async () => {
    await assert.rejects(db.owner.query(`update organization_logo set removed_at = null where tenant_id = $1 and removed_at is not null`, [org]));
    const active = `insert into organization_logo (tenant_id, storage_key, content_type, size_bytes, sha256) values ($1::uuid, $1::text || '/' || gen_random_uuid()::text, 'image/png', 1, repeat('a', 64))`;
    await db.owner.query(active, [org]);
    await assert.rejects(db.owner.query(active, [org]), /organization_logo_one_active/);
    await assert.rejects(db.owner.query(`insert into organization_logo (tenant_id, storage_key, content_type, size_bytes, sha256, removed_at) values ($1::uuid, $1::text || '/' || gen_random_uuid()::text, 'image/svg+xml', 1, repeat('a', 64), now())`, [org]));
    await assert.rejects(db.owner.query(`insert into organization_logo (tenant_id, storage_key, content_type, size_bytes, sha256, removed_at) values ($1::uuid, $1::text || '/' || gen_random_uuid()::text, 'image/png', 1048577, repeat('a', 64), now())`, [org]));
  });
});
