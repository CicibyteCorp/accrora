// İçe aktarma çekirdeği (K134–K139): yükle → sütun eşleme → önizleme → hatalı satırlar → onay → uygula → geri al.
// Önce güvenlik: rol matrisi, kiracı yalıtımı (başka organizasyonun parti kimliği dahil), köken, denetim kaydı,
// hız sınırı, tarama yolu ve metin denetimi, formül kaçışı, bozuk CSV; sonra doğruluk (kodlama, ayırıcı, tırnak,
// çatışma kuralı, hep ya da hiç, tekrar engeli, geri alma, saklama).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, EICAR, lastMailTo, PUBLIC_WEB_URL, Session, signUp, tokenFrom, type TestApp } from './helpers/app.ts';
import { parseCsv, unzip } from './helpers/unzip.ts';

let db: TestDatabase;
let t: TestApp;
let alice: Session; // A sahibi
let dan: Session; // A yöneticisi
let carol: Session; // A muhasebecisi
let mike: Session; // A üyesi
let eve: Session; // A izleyicisi
let bob: Session; // B sahibi
let orgA: string;
let orgB: string;

const LIMITS = { maxBytes: 64 * 1024, maxRows: 50, uploadsPerUserHour: 1000, uploadsPerOrgDay: 1000, ttlSeconds: 600 };

async function member(owner: Session, org: string, email: string, role: string): Promise<Session> {
  const r = await owner.post(`/v1/organizations/${org}/invitations`, { email, role });
  assert.equal(r.statusCode, 201, r.body);
  const token = tokenFrom(await lastMailTo(t, email));
  const s = await signUp(t, email);
  assert.equal((await s.post('/v1/invitations/accept', { token })).statusCode, 200);
  return s;
}

async function newOrg(s: Session, name: string): Promise<string> {
  const r = await s.post('/v1/organizations', { displayName: name, baseCurrency: 'USD', locale: 'en', timezone: 'UTC' });
  assert.equal(r.statusCode, 201, r.body);
  return r.json().id;
}

const imports = (org: string) => `/v1/organizations/${org}/imports`;
const csv = (text: string) => Buffer.from(text, 'utf8');
let seq = 0;
/** Her çağrıda içeriği farklı (tekrar engeline takılmasın) hesap planı dosyası. */
function accountsCsv(extra = ''): Buffer {
  seq++;
  return csv(`code,name,type\n9${String(seq).padStart(3, '0')}1,Test ${seq} cash,asset\n9${String(seq).padStart(3, '0')}2,Test ${seq} fees,expense\n${extra}`);
}
const ACCOUNT_MAP = { code: 0, name: 1, type: 2 };

async function upload(s: Session, org: string, kind: 'accounts' | 'contacts', body: Buffer, name = 'plan.csv') {
  return s.upload(`${imports(org)}?kind=${kind}`, body, name);
}

async function staged(s: Session, org: string, kind: 'accounts' | 'contacts', body: Buffer): Promise<string> {
  const r = await upload(s, org, kind, body);
  assert.equal(r.statusCode, 201, r.body);
  return r.json().id;
}

