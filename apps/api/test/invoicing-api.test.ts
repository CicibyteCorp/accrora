// Fatura ve borçlar — API katmanı. Kabul: fatura + tahsilat geliri iki kez yazmaz (A18).
// Yaşlandırma beklenen değerleri aşağıda elle hesaplandı (asOf 2026-12-31, USD):
//   Acme  I1 2026-12-01 vade 2026-12-31 100.00                       → güncel (0 gün)          100.00
//         I2 2026-11-01 vade 2026-11-30 250.00, tahsilat 50.00       → 31 gün (31–60)          200.00
//         I3 2026-09-01 vade 2026-09-15 300.00                       → 15+31+30+31 = 107 (90+) 300.00
//         I1'e 2027-01-02 tarihli 20.00 tahsilat                      → asOf sonrası, sayılmaz
//   Beta  I4 2026-10-01 vade 2026-10-20 80.00, dekont 30.00          → 11+30+31 = 72 (61–90)    50.00
//         I5 2026-12-10 vade 2026-12-20 40.00                        → 11 gün (1–30)            40.00
//         I6 tamamen tahsil edildi, I7 iptal edildi, I8 2027-01-05'te kesildi → yok
//   Toplam: güncel 100.00, 1–30 40.00, 31–60 200.00, 61–90 50.00, 90+ 300.00 = 690.00
//   Alacak hesabı defter bakiyesi 690.00 → fark 0.00. Elle 15.00 borç kaydı → defter 705.00, fark 15.00.
//   Tedarikçi: 120.00, vade 2026-12-01, ödeme 20.00 → 30 gün (1–30) 100.00; borç hesabı 100.00.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, AgingReport, IncomeStatement, Invoice, PaymentView, TrialBalance } from '@accrora/api-client/contract';
import { addMember, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, signUp, type Session, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let viewer: Session;
let outsider: Session;
let org: string;
const acc: Record<string, string> = {};
const people: Record<string, string> = {};
const base = () => `/v1/organizations/${org}`;

async function contactOf(kind: string, name: string) {
  const r = await owner.post(`${base()}/contacts`, { kind, name });
  assert.equal(r.statusCode, 201, r.body);
  return r.json().id as string;
}

function salesBody(o: { contact?: string | undefined; issueDate?: string; dueDate?: string; lines?: object[]; notes?: string; key?: string } = {}) {
  return {
    kind: 'sales', contactId: o.contact ?? people.acme, issueDate: o.issueDate ?? '2026-11-01', dueDate: o.dueDate ?? '2026-11-30',
    lines: o.lines ?? [{ description: 'Danışmanlık', accountId: acc['4000'], quantity: 2, unitPrice: '500.00' }],
    ...(o.notes !== undefined ? { notes: o.notes } : {}), ...(o.key ? { idempotencyKey: o.key } : {}),
  };
}

async function create(body: object, s: Session = owner) {
  const r = await s.post(`${base()}/invoices`, body);
  assert.equal(r.statusCode, 201, r.body);
  return Invoice.parse(r.json());
}
async function issue(id: string) {
  const r = await owner.post(`${base()}/invoices/${id}/post`);
  assert.equal(r.statusCode, 200, r.body);
  return Invoice.parse(r.json());
}
async function pay(id: string, amount: string, date = '2026-11-10', cash = acc['1010']) {
  const r = await owner.post(`${base()}/invoices/${id}/payments`, { date, amount, cashAccountId: cash });
  assert.equal(r.statusCode, 201, r.body);
  return PaymentView.parse(r.json());
}
const get = async (id: string) => Invoice.parse((await owner.get(`${base()}/invoices/${id}`)).json());

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@invoices.test');
  viewer = await signUp(t, 'viewer@invoices.test');
  outsider = await signUp(t, 'outsider@invoices.test');
  org = (await owner.post('/v1/organizations', { displayName: 'Fatura Ltd', baseCurrency: 'USD', locale: 'tr', timezone: 'UTC' })).json().id;
  for (const a of Account.array().parse((await owner.post(`${base()}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json())) acc[a.code] = a.id;
  const ownerId = (await owner.get(`${base()}/members`)).json()[0].userId;
  const viewerId = (await viewer.get('/v1/me')).json().user.id;
  await addMember(db, ownerId, org, viewerId, 'viewer@invoices.test', 'viewer');
  people.acme = await contactOf('customer', 'Acme Ağ Hizmetleri');
  people.beta = await contactOf('both', 'Beta Şirketi');
  people.vendor = await contactOf('vendor', 'Bulut Sağlayıcı');
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('A18 acceptance: invoice + receipt never posts revenue twice', () => {
  test('issue → partial receipt → final receipt: revenue once, receivable cleared, cash equals the invoice', async () => {
    const inv = await create(salesBody({ lines: [
      { description: 'Hizmet', accountId: acc['4000'], quantity: 3, unitPrice: '1000.00' },
      { description: 'KDV', accountId: acc['2300'], unitPrice: '600.00', isTax: true },
    ] }));
    assert.equal(inv.number, null, 'a draft has no number');
    assert.equal(inv.status, 'draft');
    assert.equal(inv.total, '3600.00');
    const issued = await issue(inv.id);
    assert.match(issued.number!, /^INV-\d{6}$/);
    assert.equal(issued.status, 'issued');
    const p1 = await pay(inv.id, '1000.00');
    assert.equal(p1.status, 'posted');
    assert.equal((await get(inv.id)).status, 'partially_paid');
    await pay(inv.id, '2600.00', '2026-11-20');
    const done = await get(inv.id);
    assert.equal(done.status, 'paid');
    assert.equal(done.open, '0.00');
    const is = IncomeStatement.parse((await owner.get(`${base()}/reports/income-statement?from=2026-01-01&to=2026-12-31`)).json());
    assert.equal(is.totalIncome, '3000.00', 'revenue is the invoice net, once; the receipt adds no revenue');
    const tb = TrialBalance.parse((await owner.get(`${base()}/reports/trial-balance?asOf=2026-12-31`)).json());
    const row = (code: string) => tb.rows.find((r) => r.code === code);
    assert.equal(row('1200')?.debit ?? '0.00', '0.00');
    assert.equal(row('1200')?.credit ?? '0.00', '0.00');
    assert.equal(row('1010')!.debit, '3600.00');
    assert.equal(row('2300')!.credit, '600.00');
    assert.equal(tb.balanced, true);
    // Her kaydın kaynağı belgeye bağlı (A13).
    const entries = await db.owner.query(`select source_type, count(*)::int as n from journal_entry where tenant_id = $1 and status = 'posted' group by 1 order by 1`, [org]);
    assert.deepEqual(entries.rows, [{ source_type: 'customer_receipt', n: 2 }, { source_type: 'sales_invoice', n: 1 }]);
  });
});

describe('status, credit notes, voids', () => {
  test('overdue is computed from the due date, never stored', async () => {
    const late = await issue((await create(salesBody({ issueDate: '2020-01-01', dueDate: '2020-01-31' }))).id);
    assert.equal(late.overdue, true);
    const future = await issue((await create(salesBody({ issueDate: '2026-11-01', dueDate: '2199-01-01' }))).id);
    assert.equal(future.overdue, false);
    await pay(late.id, '1000.00', '2020-02-01');
    assert.equal((await get(late.id)).overdue, false, 'a paid invoice is not overdue');
  });

  test('a credit note has its own series, reverses revenue and cannot exceed the open balance', async () => {
    const inv = await issue((await create(salesBody())).id);
    await pay(inv.id, '400.00');
    const tooMuch = await owner.post(`${base()}/invoices/${inv.id}/credit-notes`, { issueDate: '2026-11-15', lines: [{ accountId: acc['4900'], unitPrice: '600.01' }] });
    assert.equal(tooMuch.statusCode, 409, tooMuch.body);
    assert.equal(tooMuch.json().error.code, 'credit_exceeds_open_balance');
    const cn = await owner.post(`${base()}/invoices/${inv.id}/credit-notes`, { issueDate: '2026-11-15', lines: [{ description: 'İade', accountId: acc['4900'], unitPrice: '600.00' }] });
    assert.equal(cn.statusCode, 201, cn.body);
    const draft = Invoice.parse(cn.json());
    assert.equal(draft.kind, 'credit_note');
    assert.equal(draft.number, null);
    const issued = await issue(draft.id);
    assert.match(issued.number!, /^CN-\d{6}$/);
    assert.equal(issued.originalInvoice?.id, inv.id);
    const after = await get(inv.id);
    assert.equal(after.status, 'paid');
    assert.equal(after.credited, '600.00');
    assert.equal(after.open, '0.00');
    // Tamamen dekontla kapanan fatura "credited".
    const full = await issue((await create(salesBody())).id);
    const fullCn = Invoice.parse((await owner.post(`${base()}/invoices/${full.id}/credit-notes`, { issueDate: '2026-11-15', lines: [{ accountId: acc['4000'], unitPrice: '1000.00' }] })).json());
    await issue(fullCn.id);
    assert.equal((await get(full.id)).status, 'credited');
  });

  test('over-allocation is refused; voiding a payment restores the state; a payment is voided once', async () => {
    const inv = await issue((await create(salesBody())).id);
    const over = await owner.post(`${base()}/invoices/${inv.id}/payments`, { date: '2026-11-10', amount: '1000.01', cashAccountId: acc['1010'] });
    assert.equal(over.statusCode, 409);
    assert.equal(over.json().error.code, 'payment_exceeds_open_balance');
    const p = await pay(inv.id, '1000.00');
    assert.equal((await get(inv.id)).status, 'paid');
    const v = await owner.post(`${base()}/payments/${p.id}/void`, { date: '2026-11-12', reason: 'yanlış hesap' });
    assert.equal(v.statusCode, 200, v.body);
    assert.equal(PaymentView.parse(v.json()).status, 'voided');
    const restored = await get(inv.id);
    assert.equal(restored.status, 'issued');
    assert.equal(restored.open, '1000.00');
    const again = await owner.post(`${base()}/payments/${p.id}/void`, { date: '2026-11-12' });
    assert.equal(again.statusCode, 409, again.body);
    assert.equal(restored.payments.length, 1, 'the voided payment stays in history');
    // Ödemesi olan fatura iptal edilemez; ödemesiz fatura iptal edilir ve iptal kesindir.
    const withPay = await issue((await create(salesBody())).id);
    await pay(withPay.id, '10.00');
    const blocked = await owner.post(`${base()}/invoices/${withPay.id}/void`, { date: '2026-11-20' });
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.json().error.code, 'invoice_has_payments');
    const voided = await owner.post(`${base()}/invoices/${inv.id}/void`, { date: '2026-11-20' });
    assert.equal(voided.statusCode, 200, voided.body);
    const vi = Invoice.parse(voided.json());
    assert.equal(vi.status, 'voided');
    const reverseVoid = await owner.post(`${base()}/journal-entries/${vi.voidEntryId}/reverse`, { date: '2026-11-21' });
    assert.equal(reverseVoid.statusCode, 409);
    assert.equal(reverseVoid.json().error.code, 'document_void_final');
    const payVoided = await owner.post(`${base()}/invoices/${inv.id}/payments`, { date: '2026-11-22', amount: '1.00', cashAccountId: acc['1010'] });
    assert.equal(payVoided.statusCode, 409);
  });

  test('an invoice or payment entry cannot be reversed from the general journal, nor edited there', async () => {
    const inv = await issue((await create(salesBody())).id);
    const p = await pay(inv.id, '100.00');
    for (const entryId of [inv.journalEntryId, p.journalEntryId]) {
      const r = await owner.post(`${base()}/journal-entries/${entryId}/reverse`, { date: '2026-11-25' });
      assert.equal(r.statusCode, 409, r.body);
      assert.equal(r.json().error.code, 'linked_entry_reverse_forbidden');
    }
    // Taslağın kaydını genel yevmiyeden düzenleyip faturadan kesmek: uyuşmazlık, kesilmez.
    const draft = await create(salesBody());
    const patched = await owner.patch(`${base()}/journal-entries/${draft.journalEntryId}`, { lines: [{ accountId: acc['1200'], amount: '1.00' }, { accountId: acc['4000'], amount: '-1.00' }] });
    assert.equal(patched.statusCode, 200, patched.body);
    const post = await owner.post(`${base()}/invoices/${draft.id}/post`);
    assert.equal(post.statusCode, 409);
    assert.equal(post.json().error.code, 'invoice_mismatch');
    assert.equal((await get(draft.id)).number, null);
    // Genel yevmiyede sahte kaynaklı kayıt kesinleşmez.
    const fake = await owner.post(`${base()}/journal-entries`, { date: '2026-11-25', post: true, source: { type: 'customer_receipt', id: p.id },
      lines: [{ accountId: acc['1010'], amount: '5.00' }, { accountId: acc['1200'], amount: '-5.00' }] });
    assert.equal(fake.statusCode, 409, fake.body);
  });

  test('with approval required: issuing needs another approver, the number comes only at posting, the pending reversal path is closed', async () => {
    const approvals = (await owner.post('/v1/organizations', { displayName: 'Onaylı', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id as string;
    const a: Record<string, string> = {};
    for (const x of Account.array().parse((await owner.post(`/v1/organizations/${approvals}/accounts/apply-template`, { templateKey: 'simple', confirm: true })).json())) a[x.code] = x.id;
    const cust = (await owner.post(`/v1/organizations/${approvals}/contacts`, { kind: 'customer', name: 'C' })).json().id;
    const issued = Invoice.parse((await owner.post(`/v1/organizations/${approvals}/invoices`, { ...salesBody({ contact: cust, lines: [{ accountId: a['4000'], unitPrice: '10.00' }] }) })).json());
    await owner.post(`/v1/organizations/${approvals}/invoices/${issued.id}/post`);
    assert.equal((await owner.patch(`/v1/organizations/${approvals}/ledger/settings`, { requireApproval: true })).statusCode, 200);
    const draft = Invoice.parse((await owner.post(`/v1/organizations/${approvals}/invoices`, salesBody({ contact: cust, lines: [{ accountId: a['4000'], unitPrice: '20.00' }] }))).json());
    const direct = await owner.post(`/v1/organizations/${approvals}/invoices/${draft.id}/post`);
    assert.equal(direct.statusCode, 409);
    assert.equal(direct.json().error.code, 'approval_required');
    const submitted = Invoice.parse((await owner.post(`/v1/organizations/${approvals}/invoices/${draft.id}/submit`)).json());
    assert.equal(submitted.status, 'pending_approval');
    assert.equal(submitted.number, null);
    const self = await owner.post(`/v1/organizations/${approvals}/invoices/${draft.id}/approve`);
    assert.equal(self.statusCode, 403);
    const edit = await owner.patch(`/v1/organizations/${approvals}/invoices/${draft.id}`, { notes: 'after submit' });
    assert.equal(edit.statusCode, 409);
    // Genel yevmiyeden ters kayıt onay bekleyen yolda da baştan reddedilir.
    const rev = await owner.post(`/v1/organizations/${approvals}/journal-entries/${issued.journalEntryId}/reverse`, { date: '2026-11-25' });
    assert.equal(rev.statusCode, 409);
    const pending = await db.owner.query(`select count(*)::int as n from journal_entry where tenant_id = $1 and entry_type = 'reversal'`, [approvals]);
    assert.equal(pending.rows[0].n, 0);
    // Ödeme de onaya düşer.
    const p = await owner.post(`/v1/organizations/${approvals}/invoices/${issued.id}/payments`, { date: '2026-11-10', amount: '5.00', cashAccountId: a['1010'] });
    assert.equal(p.statusCode, 201, p.body);
    assert.equal(PaymentView.parse(p.json()).status, 'pending_approval');
  });
});

describe('idempotency, boundaries and roles', () => {
  test('the same key with the same body returns the same invoice (200); a different body is 409; concurrent requests make one', async () => {
    const body = salesBody({ key: 'inv-key-1' });
    const first = await owner.post(`${base()}/invoices`, body);
    assert.equal(first.statusCode, 201);
    const again = await owner.post(`${base()}/invoices`, body);
    assert.equal(again.statusCode, 200);
    assert.equal(again.json().id, first.json().id);
    const changed = await owner.post(`${base()}/invoices`, { ...body, notes: 'different' });
    assert.equal(changed.statusCode, 409);
    assert.equal(changed.json().error.code, 'idempotency_conflict');
    const parallel = salesBody({ key: 'inv-key-parallel' });
    const results = await Promise.all([1, 2, 3].map(() => owner.post(`${base()}/invoices`, parallel)));
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 200, 201]);
    assert.equal(new Set(results.map((r) => r.json().id)).size, 1);
    const inv = await issue(first.json().id);
    const payBody = { date: '2026-11-10', amount: '10.00', cashAccountId: acc['1010'], idempotencyKey: 'pay-key' };
    const pays = await Promise.all([1, 2].map(() => owner.post(`${base()}/invoices/${inv.id}/payments`, payBody)));
    assert.deepEqual(pays.map((r) => r.statusCode).sort(), [200, 201]);
    assert.equal((await get(inv.id)).paid, '10.00');
    const payChanged = await owner.post(`${base()}/invoices/${inv.id}/payments`, { ...payBody, amount: '11.00' });
    assert.equal(payChanged.statusCode, 409);
  });

  test('boundary inputs never produce a 5xx', async () => {
    const max15 = '999999999999999.99';
    const rtl = String.fromCharCode(0x202e) + 'evil' + String.fromCharCode(0x05d0, 0x05d1, 0x0627);
    const cases: [object, number][] = [
      [salesBody({ lines: [{ accountId: acc['4000'], quantity: 1_000_000, unitPrice: max15 }] }), 400],
      [salesBody({ lines: [{ accountId: acc['4000'], quantity: 1000, unitPrice: '92233720368547.75' }, { accountId: acc['4000'], quantity: 1000, unitPrice: '92233720368547.75' }] }), 400],
      [salesBody({ lines: [{ accountId: acc['4000'], unitPrice: '0.00' }] }), 400],
      [salesBody({ lines: [{ accountId: acc['4000'], unitPrice: '-5.00' }] }), 400],
      [salesBody({ lines: [{ accountId: acc['4000'], unitPrice: '1.001' }] }), 400],
      [salesBody({ lines: [{ accountId: acc['4000'], unitPrice: '1e5' }] }), 400],
      [salesBody({ lines: [{ accountId: acc['4000'], quantity: 1.5, unitPrice: '1.00' }] }), 400],
      [salesBody({ issueDate: '1899-12-31' }), 400],
      [salesBody({ dueDate: '2201-01-01' }), 400],
      [salesBody({ issueDate: '2026-02-30' }), 400],
      [salesBody({ issueDate: '2026-11-10', dueDate: '2026-11-01' }), 400],
      [salesBody({ lines: Array.from({ length: 201 }, () => ({ accountId: acc['4000'], unitPrice: '1.00' })) }), 400],
      [salesBody({ lines: [] }), 400],
      [salesBody({ notes: 'x'.repeat(2001) }), 400],
      [salesBody({ notes: 'a' + String.fromCharCode(0) + 'b' }), 400],
      [salesBody({ lines: [{ accountId: acc['4000'], unitPrice: '1.00', description: 'x'.repeat(501) }] }), 400],
      [{ ...salesBody(), number: 5 }, 400],
      [{ ...salesBody(), journalEntryId: acc['4000'] }, 400],
      [{ ...salesBody(), kind: 'credit_note' }, 400],
      [{ ...salesBody(), contactId: 'not-a-uuid' }, 400],
      [{ ...salesBody(), contactId: '00000000-0000-4000-8000-000000000000' }, 400],
      [salesBody({ lines: [{ accountId: '00000000-0000-4000-8000-000000000000', unitPrice: '1.00' }] }), 400],
      [salesBody({ lines: [{ accountId: acc['6000'], unitPrice: '1.00' }] }), 400],
      [salesBody({ lines: [{ accountId: acc['2300'], unitPrice: '1.00', isTax: true }] }), 400],
      [salesBody({ contact: people.vendor }), 400],
      [salesBody({ notes: rtl.repeat(200), lines: [{ accountId: acc['4000'], unitPrice: '1.00', description: 'ğüşıöç İ ' + rtl + ' ' + 'W'.repeat(400) }] }), 201],
      [salesBody({ lines: Array.from({ length: 200 }, (_, i) => ({ accountId: acc['4000'], unitPrice: '0.01', description: `satır ${i}` })) }), 201],
      [salesBody({ lines: [{ accountId: acc['4000'], quantity: 100, unitPrice: '922337203685477.58' }] }), 201],
      [salesBody({ lines: [{ accountId: acc['4000'], quantity: 100, unitPrice: '922337203685477.59' }] }), 400],
    ];
    for (const [body, status] of cases) {
      const r = await owner.post(`${base()}/invoices`, body);
      assert.equal(r.statusCode, status, `${JSON.stringify(body).slice(0, 160)} → ${r.statusCode} ${r.body.slice(0, 200)}`);
    }
    for (const [path, body] of [
      ['payments', { date: '2026-11-10', amount: '99999999999999999999', cashAccountId: acc['1010'] }],
      ['payments', { date: '9999-01-01', amount: '1.00', cashAccountId: acc['1010'] }],
      ['payments', { date: '2026-11-10', amount: '1.00', cashAccountId: acc['4000'] }],
      ['payments', { date: '2026-11-10', amount: '1.00', cashAccountId: acc['1010'], status: 'posted' }],
      ['credit-notes', { issueDate: '2026-11-10', lines: [{ accountId: acc['4000'], unitPrice: '99999999999999999999' }] }],
      ['void', { date: '2201-01-01' }],
    ] as const) {
      const inv = await issue((await create(salesBody())).id);
      const r = await owner.post(`${base()}/invoices/${inv.id}/${path}`, body);
      assert.ok(r.statusCode >= 400 && r.statusCode < 500, `${path} ${JSON.stringify(body)} → ${r.statusCode} ${r.body}`);
    }
    // Taşan satır hangi satır olduğunu söyleyen 400 alır (veritabanına hiç gitmez).
    const overflow = await owner.post(`${base()}/invoices`, salesBody({ lines: [{ accountId: acc['4000'], quantity: 1_000_000, unitPrice: max15 }] }));
    assert.deepEqual(overflow.json().error, { code: 'invalid_amount', message: 'line 1: the amount is out of range' });
    // Sorgu dizesi gövdenin yerine geçmez; tanımsız tür filtresi 400.
    const viaQuery = await owner.request({ method: 'POST', url: `${base()}/invoices?kind=sales&contactId=${people.acme}`, payload: {} });
    assert.equal(viaQuery.statusCode, 400);
    assert.equal((await owner.get(`${base()}/invoices?kind=nope`)).statusCode, 400);
    assert.equal((await owner.get(`${base()}/invoices/not-a-uuid`)).statusCode, 404);
    assert.equal((await owner.get(`${base()}/reports/ar-aging?asOf=2026-13-01`)).statusCode, 400);
  });

  test('a viewer reads but cannot write; a non-member gets 404; the audit log records the flow', async () => {
    const inv = await issue((await create(salesBody())).id);
    assert.equal((await viewer.get(`${base()}/invoices/${inv.id}`)).statusCode, 200);
    assert.equal((await viewer.get(`${base()}/invoices/${inv.id}/pdf`)).statusCode, 200);
    for (const [method, url, body] of [
      ['POST', `${base()}/invoices`, salesBody()],
      ['PATCH', `${base()}/invoices/${inv.id}`, { notes: 'x' }],
      ['POST', `${base()}/invoices/${inv.id}/post`, undefined],
      ['POST', `${base()}/invoices/${inv.id}/void`, { date: '2026-11-20' }],
      ['POST', `${base()}/invoices/${inv.id}/payments`, { date: '2026-11-10', amount: '1.00', cashAccountId: acc['1010'] }],
      ['POST', `${base()}/invoices/${inv.id}/credit-notes`, { issueDate: '2026-11-10', lines: [{ accountId: acc['4900'], unitPrice: '1.00' }] }],
      ['PUT', `${base()}/invoice-profile`, { legalName: 'x' }],
    ] as const) {
      const r = await viewer.request({ method, url, ...(body ? { payload: body } : {}) });
      assert.equal(r.statusCode, 403, `${method} ${url}: ${r.statusCode}`);
    }
    for (const url of [`${base()}/invoices/${inv.id}`, `${base()}/invoices/${inv.id}/pdf`, `${base()}/invoices`, `${base()}/reports/ar-aging?asOf=2026-12-31`]) {
      assert.equal((await outsider.get(url)).statusCode, 404, url);
    }
    const audit = (await owner.get(`${base()}/audit`)).json() as { action: string }[];
    for (const action of ['invoice.created', 'invoice.issued', 'payment.recorded', 'payment.voided', 'invoice.voided', 'credit_note.created']) {
      assert.ok(audit.some((e) => e.action === action), action);
    }
  });
});

describe('supplier bills', () => {
  test('bill → attachment → partial and final payment; duplicates are shown, not blocked', async () => {
    const body = { kind: 'bill', contactId: people.vendor, issueDate: '2026-11-03', dueDate: '2026-12-03', supplierReference: 'BS-2026-11', terms: 'Net 30',
      lines: [{ description: 'Sunucu', accountId: acc['6050'], unitPrice: '700.00' }, { description: 'KDV', accountId: acc['2300'], unitPrice: '140.00', isTax: true }] };
    const bill = await create(body);
    assert.equal(bill.number, null);
    assert.deepEqual(bill.possibleDuplicates, []);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    const up = await owner.upload(`${base()}/invoices/${bill.id}/attachments`, png, 'fatura ş.png');
    assert.equal(up.statusCode, 201, up.body);
    const evil = await owner.upload(`${base()}/invoices/${bill.id}/attachments`, Buffer.from('<html><script>1</script>'), 'x.html');
    assert.equal(evil.statusCode, 415);
    const download = await owner.get(`${base()}/attachments/${up.json().id}`);
    assert.equal(download.statusCode, 200);
    assert.equal(download.headers['content-security-policy'], "default-src 'none'; sandbox");
    assert.equal((await outsider.get(`${base()}/attachments/${up.json().id}`)).statusCode, 404);
    const recorded = await issue(bill.id);
    assert.equal(recorded.status, 'issued');
    assert.equal(recorded.number, null, 'bills keep the supplier number, no own series');
    const dup = await create({ ...body, supplierReference: ' bs-2026-11 ', issueDate: '2026-11-04' });
    assert.deepEqual(dup.possibleDuplicates.map((d) => d.id), [bill.id]);
    assert.deepEqual((await get(bill.id)).possibleDuplicates.map((d) => d.id), [dup.id]);
    const p1 = await owner.post(`${base()}/invoices/${bill.id}/payments`, { date: '2026-11-20', amount: '400.00', cashAccountId: acc['2100'] });
    assert.equal(p1.statusCode, 201, p1.body);
    assert.equal(PaymentView.parse(p1.json()).kind, 'payment');
    assert.equal((await get(bill.id)).status, 'partially_paid');
    await pay(bill.id, '440.00', '2026-11-25');
    assert.equal((await get(bill.id)).status, 'paid');
    // Satış faturasına ek yüklenmez; dekont tedarikçi faturasına bağlanmaz.
    const s = await create(salesBody());
    assert.equal((await owner.upload(`${base()}/invoices/${s.id}/attachments`, png, 'x.png')).statusCode, 409);
    assert.equal((await owner.post(`${base()}/invoices/${bill.id}/credit-notes`, { issueDate: '2026-11-30', lines: [{ accountId: acc['4900'], unitPrice: '1.00' }] })).statusCode, 400);
    assert.equal((await owner.get(`${base()}/invoices/${bill.id}/pdf`)).statusCode, 409);
  });
});

describe('PDF', () => {
  test('only an issued invoice has a PDF; safe headers; embedded font; no remote resources', async () => {
    await owner.put(`${base()}/invoice-profile`, { legalName: 'Fatura Limited Şirketi', address: 'Çağlayan Mah. Gül Sok. No:1\nİstanbul', taxId: '1234567890' });
    const draft = await create(salesBody({ notes: 'Ödeme: IBAN TR00 0000\nTeşekkürler' }));
    assert.equal((await owner.get(`${base()}/invoices/${draft.id}/pdf`)).statusCode, 409);
    const inv = await issue(draft.id);
    const r = await owner.get(`${base()}/invoices/${inv.id}/pdf`);
    assert.equal(r.statusCode, 200);
    assert.equal(r.headers['content-type'], 'application/pdf');
    assert.match(String(r.headers['content-disposition']), new RegExp(`^attachment; filename="${inv.number}\\.pdf"`));
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['content-security-policy'], "default-src 'none'; sandbox");
    assert.equal(r.headers['cache-control'], 'private, no-store');
    const pdf = r.rawPayload;
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    const raw = pdf.toString('latin1');
    assert.ok(raw.includes('/FontFile2'), 'the font is embedded');
    assert.ok(!/\/URI|\/Launch|\/JavaScript|\/JS\b|\/SubmitForm|\/GoToR|https?:\/\//.test(raw), 'no links, actions or remote references');
    assert.ok(pdf.length < 512 * 1024, `bounded size: ${pdf.length}`);
  });
});

describe('aging (ledger only, A22)', () => {
  let agingOrg: string;
  const a: Record<string, string> = {};
  const ab = () => `/v1/organizations/${agingOrg}`;
  async function inv(contact: string, issueDate: string, dueDate: string, amount: string) {
    const r = await owner.post(`${ab()}/invoices`, { kind: 'sales', contactId: contact, issueDate, dueDate, lines: [{ accountId: a['4000'], unitPrice: amount }] });
    assert.equal(r.statusCode, 201, r.body);
    const p = await owner.post(`${ab()}/invoices/${r.json().id}/post`);
    assert.equal(p.statusCode, 200, p.body);
    return Invoice.parse(p.json());
  }
  async function receipt(id: string, amount: string, date: string) {
    const r = await owner.post(`${ab()}/invoices/${id}/payments`, { date, amount, cashAccountId: a['1010'] });
    assert.equal(r.statusCode, 201, r.body);
  }

  before(async () => {
    agingOrg = (await owner.post('/v1/organizations', { displayName: 'Yaşlandırma', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id;
    for (const x of Account.array().parse((await owner.post(`${ab()}/accounts/apply-template`, { templateKey: 'simple', confirm: true })).json())) a[x.code] = x.id;
    const acme = (await owner.post(`${ab()}/contacts`, { kind: 'customer', name: 'Acme' })).json().id;
    const beta = (await owner.post(`${ab()}/contacts`, { kind: 'customer', name: '=HYPERLINK("http://x")' })).json().id;
    const vendor = (await owner.post(`${ab()}/contacts`, { kind: 'vendor', name: 'Vendor' })).json().id;
    const i1 = await inv(acme, '2026-12-01', '2026-12-31', '100.00');
    const i2 = await inv(acme, '2026-11-01', '2026-11-30', '250.00');
    await receipt(i2.id, '50.00', '2026-12-05');
    await inv(acme, '2026-09-01', '2026-09-15', '300.00');
    const i4 = await inv(beta, '2026-10-01', '2026-10-20', '80.00');
    const cn = await owner.post(`${ab()}/invoices/${i4.id}/credit-notes`, { issueDate: '2026-10-25', lines: [{ accountId: a['4900'], unitPrice: '30.00' }] });
    assert.equal((await owner.post(`${ab()}/invoices/${cn.json().id}/post`)).statusCode, 200);
    await inv(beta, '2026-12-10', '2026-12-20', '40.00');
    const i6 = await inv(beta, '2026-08-01', '2026-08-31', '500.00');
    await receipt(i6.id, '500.00', '2026-09-01');
    const i7 = await inv(beta, '2026-08-01', '2026-08-31', '700.00');
    assert.equal((await owner.post(`${ab()}/invoices/${i7.id}/void`, { date: '2026-08-02' })).statusCode, 200);
    await inv(acme, '2027-01-05', '2027-02-05', '900.00');
    await receipt(i1.id, '20.00', '2027-01-02');
    const bill = await owner.post(`${ab()}/invoices`, { kind: 'bill', contactId: vendor, issueDate: '2026-11-01', dueDate: '2026-12-01', supplierReference: 'V1', lines: [{ accountId: a['6000'], unitPrice: '120.00' }] });
    await owner.post(`${ab()}/invoices/${bill.json().id}/post`);
    const bp = await owner.post(`${ab()}/invoices/${bill.json().id}/payments`, { date: '2026-12-02', amount: '20.00', cashAccountId: a['1010'] });
    assert.equal(bp.statusCode, 201, bp.body);
  });

  test('A22 buckets, contacts and totals match the hand-computed values and the ledger', async () => {
    const r = AgingReport.parse((await owner.get(`${ab()}/reports/ar-aging?asOf=2026-12-31`)).json());
    assert.deepEqual(r.totals, { current: '100.00', days_1_30: '40.00', days_31_60: '200.00', days_61_90: '50.00', days_over_90: '300.00', total: '690.00' });
    assert.equal(r.ledgerBalance, '690.00');
    assert.equal(r.difference, '0.00');
    assert.equal(r.consistent, true);
    const acme = r.contacts.find((c) => c.contact.name === 'Acme')!;
    assert.deepEqual({ ...acme, contact: undefined }, { contact: undefined, current: '100.00', days_1_30: '0.00', days_31_60: '200.00', days_61_90: '0.00', days_over_90: '300.00', total: '600.00' });
    const beta = r.contacts.find((c) => c.contact.name !== 'Acme')!;
    assert.equal(beta.total, '90.00');
    assert.deepEqual(r.invoices.map((i) => [i.open, i.bucket, i.daysOverdue]).sort(), [
      ['100.00', 'current', 0], ['200.00', 'days_31_60', 31], ['300.00', 'days_over_90', 107], ['40.00', 'days_1_30', 11], ['50.00', 'days_61_90', 72],
    ].sort());
    const ap = AgingReport.parse((await owner.get(`${ab()}/reports/ap-aging?asOf=2026-12-31`)).json());
    assert.deepEqual([ap.totals.days_1_30, ap.totals.total, ap.ledgerBalance, ap.difference], ['100.00', '100.00', '100.00', '0.00']);
    // asOf geçmişte: 2026-10-31'de I1, I2, I5 henüz kesilmemiş; I6 tahsil edilmiş, I7 iptal.
    const oct = AgingReport.parse((await owner.get(`${ab()}/reports/ar-aging?asOf=2026-10-31`)).json());
    assert.equal(oct.totals.total, '350.00'); // I3 300.00 + I4 50.00 (dekont 2026-10-25)
    assert.equal(oct.consistent, true);
  });

  test('A22 a manual entry on the control account shows a visible difference row; CSV is protected and exact', async () => {
    const manual = await owner.post(`${ab()}/journal-entries`, { date: '2026-12-15', post: true, description: 'manual AR',
      lines: [{ accountId: a['1200'], amount: '15.00' }, { accountId: a['4000'], amount: '-15.00' }] });
    assert.equal(manual.statusCode, 201, manual.body);
    const r = AgingReport.parse((await owner.get(`${ab()}/reports/ar-aging?asOf=2026-12-31`)).json());
    assert.equal(r.totals.total, '690.00');
    assert.equal(r.ledgerBalance, '705.00');
    assert.equal(r.difference, '15.00');
    assert.equal(r.consistent, false);
    const csv = await owner.get(`${ab()}/reports/ar-aging?asOf=2026-12-31&format=csv`);
    assert.equal(csv.statusCode, 200);
    assert.match(String(csv.headers['content-disposition']), /^attachment; filename="ar-aging-2026-12-31\.csv"$/);
    const text = csv.body.replace(/^﻿/, '');
    assert.ok(text.includes(`"'=HYPERLINK(""http://x"")"`), 'formula is neutralised');
    assert.ok(text.includes('"TOTAL","100.00","40.00","200.00","50.00","300.00","690.00"'), text);
    assert.ok(text.includes('"LEDGER BALANCE","","","","","","705.00"'));
    assert.ok(text.includes('"DIFFERENCE WITH LEDGER","","","","","","15.00"'));
  });

  test('large totals beyond 64 bits are written exactly', async () => {
    const big = (await owner.post('/v1/organizations', { displayName: 'Big', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id as string;
    const b: Record<string, string> = {};
    for (const x of Account.array().parse((await owner.post(`/v1/organizations/${big}/accounts/apply-template`, { templateKey: 'simple', confirm: true })).json())) b[x.code] = x.id;
    const c = (await owner.post(`/v1/organizations/${big}/contacts`, { kind: 'customer', name: 'Huge' })).json().id;
    for (let i = 0; i < 2; i++) {
      const r = await owner.post(`/v1/organizations/${big}/invoices`, { kind: 'sales', contactId: c, issueDate: '2026-12-01', dueDate: '2026-12-31',
        lines: [{ accountId: b['4000'], quantity: 100, unitPrice: '922337203685477.58' }] });
      assert.equal(r.statusCode, 201, r.body);
      assert.equal((await owner.post(`/v1/organizations/${big}/invoices/${r.json().id}/post`)).statusCode, 200);
    }
    const r = AgingReport.parse((await owner.get(`/v1/organizations/${big}/reports/ar-aging?asOf=2026-12-31`)).json());
    assert.equal(r.totals.total, '184467440737095516.00');
    assert.equal(r.ledgerBalance, '184467440737095516.00');
    const csv = (await owner.get(`/v1/organizations/${big}/reports/ar-aging?asOf=2026-12-31&format=csv`)).body;
    assert.ok(csv.includes('"184467440737095516.00"'));
  });
});
