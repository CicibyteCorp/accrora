// Gelir/gider belgeleri, müşteri/tedarikçi ve fiş ekleri — API katmanı.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Account, Contact, LedgerDocument, JournalEntry } from '@accrora/api-client/contract';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, lastMailTo, Session, signUp, tokenFrom, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let admin: Session;
let accountant: Session;
let viewer: Session;
let outsider: Session;
let org: string;
let otherOrg: string;
const acc: Record<string, string> = {};
let vendor: string;
let customer: string;

const base = () => `/v1/organizations/${org}`;
// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

async function join_(email: string, role: string): Promise<Session> {
  await owner.post(`${base()}/invitations`, { email, role });
  const token = tokenFrom(await lastMailTo(t, email));
  const s = await signUp(t, email);
  await s.post('/v1/invitations/accept', { token });
  return s;
}

const expense = (extra: Record<string, unknown> = {}) => ({
  kind: 'expense', date: '2026-11-20', amount: '120.00', description: 'Hosting', reference: 'INV-100',
  contactId: vendor, categoryAccountId: acc.software, paymentAccountId: acc.bank, ...extra,
});

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@books.test');
  org = (await owner.post('/v1/organizations', { displayName: 'Books Co', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id;
  admin = await join_('admin@books.test', 'admin');
  accountant = await join_('accountant@books.test', 'accountant');
  viewer = await join_('viewer@books.test', 'viewer');
  outsider = await signUp(t, 'outsider@other.test');
  otherOrg = (await outsider.post('/v1/organizations', { displayName: 'Other', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id;
  const accounts = Account.array().parse((await owner.post(`${base()}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json());
  for (const a of accounts) acc[a.code === '1010' ? 'bank' : a.code === '1000' ? 'cash' : a.code === '2100' ? 'card' : a.subtype] ??= a.id;
  vendor = Contact.parse((await owner.post(`${base()}/contacts`, { kind: 'vendor', name: 'Cloud Inc', email: 'billing@cloud.test' })).json()).id;
  customer = Contact.parse((await owner.post(`${base()}/contacts`, { kind: 'customer', name: 'Acme Ltd' })).json()).id;
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('contacts', () => {
  test('contacts are listed, updated and archived; viewers cannot write', async () => {
    const list = Contact.array().parse((await viewer.get(`${base()}/contacts`)).json());
    assert.deepEqual(list.map((c) => c.name).sort(), ['Acme Ltd', 'Cloud Inc']);
    assert.equal((await viewer.post(`${base()}/contacts`, { kind: 'vendor', name: 'x' })).statusCode, 403);
    assert.equal((await owner.post(`${base()}/contacts`, { kind: 'alien', name: 'x' })).statusCode, 400);
    const r = await accountant.patch(`${base()}/contacts/${vendor}`, { name: 'Cloud Inc.' });
    assert.equal(Contact.parse(r.json()).name, 'Cloud Inc.');
    const archived = await accountant.post(`${base()}/contacts/${customer}/archive`);
    assert.equal(Contact.parse(archived.json()).status, 'archived');
    await accountant.post(`${base()}/contacts/${customer}/unarchive`);
  });
});

describe('expense and income documents', () => {
  test('an expense creates a draft journal entry: debit category, credit payment', async () => {
    const r = await accountant.post(`${base()}/documents`, expense());
    assert.equal(r.statusCode, 201, r.body);
    const doc = LedgerDocument.parse(r.json());
    assert.equal(doc.status, 'draft');
    const entry = JournalEntry.parse((await accountant.get(`${base()}/journal-entries/${doc.journalEntryId}`)).json());
    assert.deepEqual(entry.lines.map((l) => [l.accountId, l.amount]), [[acc.software, '120.00'], [acc.bank, '-120.00']]);
    assert.deepEqual(entry.source, { type: 'expense', id: doc.id });
  });

  test('cash income debits the payment account and credits the income account; posting goes through the ledger', async () => {
    const r = await owner.post(`${base()}/documents`, {
      kind: 'income', date: '2026-11-21', amount: '500.00', contactId: customer,
      categoryAccountId: acc.sales, paymentAccountId: acc.cash, post: true,
    });
    assert.equal(r.statusCode, 201, r.body);
    const doc = LedgerDocument.parse(r.json());
    assert.equal(doc.status, 'posted');
    const entry = JournalEntry.parse((await owner.get(`${base()}/journal-entries/${doc.journalEntryId}`)).json());
    assert.equal(entry.status, 'posted');
    assert.deepEqual(entry.lines.map((l) => [l.accountId, l.amount]), [[acc.cash, '500.00'], [acc.sales, '-500.00']]);
  });

  test('a draft can be edited; after posting it is frozen and only a void (reversal) undoes it', async () => {
    const doc = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'EDIT-1' }))).json());
    const edited = await accountant.patch(`${base()}/documents/${doc.id}`, { amount: '130.00', categoryAccountId: acc.hosting });
    assert.equal(edited.statusCode, 200, edited.body);
    const entry = JournalEntry.parse((await accountant.get(`${base()}/journal-entries/${doc.journalEntryId}`)).json());
    assert.deepEqual(entry.lines.map((l) => [l.accountId, l.amount]), [[acc.hosting, '130.00'], [acc.bank, '-130.00']]);
    assert.equal(LedgerDocument.parse((await accountant.post(`${base()}/documents/${doc.id}/post`)).json()).status, 'posted');
    assert.equal((await accountant.patch(`${base()}/documents/${doc.id}`, { amount: '1.00' })).statusCode, 409);
    // Kaydı genel yevmiye uç noktasından değiştirmek de olmaz.
    assert.equal((await accountant.patch(`${base()}/journal-entries/${doc.journalEntryId}`, { description: 'x' })).statusCode, 409);
    const voided = await accountant.post(`${base()}/documents/${doc.id}/void`, { date: '2026-11-22', idempotencyKey: 'void-edit-1' });
    assert.equal(voided.statusCode, 200, voided.body);
    const v = LedgerDocument.parse(voided.json());
    assert.equal(v.status, 'voided');
    assert.ok(v.voidEntryId);
    const again = await accountant.post(`${base()}/documents/${doc.id}/void`, { date: '2026-11-22', idempotencyKey: 'void-edit-1' });
    assert.equal(again.statusCode, 200);
    assert.deepEqual(again.json(), voided.json());
    assert.equal((await accountant.post(`${base()}/documents/${doc.id}/void`, { date: '2026-11-23' })).statusCode, 409);
  });

  test('four eyes applies to documents exactly as to journal entries', async (t2) => {
    t2.after(async () => { await owner.patch(`${base()}/ledger/settings`, { requireApproval: false }); });
    await owner.patch(`${base()}/ledger/settings`, { requireApproval: true });
    const doc = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'FE-1' }))).json());
    assert.equal((await accountant.post(`${base()}/documents/${doc.id}/post`)).json().error.code, 'approval_required');
    assert.equal((await admin.patch(`${base()}/documents/${doc.id}`, { amount: '99999.00' })).statusCode, 200);
    assert.equal(LedgerDocument.parse((await admin.post(`${base()}/documents/${doc.id}/submit`)).json()).status, 'pending_approval');
    const self = await admin.post(`${base()}/documents/${doc.id}/approve`);
    assert.equal(self.statusCode, 403);
    assert.equal(self.json().error.code, 'approver_must_differ');
    assert.equal(LedgerDocument.parse((await owner.post(`${base()}/documents/${doc.id}/approve`)).json()).status, 'approved');
    assert.equal(LedgerDocument.parse((await accountant.post(`${base()}/documents/${doc.id}/post`)).json()).status, 'posted');
  });

  test('a possible duplicate is created and shows the matching document', async () => {
    const first = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'DUP-1', amount: '42.00' }))).json());
    const r = await accountant.post(`${base()}/documents`, expense({ reference: 'DUP-1', amount: '42.00', date: '2026-11-21' }));
    assert.equal(r.statusCode, 201);
    const second = LedgerDocument.parse(r.json());
    assert.notEqual(second.id, first.id);
    assert.deepEqual(second.possibleDuplicates.map((d) => d.id), [first.id]);
    const reread = LedgerDocument.parse((await accountant.get(`${base()}/documents/${first.id}`)).json());
    assert.deepEqual(reread.possibleDuplicates.map((d) => d.id), [second.id]);
    // Farklı tutar mükerrer sayılmaz.
    const other = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'DUP-1', amount: '43.00' }))).json());
    assert.deepEqual(other.possibleDuplicates, []);
  });

  test('replaying a creation key returns the same document; a different body is a conflict', async () => {
    const body = expense({ reference: 'IDEM-1', idempotencyKey: 'doc-key-1' });
    const a = await accountant.post(`${base()}/documents`, body);
    const b = await accountant.post(`${base()}/documents`, body);
    assert.equal(a.statusCode, 201);
    assert.equal(b.statusCode, 200);
    assert.equal(b.json().id, a.json().id);
    const c = await accountant.post(`${base()}/documents`, { ...body, amount: '1.00' });
    assert.equal(c.statusCode, 409);
    assert.equal(c.json().error.code, 'idempotency_conflict');
  });

  test('two simultaneous creations with one key make a single document', async () => {
    const body = expense({ reference: 'IDEM-2', idempotencyKey: 'doc-key-2', post: true });
    const blocker = await db.owner.connect();
    await blocker.query('begin');
    await blocker.query('lock table ledger_settings in exclusive mode');
    const first = accountant.post(`${base()}/documents`, body);
    await new Promise((r) => setTimeout(r, 400));
    const second = accountant.post(`${base()}/documents`, body);
    await new Promise((r) => setTimeout(r, 400));
    await blocker.query('commit');
    blocker.release();
    const [a, b] = await Promise.all([first, second]);
    assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 201], `${a.body} ${b.body}`);
    const n = await db.owner.query(`select count(*)::int as n from ledger_document where idempotency_key = 'doc-key-2'`);
    assert.equal(n.rows[0].n, 1);
  });

  test('boundary inputs are 4xx, never 5xx', async () => {
    const cases: Record<string, unknown>[] = [
      { amount: '0' }, { amount: '0.00' }, { amount: '-5.00' }, { amount: '9999999999999999.00' }, { amount: '1.001' }, { amount: 12 },
      { date: '0000-01-01' }, { date: '2026-02-30' }, { kind: 'transfer' }, { categoryAccountId: 'nope' },
      { contactId: customer }, // gider için müşteri
      { categoryAccountId: acc.sales }, // gider için gelir hesabı
      { description: 'x'.repeat(501) },
    ];
    for (const extra of cases) {
      const r = await accountant.post(`${base()}/documents`, expense(extra));
      assert.ok(r.statusCode >= 400 && r.statusCode < 500, `${JSON.stringify(extra)} → ${r.statusCode} ${r.body}`);
    }
    const foreign = await outsider.post(`/v1/organizations/${otherOrg}/documents`, expense());
    assert.ok(foreign.statusCode >= 400 && foreign.statusCode < 500, `foreign accounts → ${foreign.statusCode}`);
  });

  test('viewers can read documents but cannot create them', async () => {
    assert.equal((await viewer.get(`${base()}/documents`)).statusCode, 200);
    assert.equal((await viewer.post(`${base()}/documents`, expense())).statusCode, 403);
  });
});

describe('trying to bypass document rules', () => {
  test('a journal entry cannot pretend to be a document', async () => {
    const real = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'FORGE-1' }))).json());
    const forged = await accountant.post(`${base()}/journal-entries`, {
      date: '2026-11-20', post: true, source: { type: 'expense', id: real.id },
      lines: [{ accountId: acc.software, amount: '5.00' }, { accountId: acc.bank, amount: '-5.00' }],
    });
    assert.equal(forged.statusCode, 409, forged.body);
    assert.equal(forged.json().error.code, 'document_mismatch');
  });

  test('a document entry cannot be edited or deleted through the journal API (0016, A25)', async () => {
    const doc = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'SIDE-1' }))).json());
    for (const body of [
      { lines: [{ accountId: acc.software, amount: '999.00' }, { accountId: acc.bank, amount: '-999.00' }] },
      { date: '2026-11-25' },
    ]) {
      const side = await accountant.patch(`${base()}/journal-entries/${doc.journalEntryId}`, body);
      assert.equal(side.statusCode, 409);
      assert.equal(side.json().error.code, 'linked_entry_not_editable');
    }
    assert.equal((await accountant.delete(`${base()}/journal-entries/${doc.journalEntryId}`)).statusCode, 409);
    // Belge kendi yolundan düzenlenir ve kesinleşir; kayıt belgeyi izler.
    assert.equal((await accountant.patch(`${base()}/documents/${doc.id}`, { amount: '120.00', date: '2026-11-25' })).statusCode, 200);
    const posted = await accountant.post(`${base()}/documents/${doc.id}/post`);
    assert.equal(posted.statusCode, 200, posted.body);
    const entry = (await accountant.get(`${base()}/journal-entries/${doc.journalEntryId}`)).json();
    assert.equal(entry.date, '2026-11-25');
    assert.deepEqual(entry.lines.map((l: { amount: string }) => l.amount), ['120.00', '-120.00']);
  });

  test('a document cannot switch to an unfit contact, and voiding respects the period lock', async (t2) => {
    const doc = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'LOCK-1', post: true }))).json());
    assert.equal((await accountant.patch(`${base()}/documents/${doc.id}`, { contactId: customer })).statusCode, 409, 'posted is frozen');
    const draft = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'LOCK-2' }))).json());
    assert.equal((await accountant.patch(`${base()}/documents/${draft.id}`, { contactId: customer })).statusCode, 400);
    t2.after(async () => { await owner.put(`${base()}/ledger/lock-date`, { lockedThrough: null, reason: 'test cleanup' }); });
    assert.equal((await owner.put(`${base()}/ledger/lock-date`, { lockedThrough: '2026-11-30' })).statusCode, 200);
    const v = await accountant.post(`${base()}/documents/${doc.id}/void`, { date: '2026-11-25' });
    assert.equal(v.statusCode, 409);
    assert.equal(v.json().error.code, 'period_locked');
  });
});

describe('review fixes (M3 verification)', () => {
  const expensesIn = async (date: string) => {
    const r = await owner.get(`${base()}/reports/income-statement?from=${date}&to=${date}`);
    return r.json().totalExpenses as string;
  };

  test('a voided document cannot come back by reversing its void', async () => {
    const doc = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'BACK-1', amount: '25.00', date: '2026-10-05', post: true }))).json());
    const voided = LedgerDocument.parse((await accountant.post(`${base()}/documents/${doc.id}/void`, { date: '2026-10-05' })).json());
    assert.equal(voided.status, 'voided');
    const r = await owner.post(`${base()}/journal-entries/${voided.voidEntryId}/reverse`, { date: '2026-10-05' });
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'document_void_final');
    assert.equal(await expensesIn('2026-10-05'), '0.00');
    assert.equal(LedgerDocument.parse((await owner.get(`${base()}/documents/${doc.id}`)).json()).status, 'voided');
  });

  test('with approval required: a pending void cannot be reversed, and once approved it is final', async (t2) => {
    t2.after(async () => { await owner.patch(`${base()}/ledger/settings`, { requireApproval: false }); });
    const doc = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'BACK-2', amount: '30.00', date: '2026-10-06', post: true }))).json());
    await owner.patch(`${base()}/ledger/settings`, { requireApproval: true });
    const pending = LedgerDocument.parse((await accountant.post(`${base()}/documents/${doc.id}/void`, { date: '2026-10-06' })).json());
    assert.equal(pending.status, 'void_pending');
    assert.equal((await owner.post(`${base()}/journal-entries/${pending.voidEntryId}/reverse`, { date: '2026-10-06' })).statusCode, 409);
    assert.equal((await accountant.post(`${base()}/journal-entries/${pending.voidEntryId}/submit`)).statusCode, 200);
    assert.equal((await owner.post(`${base()}/journal-entries/${pending.voidEntryId}/approve`)).statusCode, 200);
    assert.equal((await accountant.post(`${base()}/journal-entries/${pending.voidEntryId}/post`)).statusCode, 200);
    assert.equal(LedgerDocument.parse((await owner.get(`${base()}/documents/${doc.id}`)).json()).status, 'voided');
    const back = await owner.post(`${base()}/journal-entries/${pending.voidEntryId}/reverse`, { date: '2026-10-06' });
    assert.equal(back.statusCode, 409);
    assert.equal(back.json().error.code, 'document_void_final');
    assert.equal(await expensesIn('2026-10-06'), '0.00');
  });

  test('upload rights are checked before the body is read', async () => {
    const doc = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'ORDER-1' }))).json());
    const huge = Buffer.alloc(11 * 1024 * 1024);
    const anon = new Session(t, '10.8.8.8');
    assert.equal((await anon.upload(`${base()}/documents/${doc.id}/attachments`, huge, 'x.png')).statusCode, 401);
    assert.equal((await outsider.upload(`${base()}/documents/${doc.id}/attachments`, huge, 'x.png')).statusCode, 404);
    assert.equal((await viewer.upload(`${base()}/documents/${doc.id}/attachments`, huge, 'x.png')).statusCode, 403);
    assert.equal((await accountant.upload(`${base()}/documents/${doc.id}/attachments`, huge, 'x.png')).statusCode, 413);
  });

  test('a document holds at most 20 receipts and 50 MiB', async () => {
    const many = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'MANY-1' }))).json());
    for (let i = 0; i < 20; i++) assert.equal((await accountant.upload(`${base()}/documents/${many.id}/attachments`, PNG, `r${i}.png`)).statusCode, 201, `#${i}`);
    const over = await accountant.upload(`${base()}/documents/${many.id}/attachments`, PNG, 'r20.png');
    assert.equal(over.statusCode, 409);
    assert.equal(over.json().error.code, 'attachment_limit');
    const heavy = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'HEAVY-1' }))).json());
    const tenMiB = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024 - PNG.length)]);
    for (let i = 0; i < 5; i++) assert.equal((await accountant.upload(`${base()}/documents/${heavy.id}/attachments`, tenMiB, `big${i}.png`)).statusCode, 201, `big #${i}`);
    const tooMuch = await accountant.upload(`${base()}/documents/${heavy.id}/attachments`, PNG, 'small.png');
    assert.equal(tooMuch.statusCode, 409);
    assert.equal(tooMuch.json().error.code, 'attachment_limit');
    const n = await db.owner.query(`select count(*)::int as n from attachment where document_id = $1`, [heavy.id]);
    assert.equal(n.rows[0].n, 5);
    const files = await readdir(join(t.attachmentsDir, org));
    const rows = await db.owner.query(`select count(*)::int as n from attachment where tenant_id = $1`, [org]);
    assert.equal(files.length, rows.rows[0].n, 'refused uploads leave no file behind');
  });
});