async function auditActions(s: Session, org: string): Promise<string[]> {
  const r = await s.get(`/v1/organizations/${org}/audit`);
  assert.equal(r.statusCode, 200, r.body);
  return (r.json() as { action: string }[]).map((x) => x.action);
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, { importLimits: LIMITS });
  alice = await signUp(t, 'alice@import.test');
  bob = await signUp(t, 'bob@import.test');
  orgA = await newOrg(alice, 'Import A');
  orgB = await newOrg(bob, 'Import B');
  dan = await member(alice, orgA, 'dan@import.test', 'admin');
  carol = await member(alice, orgA, 'carol@import.test', 'accountant');
  mike = await member(alice, orgA, 'mike@import.test', 'member');
  eve = await member(alice, orgA, 'eve@import.test', 'viewer');
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('import security', () => {
  test('only owner and admin may import; accountant, member and viewer get 403, a non-member 404', async () => {
    assert.equal((await upload(alice, orgA, 'accounts', accountsCsv())).statusCode, 201);
    const byAdmin = await upload(dan, orgA, 'accounts', accountsCsv());
    assert.equal(byAdmin.statusCode, 201, byAdmin.body);
    const id = byAdmin.json().id;
    for (const s of [carol, mike, eve]) {
      const u = await upload(s, orgA, 'accounts', accountsCsv());
      assert.equal(u.statusCode, 403, u.body);
      assert.equal(u.json().error.code, 'forbidden');
      assert.equal((await s.get(imports(orgA))).statusCode, 403);
      assert.equal((await s.get(`${imports(orgA)}/${id}`)).statusCode, 403);
      assert.equal((await s.post(`${imports(orgA)}/${id}/preview`, { mapping: ACCOUNT_MAP })).statusCode, 403);
      assert.equal((await s.post(`${imports(orgA)}/${id}/apply`, { mapping: ACCOUNT_MAP, confirm: true })).statusCode, 403);
      assert.equal((await s.post(`${imports(orgA)}/${id}/undo`, {})).statusCode, 403);
    }
    assert.equal((await upload(bob, orgA, 'accounts', accountsCsv())).statusCode, 404);
    assert.equal((await bob.get(imports(orgA))).statusCode, 404);
  });

  test('a batch id from another organization is not found, through either path', async () => {
    const id = await staged(alice, orgA, 'accounts', accountsCsv());
    for (const path of [`${imports(orgB)}/${id}`]) {
      assert.equal((await bob.get(path)).statusCode, 404);
      assert.equal((await bob.post(`${path}/preview`, { mapping: ACCOUNT_MAP })).statusCode, 404);
      assert.equal((await bob.post(`${path}/apply`, { mapping: ACCOUNT_MAP, confirm: true })).statusCode, 404);
      assert.equal((await bob.post(`${path}/undo`, {})).statusCode, 404);
    }
    assert.equal((await bob.get(`${imports(orgA)}/${id}`)).statusCode, 404);
    const listB = await bob.get(imports(orgB));
    assert.equal(listB.statusCode, 200);
    assert.ok(!(listB.json() as { id: string }[]).some((b) => b.id === id));
    // Alice'in B'de üyeliği yok; kendi partisini B yolundan da göremez.
    assert.equal((await alice.get(`${imports(orgB)}/${id}`)).statusCode, 404);
    assert.equal((await alice.get('/v1/organizations/not-a-uuid/imports')).statusCode, 404);
    assert.equal((await alice.get(`${imports(orgA)}/not-a-uuid`)).statusCode, 404);
  });

  test('origin rules: missing or foreign Origin is 403; the upload must be octet-stream and the steps JSON', async () => {
    const body = accountsCsv();
    const bare = await t.app.inject({
      method: 'POST', url: `${imports(orgA)}?kind=accounts`, payload: body, remoteAddress: alice.ip,
      headers: { cookie: alice.cookie, 'content-type': 'application/octet-stream' },
    });
    assert.equal(bare.statusCode, 403);
    assert.equal(bare.json().error.code, 'origin_forbidden');
    const foreign = await alice.request({ method: 'POST', url: `${imports(orgA)}?kind=accounts`, payload: body,
      headers: { origin: 'https://evil.example', 'content-type': 'application/octet-stream' } });
    assert.equal(foreign.statusCode, 403);
    const asJson = await alice.request({ method: 'POST', url: `${imports(orgA)}?kind=accounts`, payload: { csv: 'x' } });
    assert.equal(asJson.statusCode, 415);
    const id = await staged(alice, orgA, 'accounts', accountsCsv());
    const plain = await alice.request({ method: 'POST', url: `${imports(orgA)}/${id}/preview`, payload: 'mapping',
      headers: { 'content-type': 'text/plain' } });
    assert.equal(plain.statusCode, 415);
    const foreignApply = await alice.request({ method: 'POST', url: `${imports(orgA)}/${id}/apply`,
      payload: { mapping: ACCOUNT_MAP, confirm: true }, headers: { origin: 'https://evil.example' } });
    assert.equal(foreignApply.statusCode, 403);
    assert.equal((await alice.get(`${imports(orgA)}/${id}`)).json().status, 'staged');
    const noSession = await t.app.inject({ method: 'GET', url: imports(orgA), headers: { origin: PUBLIC_WEB_URL } });
    assert.equal(noSession.statusCode, 401);
  });

  test('start, apply and undo each leave one audit entry without file content', async () => {
    const id = await staged(alice, orgA, 'accounts', accountsCsv());
    const ap = await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: ACCOUNT_MAP, confirm: true });
    assert.equal(ap.statusCode, 200, ap.body);
    const un = await alice.post(`${imports(orgA)}/${id}/undo`, {});
    assert.equal(un.statusCode, 200, un.body);
    const r = await alice.get(`/v1/organizations/${orgA}/audit`);
    const mine = (r.json() as { action: string; targetId: string | null; metadata: Record<string, unknown> }[])
      .filter((e) => e.targetId === id);
    assert.deepEqual(mine.map((e) => e.action).sort(), ['import.applied', 'import.started', 'import.undone']);
    const started = mine.find((e) => e.action === 'import.started')!;
    assert.equal(started.metadata.kind, 'accounts');
    assert.match(String(started.metadata.sha256), /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(mine).includes('cash'), 'no row content in the audit log');
  });

  test('uploads are rate limited per user', async () => {
    const lt = await createTestApp(db, { importLimits: { ...LIMITS, uploadsPerUserHour: 2 } });
    try {
      // Yeni kullanıcı: kovası önceki testlerin yüklemeleriyle dolu olmasın.
      const s = await signUp(lt, 'rate@import.test');
      const org = await newOrg(s, 'Import rate');
      assert.equal((await upload(s, org, 'accounts', accountsCsv())).statusCode, 201);
      assert.equal((await upload(s, org, 'accounts', accountsCsv())).statusCode, 201);
      const third = await upload(s, org, 'accounts', accountsCsv());
      assert.equal(third.statusCode, 429, third.body);
      assert.equal(third.json().error.code, 'rate_limited');
    } finally {
      await lt.close();
    }
  });

  test('every upload goes through the malware scanner; infected or unscannable files are refused and not staged', async () => {
    const before = t.scanner.scanned;
    await staged(alice, orgA, 'accounts', accountsCsv());
    assert.equal(t.scanner.scanned, before + 1, 'the CSV was scanned');
    const listBefore = (await alice.get(imports(orgA))).json().length;
    const bad = await upload(alice, orgA, 'accounts', csv(`code,name,type\n1,${EICAR},asset\n`));
    assert.equal(bad.statusCode, 422, bad.body);
    assert.equal(bad.json().error.code, 'malware_detected');
    t.scanner.down = true;
    try {
      const down = await upload(alice, orgA, 'accounts', accountsCsv());
      assert.equal(down.statusCode, 503);
      assert.equal(down.json().error.code, 'scanner_unavailable');
    } finally {
      t.scanner.down = false;
    }
    assert.equal((await alice.get(imports(orgA))).json().length, listBefore, 'nothing staged');
    assert.ok((await auditActions(alice, orgA)).includes('attachment.quarantined'));
  });

  test('the file must be text: binary, NUL, UTF-16 and oversize files are refused', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    for (const body of [png, csv('code,name,type\n1,a\u0000b,asset\n'), Buffer.from('﻿code,name\n1,a\n', 'utf16le'),
      Buffer.from('%PDF-1.4\n1 0 obj\n')]) {
      const r = await upload(alice, orgA, 'accounts', body);
      assert.equal(r.statusCode, 415, r.body);
      assert.equal(r.json().error.code, 'not_text');
    }
    const big = await upload(alice, orgA, 'accounts', csv(`code,name,type\n${'1,x,asset\n'.repeat(7000)}`));
    assert.equal(big.statusCode, 413);
    assert.equal(big.json().error.code, 'file_too_large');
    const rows = Array.from({ length: LIMITS.maxRows + 1 }, (_, i) => `${i},n${i},asset`).join('\n');
    const many = await upload(alice, orgA, 'accounts', csv(`code,name,type\n${rows}\n`));
    assert.equal(many.statusCode, 413);
    assert.equal(many.json().error.code, 'too_many_rows');
    const empty = await upload(alice, orgA, 'accounts', csv(''));
    assert.equal(empty.statusCode, 400);
    const headerOnly = await upload(alice, orgA, 'accounts', csv('code,name,type\n'));
    assert.equal(headerOnly.statusCode, 400);
    assert.equal(headerOnly.json().error.code, 'csv_no_rows');
    assert.equal((await upload(alice, orgA, 'ledger' as 'accounts', accountsCsv())).statusCode, 400);
  });

  test('malformed CSV: unterminated quote, very long line and mixed delimiters are reported clearly', async () => {
    const open = await upload(alice, orgA, 'accounts', csv('code,name,type\n1,"never closed,asset\n2,b,asset\n'));
    assert.equal(open.statusCode, 400, open.body);
    assert.equal(open.json().error.code, 'csv_unterminated_quote');
    const long = await upload(alice, orgA, 'accounts', csv(`code,name,type\n1,${'x'.repeat(40_000)},asset\n`));
    assert.equal(long.statusCode, 400, long.body);
    assert.equal(long.json().error.code, 'csv_line_too_long');
    const mixed = await upload(alice, orgA, 'accounts', csv('code;name;type\n7001;Mixed one;asset\n7002,Mixed two,asset\n7003;Mixed three;asset\n'));
    assert.equal(mixed.statusCode, 201, mixed.body);
    assert.equal(mixed.json().delimiter, ';');
    const id = mixed.json().id;
    const p = await alice.post(`${imports(orgA)}/${id}/preview`, { mapping: ACCOUNT_MAP });
    assert.equal(p.statusCode, 200, p.body);
    assert.deepEqual(p.json().errors.map((e: { row: number; reason: string }) => [e.row, e.reason]), [[3, 'column_count']]);
    const ap = await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: ACCOUNT_MAP, confirm: true });
    assert.equal(ap.statusCode, 422);
    assert.equal(ap.json().error.code, 'import_has_errors');
    const codes = ((await alice.get(`/v1/organizations/${orgA}/accounts`)).json() as { code: string }[]).map((a) => a.code);
    assert.ok(!codes.includes('7001') && !codes.includes('7003'), 'all or nothing');
  });

  test('formula cells are stored as data and neutralised when exported again', async () => {
    const evil = ['=HYPERLINK("http://evil.test","x")', '+1+2', '-3+4', '@SUM(1)', '\tTAB', '\rCR'];
    const lines = evil.map((name, i) => `customer,"${name.replace(/"/g, '""')}",f${i}@x.test,`).join('\n');
    const id = await staged(alice, orgA, 'contacts', csv(`kind,name,email,tax\n${lines}\n`));
    const ap = await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: { kind: 0, name: 1, email: 2, taxId: 3 }, confirm: true });
    assert.equal(ap.statusCode, 200, ap.body);
    const contacts = (await alice.get(`/v1/organizations/${orgA}/contacts`)).json() as { name: string }[];
    for (const name of evil) assert.ok(contacts.some((c) => c.name === name.trim() || c.name === name), `stored: ${JSON.stringify(name)}`);
    const r = await alice.post(`/v1/organizations/${orgA}/export`, {});
    assert.equal(r.statusCode, 201, r.body);
    const d = await alice.get(r.json().downloadPath);
    const file = unzip(d.rawPayload).find((e) => e.name === 'csv/contact.csv')!;
    const rows = parseCsv(file.data.toString('utf8').replace(/^﻿/, ''));
    const nameCol = rows[0]!.indexOf('name');
    for (const row of rows.slice(1)) assert.doesNotMatch(row[nameCol]!, /^[=+\-@\t\r]/, `escaped: ${JSON.stringify(row[nameCol])}`);
  });
});

