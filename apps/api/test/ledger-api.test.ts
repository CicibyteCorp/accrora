// Defter API'si: hesap planı ve şablon onayı, yevmiye akışı, tutarların metin olarak taşınması,
// idempotency, dönem kilidi, ters kayıt (packages/core kurallarıyla), roller.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, AccountLedger, ChartTemplate, JournalEntry, LedgerSettings } from '@accrora/api-client/contract';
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

const base = () => `/v1/organizations/${org}`;

async function join(email: string, role: string): Promise<Session> {
  const r = await owner.post(`${base()}/invitations`, { email, role });
  assert.equal(r.statusCode, 201, r.body);
  const token = tokenFrom(lastMailTo(t.mailer, email));
  const s = await signUp(t, email);
  assert.equal((await s.post('/v1/invitations/accept', { token })).statusCode, 200);
  return s;
}

async function createEntry(s: Session, body: Record<string, unknown>, orgId = org) {
  return s.post(`/v1/organizations/${orgId}/journal-entries`, { date: '2026-11-20', description: 'test', ...body });
}

const line = (accountId: string, amount: string) => ({ accountId, amount });

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@ledger.test');
  const r = await owner.post('/v1/organizations', { displayName: 'Ledger Co', baseCurrency: 'USD', locale: 'tr', timezone: 'Europe/Istanbul' });
  org = r.json().id;
  admin = await join('admin@ledger.test', 'admin');
  accountant = await join('accountant@ledger.test', 'accountant');
  viewer = await join('viewer@ledger.test', 'viewer');
  outsider = await signUp(t, 'outsider@other.test');
  otherOrg = (await outsider.post('/v1/organizations', { displayName: 'Other', baseCurrency: 'JPY', locale: 'en', timezone: 'UTC' })).json().id;
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('chart of accounts', () => {
  test('templates are listed with both languages', async () => {
    const r = await owner.get('/v1/chart-templates');
    assert.equal(r.statusCode, 200);
    const templates = ChartTemplate.array().parse(r.json());
    assert.ok(templates.length >= 2);
    assert.ok(templates.every((x) => x.name.tr && x.name.en && x.accounts.length > 5));
  });

  test('a template is not activated without explicit confirmation', async () => {
    const r = await owner.post(`${base()}/accounts/apply-template`, { templateKey: 'service' });
    assert.equal(r.statusCode, 400);
    assert.equal(Account.array().parse((await owner.get(`${base()}/accounts`)).json()).length, 0);
  });

  test('a viewer cannot apply a template', async () => {
    const r = await viewer.post(`${base()}/accounts/apply-template`, { templateKey: 'service', confirm: true });
    assert.equal(r.statusCode, 403);
  });

  test('a confirmed template creates the accounts in the organization language', async () => {
    const r = await owner.post(`${base()}/accounts/apply-template`, { templateKey: 'service', confirm: true });
    assert.equal(r.statusCode, 201, r.body);
    const accounts = Account.array().parse(r.json());
    const cash = accounts.find((a) => a.subtype === 'cash_bank')!;
    assert.equal(cash.normalBalance, 'debit');
    assert.match(cash.name, /[ÇçĞğİıÖöŞşÜü]|Kasa|Banka/);
    for (const a of accounts) acc[a.subtype] ??= a.id;
    const again = await owner.post(`${base()}/accounts/apply-template`, { templateKey: 'service', confirm: true });
    assert.equal(again.statusCode, 409);
  });

  test('an account can be created, renamed, archived and restored', async () => {
    const r = await accountant.post(`${base()}/accounts`, { code: '6550', name: 'Bulut', type: 'expense', subtype: 'hosting' });
    assert.equal(r.statusCode, 201, r.body);
    const id = Account.parse(r.json()).id;
    acc.hosting2 = id;
    assert.equal((await accountant.patch(`${base()}/accounts/${id}`, { name: 'Bulut hizmetleri' })).json().name, 'Bulut hizmetleri');
    assert.equal((await accountant.post(`${base()}/accounts/${id}/archive`)).json().status, 'archived');
    assert.equal((await accountant.post(`${base()}/accounts/${id}/unarchive`)).json().status, 'active');
    const bad = await accountant.post(`${base()}/accounts`, { code: '6551', name: 'x', type: 'asset', subtype: 'sales' });
    assert.equal(bad.statusCode, 400);
  });
});