describe('receipt attachments', () => {
  let doc: string;
  before(async () => {
    doc = LedgerDocument.parse((await accountant.post(`${base()}/documents`, expense({ reference: 'RCPT-1' }))).json()).id;
  });
  const url = () => `${base()}/documents/${doc}/attachments`;

  test('a PNG receipt is stored privately with a server-generated name and downloaded with safe headers', async () => {
    const r = await accountant.upload(url(), PNG, 'Fiş ŞUBAT.png');
    assert.equal(r.statusCode, 201, r.body);
    const a = r.json();
    assert.equal(a.contentType, 'image/png');
    assert.equal(a.name, 'Fiş ŞUBAT.png');
    assert.equal(a.size, PNG.length);
    // Diskte: kiracı dizini 700, dosya 600, adı sunucu üretir (özgün ad yok).
    const tenantDir = join(t.attachmentsDir, org);
    assert.equal((await stat(t.attachmentsDir)).mode & 0o777, 0o700);
    assert.equal((await stat(tenantDir)).mode & 0o777, 0o700);
    const files = await readdir(tenantDir);
    assert.ok(files.every((f) => /^[0-9a-f-]{36}$/.test(f)), 'only server-generated names on disk');
    // Bu ekin dosyası kayıttaki anahtarla bulunur (dizinde başka testlerin dosyaları da var).
    const key = (await db.owner.query(`select storage_key from attachment where id = $1`, [a.id])).rows[0].storage_key as string;
    assert.ok(files.includes(key.split('/')[1]!));
    assert.equal((await stat(join(t.attachmentsDir, key))).mode & 0o777, 0o600);
    assert.ok((await readFile(join(t.attachmentsDir, key))).equals(PNG), 'stored bytes equal the upload');

    const d = await viewer.get(`${base()}/attachments/${a.id}`);
    assert.equal(d.statusCode, 200);
    assert.ok(d.rawPayload.equals(PNG), 'downloaded bytes equal the upload');
    assert.equal(d.headers['content-type'], 'image/png');
    assert.equal(d.headers['x-content-type-options'], 'nosniff');
    assert.match(String(d.headers['content-disposition']), /^attachment; filename="[^"\\/]*"; filename\*=UTF-8''Fi%C5%9F%20%C5%9EUBAT\.png$/);
    assert.match(String(d.headers['content-security-policy']), /sandbox/);
    assert.match(String(d.headers['cache-control']), /no-store/);
    const listed = LedgerDocument.parse((await viewer.get(`${base()}/documents/${doc}`)).json());
    assert.deepEqual(listed.attachments.map((x) => x.id), [a.id]);
  });

  test('a PDF is accepted by its content; the extension is ignored', async () => {
    const r = await accountant.upload(url(), PDF, 'scan.jpg');
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(r.json().contentType, 'application/pdf');
  });

  test('content that is not an allowed type is refused whatever its name', async () => {
    const bad: [Buffer, string][] = [
      [Buffer.from('<html><script>alert(1)</script></html>'), 'receipt.pdf'],
      [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'), 'receipt.png'],
      [Buffer.from('MZ\x90\x00\x03\x00\x00\x00'), 'receipt.jpg'],
      [Buffer.from('just text'), 'receipt.png'],
    ];
    for (const [body, name] of bad) {
      const r = await accountant.upload(url(), body, name);
      assert.equal(r.statusCode, 415, `${name}: ${r.statusCode}`);
      assert.equal(r.json().error.code, 'unsupported_file_type');
    }
  });

  test('empty and oversized uploads are 4xx', async () => {
    assert.equal((await accountant.upload(url(), Buffer.alloc(0), 'empty.png')).statusCode, 400);
    const big = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]);
    const r = await accountant.upload(url(), big, 'big.png');
    assert.equal(r.statusCode, 413, r.body.slice(0, 200));
  });

  test('path characters in the file name are neutralised', async () => {
    for (const name of ['../../../etc/passwd.png', '..\\..\\win.ini.png', 'a\u0000b.png', '‮gnp.exe', '', '/']) {
      const r = await accountant.upload(url(), PNG, name);
      assert.equal(r.statusCode, 201, `${JSON.stringify(name)}: ${r.body}`);
      const shown: string = r.json().name;
      assert.ok(!/[\\/\u0000-\u001f‪-‮]/.test(shown), JSON.stringify(shown));
      assert.ok(shown.length > 0 && shown.length <= 200);
    }
  });

  test('another tenant cannot download or attach, even with the ids', async () => {
    const a = (await accountant.upload(url(), PNG, 'x.png')).json();
    assert.equal((await outsider.get(`${base()}/attachments/${a.id}`)).statusCode, 404);
    assert.equal((await outsider.get(`/v1/organizations/${otherOrg}/attachments/${a.id}`)).statusCode, 404);
    assert.equal((await outsider.upload(`/v1/organizations/${otherOrg}/documents/${doc}/attachments`, PNG, 'x.png')).statusCode, 404);
    assert.equal((await viewer.upload(url(), PNG, 'x.png')).statusCode, 403);
    const anon = new Session(t, '10.9.9.9');
    assert.equal((await anon.get(`${base()}/attachments/${a.id}`)).statusCode, 401);
  });

  test('a tampered file on disk is not served', async () => {
    const a = (await accountant.upload(url(), PNG, 'tamper.png')).json();
    const row = await db.owner.query(`select storage_key from attachment where id = $1`, [a.id]);
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(t.attachmentsDir, row.rows[0].storage_key), Buffer.from('<html>evil</html>'));
    const r = await accountant.get(`${base()}/attachments/${a.id}`);
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().error.code, 'attachment_integrity');
  });
});