describe('import parsing and rules', () => {
  test('UTF-8 with BOM, Windows-1254, semicolon and tab delimiters, quoted fields', async () => {
    const bom = await upload(alice, orgA, 'contacts', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), csv('Tür;Ad;E-posta;VKN\nmüşteri;"Çiğdem; Şık ""A.Ş.""";c@x.test;111\n')]));
    assert.equal(bom.statusCode, 201, bom.body);
    assert.equal(bom.json().encoding, 'utf-8');
    assert.equal(bom.json().delimiter, ';');
    assert.deepEqual(bom.json().headers, ['Tür', 'Ad', 'E-posta', 'VKN']);
    assert.deepEqual(bom.json().sample[0], ['müşteri', 'Çiğdem; Şık "A.Ş."', 'c@x.test', '111']);
    assert.deepEqual(bom.json().suggestedMapping, { kind: 0, name: 1, email: 2, taxId: 3 });
    // Windows-1254: Ğ=0xD0, ğ=0xF0, İ=0xDD, ı=0xFD, Ş=0xDE, ş=0xFE
    const cp = Buffer.from([...Buffer.from('kind\tname\nvendor\t'), 0xd0, 0xfd, 0xfe, 0x20, 0xdd, 0xf0, 0xde, 0x0a]);
    const w = await upload(alice, orgA, 'contacts', cp);
    assert.equal(w.statusCode, 201, w.body);
    assert.equal(w.json().encoding, 'windows-1254');
    assert.equal(w.json().delimiter, '\t');
    assert.deepEqual(w.json().sample[0], ['vendor', 'Ğış İğŞ']);
    const multi = await upload(alice, orgA, 'contacts', csv('kind,name\r\ncustomer,"two\r\nlines"\r\ncustomer,plain\r\n'));
    assert.equal(multi.statusCode, 201, multi.body);
    assert.equal(multi.json().rowCount, 2);
    const p = await alice.post(`${imports(orgA)}/${multi.json().id}/preview`, { mapping: { kind: 0, name: 1 } });
    assert.equal(p.json().items[1].row, 3, 'row numbers count records, header is row 1');
  });

  test('chart of accounts: preview lists bad rows with row number and reason; existing codes are skipped, never changed', async () => {
    const existing = await alice.post(`/v1/organizations/${orgA}/accounts`, { code: '8100', name: 'Kept name', type: 'asset', subtype: 'cash_bank' });
    assert.equal(existing.statusCode, 201, existing.body);
    const body = csv([
      'Kod,Ad,Tür,Alt tür,Normal bakiye',
      '8100,Renamed,asset,cash_bank,debit', // 2: var olan kod → atla
      '8101,Bank,varlık,cash_bank,borç', // 3
      '8102,Bad type,planet,,', // 4: tür
      '8103,Wrong sub,asset,sales,', // 5: alt tür
      '8101,Dup,asset,,', // 6: dosyada tekrar
      ',No code,asset,,', // 7: kod
      '8104,,asset,,', // 8: ad
      '8105,Contra,asset,,credit', // 9: ters hesap
      '8106,Fees,gider,,', // 10
      '8107,Bad nb,asset,,sideways', // 11
    ].join('\n'));
    const up = await upload(alice, orgA, 'accounts', body);
    assert.equal(up.statusCode, 201, up.body);
    assert.deepEqual(up.json().suggestedMapping, { code: 0, name: 1, type: 2, subtype: 3, normalBalance: 4 });
    const id = up.json().id;
    const mapping = up.json().suggestedMapping;
    const p = (await alice.post(`${imports(orgA)}/${id}/preview`, { mapping })).json();
    assert.deepEqual(p.errors.map((e: { row: number; reason: string }) => [e.row, e.reason]), [
      [4, 'invalid_type'], [5, 'invalid_subtype'], [6, 'duplicate_in_file'], [7, 'required'], [8, 'required'], [11, 'invalid_normal_balance'],
    ]);
    assert.equal(p.skipped, 1);
    assert.equal(p.items.find((i: { row: number }) => i.row === 2).action, 'skip');
    assert.equal(p.items.find((i: { row: number }) => i.row === 2).reason, 'code_exists');
    assert.equal((await alice.post(`${imports(orgA)}/${id}/apply`, { mapping, confirm: true })).statusCode, 422);
    const missing = await alice.post(`${imports(orgA)}/${id}/preview`, { mapping: { name: 1 } });
    assert.equal(missing.statusCode, 400);
    assert.equal(missing.json().error.code, 'mapping_incomplete');
    const fixed = await staged(alice, orgA, 'accounts', csv('code,name,type,subtype,normal balance\n8100,Renamed,asset,cash_bank,debit\n8101,Bank,varlık,cash_bank,borç\n8105,Contra,asset,,credit\n8106,Fees,gider,,\n'));
    const noConfirm = await alice.post(`${imports(orgA)}/${fixed}/apply`, { mapping: { code: 0, name: 1, type: 2, subtype: 3, normalBalance: 4 } });
    assert.equal(noConfirm.statusCode, 400);
    const ap = await alice.post(`${imports(orgA)}/${fixed}/apply`, { mapping: { code: 0, name: 1, type: 2, subtype: 3, normalBalance: 4 }, confirm: true });
    assert.equal(ap.statusCode, 200, ap.body);
    assert.equal(ap.json().created, 3);
    assert.equal(ap.json().skipped, 1);
    const accounts = (await alice.get(`/v1/organizations/${orgA}/accounts`)).json() as { code: string; name: string; isContra: boolean; normalBalance: string; subtype: string }[];
    assert.equal(accounts.find((a) => a.code === '8100')!.name, 'Kept name');
    const contra = accounts.find((a) => a.code === '8105')!;
    assert.equal(contra.isContra, true);
    assert.equal(contra.normalBalance, 'credit');
    assert.equal(contra.subtype, 'other_asset');
    assert.equal(accounts.find((a) => a.code === '8106')!.subtype, 'other_expense');
  });

  test('the same file cannot be applied twice; after undo it may be imported again', async () => {
    const body = csv('code,name,type\n8201,Once,asset\n');
    const id = await staged(alice, orgA, 'accounts', body);
    const second = await staged(alice, orgA, 'accounts', body);
    assert.equal((await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: ACCOUNT_MAP, confirm: true })).statusCode, 200);
    const again = await alice.post(`${imports(orgA)}/${second}/apply`, { mapping: ACCOUNT_MAP, confirm: true });
    assert.equal(again.statusCode, 409);
    assert.equal(again.json().error.code, 'duplicate_import');
    const reup = await upload(alice, orgA, 'accounts', body);
    assert.equal(reup.statusCode, 409);
    assert.equal(reup.json().error.code, 'duplicate_import');
    assert.equal((await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: ACCOUNT_MAP, confirm: true })).json().error.code, 'import_not_staged');
    // Aynı içerik başka organizasyonda serbest.
    assert.equal((await upload(bob, orgB, 'accounts', body)).statusCode, 201);
    assert.equal((await alice.post(`${imports(orgA)}/${id}/undo`, {})).statusCode, 200);
    assert.equal((await upload(alice, orgA, 'accounts', body)).statusCode, 201);
  });

  test('undo: unused imported accounts are removed, accounts with history are archived (A12), contacts are archived', async () => {
    const id = await staged(alice, orgA, 'accounts', csv('code,name,type\n8301,Undo cash,asset\n8302,Undo sales,income\n8303,Undo spare,asset\n'));
    assert.equal((await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: ACCOUNT_MAP, confirm: true })).statusCode, 200);
    const accounts = (await alice.get(`/v1/organizations/${orgA}/accounts`)).json() as { id: string; code: string; status: string }[];
    const cash = accounts.find((a) => a.code === '8301')!.id;
    const sales = accounts.find((a) => a.code === '8302')!.id;
    const e = await alice.post(`/v1/organizations/${orgA}/journal-entries`, {
      date: '2026-11-20', description: 'uses imported accounts', post: true,
      lines: [{ accountId: cash, amount: '10.00' }, { accountId: sales, amount: '-10.00' }],
    });
    assert.equal(e.statusCode, 201, e.body);
    const c = await staged(alice, orgA, 'contacts', csv('kind,name\ncustomer,Undo Customer\n'));
    assert.equal((await alice.post(`${imports(orgA)}/${c}/apply`, { mapping: { kind: 0, name: 1 }, confirm: true })).statusCode, 200);

    const un = await alice.post(`${imports(orgA)}/${id}/undo`, {});
    assert.equal(un.statusCode, 200, un.body);
    assert.equal(un.json().removed, 1);
    assert.equal(un.json().archived, 2);
    const after = (await alice.get(`/v1/organizations/${orgA}/accounts`)).json() as { code: string; status: string }[];
    assert.equal(after.find((a) => a.code === '8301')!.status, 'archived');
    assert.equal(after.find((a) => a.code === '8302')!.status, 'archived');
    assert.equal(after.find((a) => a.code === '8303'), undefined);
    const posted = await alice.get(`/v1/organizations/${orgA}/journal-entries/${e.json().id}`);
    assert.equal(posted.json().status, 'posted', 'history is untouched');
    assert.equal((await alice.get(`${imports(orgA)}/${id}`)).json().status, 'undone');
    const twice = await alice.post(`${imports(orgA)}/${id}/undo`, {});
    assert.equal(twice.statusCode, 409);
    assert.equal(twice.json().error.code, 'import_not_applied');

    const cu = await alice.post(`${imports(orgA)}/${c}/undo`, {});
    assert.equal(cu.statusCode, 200, cu.body);
    const contacts = (await alice.get(`/v1/organizations/${orgA}/contacts`)).json() as { name: string; status: string }[];
    assert.equal(contacts.find((x) => x.name === 'Undo Customer')!.status, 'archived');
    const stagedUndo = await alice.post(`${imports(orgA)}/${await staged(alice, orgA, 'accounts', accountsCsv())}/undo`, {});
    assert.equal(stagedUndo.statusCode, 409);
  });

  test('contacts: kinds in TR/EN, email and tax number checks, existing tax number skipped', async () => {
    assert.equal((await alice.post(`/v1/organizations/${orgA}/contacts`, { kind: 'vendor', name: 'Old Vendor', taxId: 'TAX-1' })).statusCode, 201);
    const id = await staged(alice, orgA, 'contacts', csv([
      'type,name,email,tax number',
      'supplier,New Vendor,v@x.test,TAX-2', // 2
      'tedarikçi,Same Tax,,TAX-1', // 3: atla
      'alien,Bad Kind,,', // 4
      'customer,Bad Mail,not-an-email,', // 5
      'ikisi,Both,b@x.test,', // 6
      `customer,${'n'.repeat(201)},,`, // 7
    ].join('\n')));
    const mapping = { kind: 0, name: 1, email: 2, taxId: 3 };
    const p = (await alice.post(`${imports(orgA)}/${id}/preview`, { mapping })).json();
    assert.deepEqual(p.errors.map((e: { row: number; reason: string }) => [e.row, e.reason]), [[4, 'invalid_kind'], [5, 'invalid_email'], [7, 'too_long']]);
    assert.equal(p.items.find((i: { row: number }) => i.row === 3).reason, 'tax_id_exists');
  });

  test('retention: the raw file is never stored, staged rows are cleared on apply and expire after the TTL', async () => {
    const id = await staged(alice, orgA, 'accounts', accountsCsv());
    const row = async (batch: string) => (await db.owner.query('select status, staged_rows, headers from app.import_batch where id = $1', [batch])).rows[0];
    assert.ok((await row(id)).staged_rows, 'staged for the preview');
    assert.equal((await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: ACCOUNT_MAP, confirm: true })).statusCode, 200);
    assert.equal((await row(id)).staged_rows, null);
    assert.deepEqual((await row(id)).headers, []);
    assert.deepEqual(await readdir(t.attachmentsDir), [], 'no file written to storage');
    // Kısa ömür test uygulamasına verilir: test, üretimdeki süre değerine bağlı değildir (K137).
    const st = await createTestApp(db, { importLimits: { ...LIMITS, ttlSeconds: 1 } });
    try {
      const s = await signUp(st, 'ttl@import.test');
      const org = await newOrg(s, 'Import TTL');
      const old = (await s.upload(`${imports(org)}?kind=accounts`, accountsCsv(), 'ttl.csv')).json().id as string;
      assert.ok((await row(old)).staged_rows, 'staged');
      await new Promise((r) => setTimeout(r, 1500));
      const late = await s.post(`${imports(org)}/${old}/preview`, { mapping: ACCOUNT_MAP });
      assert.equal(late.statusCode, 410);
      assert.equal(late.json().error.code, 'import_expired');
      const purged = await row(old);
      assert.equal(purged.status, 'expired');
      assert.equal(purged.staged_rows, null);
      const other = (await s.upload(`${imports(org)}?kind=accounts`, accountsCsv(), 'ttl2.csv')).json().id as string;
      await new Promise((r) => setTimeout(r, 1500));
      const n = (await db.owner.query('select app.import_purge_expired() as n')).rows[0].n;
      assert.ok(n >= 1);
      assert.equal((await row(other)).staged_rows, null, 'the periodic purge clears expired previews of every tenant');
      assert.equal((await s.get(`${imports(org)}/${other}`)).json().status, 'expired');
    } finally {
      await st.close();
    }
  });

  test('the application role cannot read another tenant\'s batches or delete batches', async () => {
    const id = await staged(alice, orgA, 'accounts', accountsCsv());
    const bobId = (await db.owner.query(`select user_id from membership where tenant_id = $1 and role = 'owner'`, [orgB])).rows[0].user_id;
    const seen = await asApp(db.app, { userId: bobId, tenantId: orgB }, (c) => c.query('select id from app.import_batch where id = $1', [id]));
    assert.equal(seen.rowCount, 0);
    const aliceId = (await db.owner.query(`select user_id from membership where tenant_id = $1 and role = 'owner'`, [orgA])).rows[0].user_id;
    await assert.rejects(asApp(db.app, { userId: aliceId, tenantId: orgA }, (c) => c.query('delete from app.import_batch where id = $1', [id])));
  });
});