describe('amounts travel as text', () => {
  test('a JSON number amount is rejected', async () => {
    const r = await createEntry(owner, { lines: [{ accountId: acc.cash_bank, amount: 100 }, line(acc.sales!, '-100')] });
    assert.equal(r.statusCode, 400);
  });

  test('more decimals than the currency allows are rejected (A2)', async () => {
    const r = await createEntry(owner, { lines: [line(acc.cash_bank!, '100.005'), line(acc.sales!, '-100.005')] });
    assert.equal(r.statusCode, 400);
  });

  test('amounts come back as decimal strings in the currency precision', async () => {
    const r = await createEntry(owner, { post: true, lines: [line(acc.cash_bank!, '1234.5'), line(acc.sales!, '-1234.50')] });
    assert.equal(r.statusCode, 201, r.body);
    const entry = JournalEntry.parse(r.json());
    assert.deepEqual(entry.lines.map((l) => l.amount), ['1234.50', '-1234.50']);
    assert.equal(entry.status, 'posted');
    assert.equal(typeof entry.number, 'string');
    assert.ok(!/"amount":\s*-?\d/.test(r.body), 'no numeric amount in the JSON');
  });

  test('a zero-decimal currency rejects fractions', async () => {
    const tpl = await outsider.post(`/v1/organizations/${otherOrg}/accounts/apply-template`, { templateKey: 'simple', confirm: true });
    const jpy = Account.array().parse(tpl.json());
    const cash = jpy.find((a) => a.subtype === 'cash_bank')!.id;
    const sales = jpy.find((a) => a.subtype === 'sales')!.id;
    const bad = await createEntry(outsider, { lines: [line(cash, '1.5'), line(sales, '-1.5')] }, otherOrg);
    assert.equal(bad.statusCode, 400);
    const ok = await createEntry(outsider, { post: true, lines: [line(cash, '1500'), line(sales, '-1500')] }, otherOrg);
    assert.equal(ok.statusCode, 201, ok.body);
    assert.deepEqual(JournalEntry.parse(ok.json()).lines.map((l) => l.amount), ['1500', '-1500']);
  });

  test('an unbalanced entry is refused by the accounting core before the database', async () => {
    const r = await createEntry(owner, { post: true, lines: [line(acc.cash_bank!, '10.00'), line(acc.sales!, '-9.99')] });
    assert.equal(r.statusCode, 400);
    assert.equal(r.json().error.code, 'unbalanced');
  });
});

describe('idempotency', () => {
  test('replaying the same key returns the same entry, a different body is a conflict', async () => {
    const body = { post: true, idempotencyKey: 'bank-row-1', lines: [line(acc.cash_bank!, '50.00'), line(acc.sales!, '-50.00')] };
    const first = await createEntry(owner, body);
    assert.equal(first.statusCode, 201, first.body);
    const again = await createEntry(owner, body);
    assert.equal(again.statusCode, 200);
    assert.equal(again.json().id, first.json().id);
    const different = await createEntry(owner, { ...body, lines: [line(acc.cash_bank!, '51.00'), line(acc.sales!, '-51.00')] });
    assert.equal(different.statusCode, 409);
    assert.equal(different.json().error.code, 'idempotency_conflict');
  });

  test('two simultaneous requests with one key create a single entry', async () => {
    const body = { post: true, idempotencyKey: 'bank-row-2', lines: [line(acc.cash_bank!, '70.00'), line(acc.sales!, '-70.00')] };
    // Gerçek yarış: ilk istek kesinleştirmede (defter ayarları kilitli) bekler; ikinci istek aynı
    // anahtarı ekleyemeden ilkinin işlemini bekler. Kilit bırakılınca ikinci benzersizlik ihlaline düşer.
    const blocker = await db.owner.connect();
    await blocker.query('begin');
    await blocker.query('lock table ledger_settings in exclusive mode');
    const first = createEntry(owner, body);
    await new Promise((r) => setTimeout(r, 400));
    const second = createEntry(owner, body);
    await new Promise((r) => setTimeout(r, 400));
    await blocker.query('commit');
    blocker.release();
    const [a, b] = await Promise.all([first, second]);
    assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 201], `${a.body} ${b.body}`);
    assert.equal(a.json().id, b.json().id);
    const r = await db.owner.query(`select count(*)::int as n from journal_entry where idempotency_key = 'bank-row-2'`);
    assert.equal(r.rows[0].n, 1);
  });
});

describe('journal workflow', () => {
  test('a draft can be edited and deleted, a posted entry cannot', async () => {
    const draft = JournalEntry.parse((await createEntry(accountant, { lines: [line(acc.cash_bank!, '5.00')] })).json());
    assert.equal(draft.status, 'draft');
    const edited = await accountant.patch(`${base()}/journal-entries/${draft.id}`, { lines: [line(acc.cash_bank!, '6.00'), line(acc.sales!, '-6.00')] });
    assert.equal(edited.statusCode, 200, edited.body);
    const posted = await accountant.post(`${base()}/journal-entries/${draft.id}/post`);
    assert.equal(posted.statusCode, 200, posted.body);
    const late = await accountant.patch(`${base()}/journal-entries/${draft.id}`, { description: 'changed' });
    assert.equal(late.statusCode, 409);
    assert.equal((await accountant.delete(`${base()}/journal-entries/${draft.id}`)).statusCode, 409);
    const other = JournalEntry.parse((await createEntry(accountant, { lines: [line(acc.cash_bank!, '1.00')] })).json());
    assert.equal((await accountant.delete(`${base()}/journal-entries/${other.id}`)).statusCode, 200);
  });

  test('a reversal is built by the core: negated lines, linked, only once, not before the original', async () => {
    const original = JournalEntry.parse((await createEntry(owner, { post: true, date: '2026-11-21', source: { type: 'invoice', id: 'INV-9' },
      lines: [line(acc.cash_bank!, '80.00'), line(acc.sales!, '-80.00')] })).json());
    const early = await owner.post(`${base()}/journal-entries/${original.id}/reverse`, { date: '2026-11-20' });
    assert.equal(early.statusCode, 400);
    const r = await owner.post(`${base()}/journal-entries/${original.id}/reverse`, { date: '2026-11-22' });
    assert.equal(r.statusCode, 201, r.body);
    const rev = JournalEntry.parse(r.json());
    assert.equal(rev.reversalOf, original.id);
    assert.equal(rev.status, 'posted');
    assert.deepEqual(rev.lines.map((l) => l.amount), ['-80.00', '80.00']);
    assert.deepEqual(rev.source, { type: 'invoice', id: 'INV-9' });
    const twice = await owner.post(`${base()}/journal-entries/${original.id}/reverse`, { date: '2026-11-23' });
    assert.equal(twice.statusCode, 409);
    const reread = JournalEntry.parse((await owner.get(`${base()}/journal-entries/${original.id}`)).json());
    assert.equal(reread.reversedBy, rev.id);
  });

  test('with approval required: submit, approval by someone else, then post', async () => {
    assert.equal((await owner.patch(`${base()}/ledger/settings`, { requireApproval: true })).statusCode, 200);
    const direct = await createEntry(accountant, { post: true, lines: [line(acc.cash_bank!, '9.00'), line(acc.sales!, '-9.00')] });
    assert.equal(direct.statusCode, 409);
    assert.equal(direct.json().error.code, 'approval_required');
    const draft = JournalEntry.parse((await createEntry(accountant, { lines: [line(acc.cash_bank!, '9.00'), line(acc.sales!, '-9.00')] })).json());
    assert.equal((await accountant.post(`${base()}/journal-entries/${draft.id}/submit`)).json().status, 'pending_approval');
    assert.equal((await accountant.post(`${base()}/journal-entries/${draft.id}/approve`)).statusCode, 403);
    assert.equal((await admin.post(`${base()}/journal-entries/${draft.id}/approve`)).json().status, 'approved');
    assert.equal((await accountant.post(`${base()}/journal-entries/${draft.id}/post`)).json().status, 'posted');
    const own = JournalEntry.parse((await createEntry(admin, { lines: [line(acc.cash_bank!, '2.00'), line(acc.sales!, '-2.00')] })).json());
    await admin.post(`${base()}/journal-entries/${own.id}/submit`);
    const self = await admin.post(`${base()}/journal-entries/${own.id}/approve`);
    assert.equal(self.statusCode, 403);
    assert.equal(self.json().error.code, 'approver_must_differ');
    assert.equal((await admin.post(`${base()}/journal-entries/${own.id}/reject`)).json().status, 'draft');
    await owner.patch(`${base()}/ledger/settings`, { requireApproval: false });
  });

  test('the period lock blocks posting and reopening needs a reason that is audited', async () => {
    assert.equal((await accountant.put(`${base()}/ledger/lock-date`, { lockedThrough: '2026-11-15' })).statusCode, 403);
    const lock = await owner.put(`${base()}/ledger/lock-date`, { lockedThrough: '2026-11-15' });
    assert.equal(lock.statusCode, 200, lock.body);
    assert.equal(LedgerSettings.parse(lock.json()).lockedThrough, '2026-11-15');
    const r = await createEntry(owner, { post: true, date: '2026-11-10', lines: [line(acc.cash_bank!, '1.00'), line(acc.sales!, '-1.00')] });
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().error.code, 'period_locked');
    const noReason = await owner.put(`${base()}/ledger/lock-date`, { lockedThrough: '2026-11-01' });
    assert.equal(noReason.statusCode, 400);
    assert.equal(noReason.json().error.code, 'reopen_reason_required');
    assert.equal((await owner.put(`${base()}/ledger/lock-date`, { lockedThrough: null, reason: 'audit adjustment' })).statusCode, 200);
    const audit = (await owner.get(`${base()}/audit`)).json() as { action: string; metadata: Record<string, unknown> }[];
    const reopened = audit.find((e) => e.action === 'period.reopened');
    assert.deepEqual(reopened?.metadata, { from: '2026-11-15', to: null, reason: 'audit adjustment' });
  });

  test('accounts with history cannot be deleted; archived accounts cannot be posted to', async () => {
    const del = await owner.delete(`${base()}/accounts/${acc.cash_bank}`);
    assert.equal(del.statusCode, 409);
    assert.equal(del.json().error.code, 'account_has_history');
    await owner.post(`${base()}/accounts/${acc.hosting2}/archive`);
    const r = await createEntry(owner, { post: true, lines: [line(acc.hosting2!, '3.00'), line(acc.cash_bank!, '-3.00')] });
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().error.code, 'account_archived');
  });

  test('the account ledger shows lines with a running balance as text', async () => {
    const r = await owner.get(`${base()}/accounts/${acc.cash_bank}/ledger`);
    assert.equal(r.statusCode, 200);
    const ledger = AccountLedger.parse(r.json());
    let running = 0n;
    for (const l of ledger.lines) {
      running += BigInt(l.amount.replace('.', ''));
      assert.equal(BigInt(l.balance.replace('.', '')), running);
    }
    assert.equal(ledger.balance, ledger.lines.at(-1)?.balance ?? '0.00');
  });

  test('viewers can read the journal but cannot write it', async () => {
    assert.equal((await viewer.get(`${base()}/journal-entries`)).statusCode, 200);
    assert.equal((await createEntry(viewer, { lines: [line(acc.cash_bank!, '1.00'), line(acc.sales!, '-1.00')] })).statusCode, 403);
    assert.equal((await viewer.post(`${base()}/accounts`, { code: '7777', name: 'x', type: 'expense', subtype: 'admin' })).statusCode, 403);
  });

  test('an account of another tenant cannot be used', async () => {
    const r = await createEntry(outsider, { lines: [line(acc.cash_bank!, '1'), line(acc.sales!, '-1')] }, otherOrg);
    assert.equal(r.statusCode, 400);
    const count = await db.owner.query(`select count(*)::int as n from journal_entry where tenant_id = $1 and status = 'draft'`, [otherOrg]);
    assert.equal(count.rows[0].n, 0);
  });
});