describe('base currency race (G1 follow-up)', () => {
  test('a document that loses the race with a base currency change gets 409 base_currency_changed, not 400 invalid_reference', async () => {
    const { pgError, referenceError } = await import('../src/db-errors.ts');
    const aliceId = (await db.owner.query(`select user_id from membership where tenant_id = $1 and role = 'owner'`, [orgB])).rows[0].user_id;
    let caught: unknown;
    try {
      await asApp(db.app, { userId: aliceId, tenantId: orgB }, (c) => c.query(`insert into journal_entry (tenant_id, entry_date, currency) values ($1, '2026-11-28', 'EUR')`, [orgB]));
    } catch (error) {
      caught = error;
    }
    assert.ok(caught, 'the stale currency is refused by the database');
    assert.deepEqual(referenceError(pgError(caught)!), [409, 'base_currency_changed', 'the base currency changed while saving; reload and try again']);
    for (const c of ['ledger_document_org_currency_fk', 'invoice_org_currency_fk', 'payment_org_currency_fk', 'journal_entry_org_currency_fk']) {
      assert.equal(referenceError({ code: '23503', constraint: c })[1], 'base_currency_changed');
    }
    assert.equal(referenceError({ code: '23503', constraint: 'journal_line_account_fk' })[1], 'invalid_reference');
  });
});