describe('review fixes (M2 verification)', () => {
  test('the subtype of an account with history cannot be changed through the API', async () => {
    const e = await createEntry(owner, { post: true, date: '2026-11-27', lines: [line(acc.retained_earnings!, '-5.00'), line(acc.cash_bank!, '5.00')] });
    assert.equal(e.statusCode, 201, e.body);
    const r = await owner.patch(`${base()}/accounts/${acc.retained_earnings}`, { subtype: 'current_earnings' });
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'account_subtype_locked');
  });

  test('four eyes: an admin who rewrote the lines cannot submit and approve', async (t) => {
    t.after(async () => { await owner.patch(`${base()}/ledger/settings`, { requireApproval: false }); });
    assert.equal((await owner.patch(`${base()}/ledger/settings`, { requireApproval: true })).statusCode, 200);
    const draft = JournalEntry.parse((await createEntry(accountant, { lines: [line(acc.cash_bank!, '10.00'), line(acc.sales!, '-10.00')] })).json());
    const edited = await admin.patch(`${base()}/journal-entries/${draft.id}`, { lines: [line(acc.cash_bank!, '99999.00'), line(acc.sales!, '-99999.00')] });
    assert.equal(edited.statusCode, 200, edited.body);
    assert.equal((await admin.post(`${base()}/journal-entries/${draft.id}/submit`)).statusCode, 200);
    const self = await admin.post(`${base()}/journal-entries/${draft.id}/approve`);
    assert.equal(self.statusCode, 403);
    assert.equal(self.json().error.code, 'approver_must_differ');
    assert.equal((await owner.post(`${base()}/journal-entries/${draft.id}/approve`)).statusCode, 200);
    // Düzenleyen göndermese de onaylayamaz.
    const second = JournalEntry.parse((await createEntry(accountant, { lines: [line(acc.cash_bank!, '11.00'), line(acc.sales!, '-11.00')] })).json());
    await admin.patch(`${base()}/journal-entries/${second.id}`, { lines: [line(acc.cash_bank!, '88888.00'), line(acc.sales!, '-88888.00')] });
    assert.equal((await accountant.post(`${base()}/journal-entries/${second.id}/submit`)).statusCode, 200);
    const editor = await admin.post(`${base()}/journal-entries/${second.id}/approve`);
    assert.equal(editor.statusCode, 403);
    assert.equal(editor.json().error.code, 'approver_must_differ');
    await owner.patch(`${base()}/ledger/settings`, { requireApproval: false });
  });

  test('amounts that do not fit 64-bit minor units are a 400, not a 500', async () => {
    for (const amount of ['999999999999999999.00', '92233720368547758.08', '1000000000000000']) {
      const r = await createEntry(owner, { lines: [line(acc.cash_bank!, amount), line(acc.sales!, `-${amount}`)] });
      assert.equal(r.statusCode, 400, `${amount}: ${r.body}`);
    }
  });

  test('account and entry totals beyond int64 are exact strings', async () => {
    const big = '999999999999999.99'; // 15 hane tam kısım: tek satır sınırın altında
    const n = 100; // 100 satır toplamı int64'ü aşar
    const lines = [...Array(n)].flatMap(() => [line(acc.prepayment!, big), line(acc.sales!, `-${big}`)]);
    const r = await createEntry(owner, { post: true, date: '2026-11-27', lines });
    assert.equal(r.statusCode, 201, r.body.slice(0, 300));
    const ledger = AccountLedger.parse((await owner.get(`${base()}/accounts/${acc.prepayment}/ledger`)).json());
    assert.equal(ledger.balance, '99999999999999999.00');
    const list = (await owner.get(`${base()}/journal-entries`)).json() as { id: string; total: string }[];
    assert.equal(list.find((e) => e.id === r.json().id)?.total, '99999999999999999.00');
  });

  test('dates outside a sensible range are a 400, not a 500', async () => {
    for (const date of ['0000-01-01', '1899-12-31', '2201-01-01']) {
      const r = await createEntry(owner, { date, lines: [line(acc.cash_bank!, '1.00'), line(acc.sales!, '-1.00')] });
      assert.equal(r.statusCode, 400, `${date}: ${r.body}`);
    }
    assert.equal((await owner.put(`${base()}/ledger/lock-date`, { lockedThrough: '0000-01-01' })).statusCode, 400);
    const posted = JournalEntry.parse((await createEntry(owner, { post: true, date: '2026-11-27', lines: [line(acc.cash_bank!, '2.00'), line(acc.sales!, '-2.00')] })).json());
    assert.equal((await owner.post(`${base()}/journal-entries/${posted.id}/reverse`, { date: '0000-01-01' })).statusCode, 400);
  });

  test('replaying a reversal with the same key returns the first result; another entry with that key is a conflict', async () => {
    const mk = async () => JournalEntry.parse((await createEntry(owner, { post: true, date: '2026-11-27', lines: [line(acc.cash_bank!, '3.00'), line(acc.sales!, '-3.00')] })).json());
    const a = await mk();
    const b = await mk();
    const body = { date: '2026-11-28', idempotencyKey: 'reverse-a' };
    const first = await owner.post(`${base()}/journal-entries/${a.id}/reverse`, body);
    assert.equal(first.statusCode, 201, first.body);
    const again = await owner.post(`${base()}/journal-entries/${a.id}/reverse`, body);
    assert.equal(again.statusCode, 200, again.body);
    assert.deepEqual(again.json(), first.json());
    const other = await owner.post(`${base()}/journal-entries/${b.id}/reverse`, body);
    assert.equal(other.statusCode, 409);
    assert.equal(other.json().error.code, 'idempotency_conflict');
  });

  test('a posted entry on an archived account can still be reversed through the API', async () => {
    const acct = Account.parse((await owner.post(`${base()}/accounts`, { code: '6890', name: 'Old cost', type: 'expense', subtype: 'other_expense' })).json());
    const e = JournalEntry.parse((await createEntry(owner, { post: true, date: '2026-11-27', lines: [line(acct.id, '4.00'), line(acc.cash_bank!, '-4.00')] })).json());
    await owner.post(`${base()}/accounts/${acct.id}/archive`);
    const blocked = await createEntry(owner, { post: true, date: '2026-11-27', lines: [line(acct.id, '1.00'), line(acc.cash_bank!, '-1.00')] });
    assert.equal(blocked.statusCode, 409);
    const rev = await owner.post(`${base()}/journal-entries/${e.id}/reverse`, { date: '2026-11-28' });
    assert.equal(rev.statusCode, 201, rev.body);
  });
});