describe('import under load (review finding: nested pool use)', () => {
  test('60 parallel list and preview requests never return 5xx and an unrelated user is answered within 8 s', { timeout: 60_000 }, async () => {
    const id = await staged(alice, orgA, 'accounts', accountsCsv());
    const deadline = <T>(p: Promise<T>, ms: number, label: string) => Promise.race([
      p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} did not answer within ${ms} ms`)), ms).unref()),
    ]);
    const burst = Array.from({ length: 60 }, (_, i) => (i % 2 === 0
      ? alice.get(imports(orgA))
      : alice.post(`${imports(orgA)}/${id}/preview`, { mapping: ACCOUNT_MAP })));
    await new Promise((r) => setTimeout(r, 50));
    const started = Date.now();
    const other = await deadline(bob.get(imports(orgB)), 8_000, 'unrelated user');
    assert.equal(other.statusCode, 200);
    assert.ok(Date.now() - started < 8_000);
    const results = await deadline(Promise.all(burst), 45_000, 'burst');
    const bad = results.filter((r) => r.statusCode >= 500).map((r) => `${r.statusCode} ${r.body.slice(0, 120)}`);
    assert.deepEqual(bad, [], 'no 5xx');
    assert.ok(results.every((r) => r.statusCode === 200), results.map((r) => r.statusCode).join(','));
  });
});
