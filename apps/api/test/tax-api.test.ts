// G3 vergi oranları (K172–K178, A27–A32) — API katmanı. Elle hesaplanmış değerler (USD, 2 basamak, yarım yukarı, satır başına):
//   Satış: 3 × 33.33 = 99.99 @ %18 → 17.9982 → 18.00;  1 × 0.50 @ %5 → 0.025 → 0.03  → net 100.49, vergi 18.03, toplam 118.52
//   Tedarikçi: 1 × 200.00 @ %18 → 36.00 → toplam 236.00 (vergi borç, borçlar alacak)
//   Gider belgesi (KDV dahil): 118.00 @ %18 → net 100.00, vergi 18.00;  gelir belgesi (hariç): 50.00 @ %20 → 10.00, toplam 60.00
//   JPY: 125 @ %10 → 12.5 → 13;  KWD: 1.234 @ %5 → 0.0617 → 0.062
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, Invoice, LedgerDocument, TaxRate, TaxSummary, TrialBalance } from '@accrora/api-client/contract';
import { EXPORTED_TABLES } from '../src/export.ts';
import { addMember, asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, signUp, type Session, type TestApp } from './helpers/app.ts';
import { parseCsv, unzip } from './helpers/unzip.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let viewer: Session;
let accountant: Session;
let outsider: Session;
let org: string;
let ownerId: string;
const acc: Record<string, string> = {};
const people: Record<string, string> = {};
const base = (o = org) => `/v1/organizations/${o}`;

async function mkRate(body: Record<string, unknown>, s: Session = owner, o = org) {
  const r = await s.post(`${base(o)}/tax-rates`, { kind: 'vat', effectiveFrom: '2026-01-01', ...body });
  assert.equal(r.statusCode, 201, r.body);
  return TaxRate.parse(r.json());
}
async function createInvoice(body: Record<string, unknown>, o = org) {
  const r = await owner.post(`${base(o)}/invoices`, body);
  assert.equal(r.statusCode, 201, r.body);
  return Invoice.parse(r.json());
}
async function postInvoice(id: string, o = org) {
  const r = await owner.post(`${base(o)}/invoices/${id}/post`);
  assert.equal(r.statusCode, 200, r.body);
  return Invoice.parse(r.json());
}
const sales = (lines: object[], issueDate = '2026-11-01') => ({
  kind: 'sales', contactId: people.acme, issueDate, dueDate: '2026-12-31', lines,
});
async function entryLines(entryId: string) {
  const r = await db.owner.query<{ line_no: number; code: string; amount: string }>(
    `select l.line_no, a.code, l.amount_minor::text as amount from journal_line l join account a on a.id = l.account_id
      where l.entry_id = $1 order by l.line_no`, [entryId]);
  return r.rows.map((x) => [x.code, x.amount]);
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@tax.test');
  viewer = await signUp(t, 'viewer@tax.test');
  accountant = await signUp(t, 'accountant@tax.test');
  outsider = await signUp(t, 'outsider@tax.test');
  org = (await owner.post('/v1/organizations', { displayName: 'Vergi Ltd', baseCurrency: 'USD', locale: 'tr', timezone: 'UTC' })).json().id;
  for (const a of Account.array().parse((await owner.post(`${base()}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json())) acc[a.code] = a.id;
  ownerId = (await owner.get(`${base()}/members`)).json()[0].userId;
  await addMember(db, ownerId, org, (await viewer.get('/v1/me')).json().user.id, 'viewer@tax.test', 'viewer');
  await addMember(db, ownerId, org, (await accountant.get('/v1/me')).json().user.id, 'accountant@tax.test', 'accountant');
  for (const [key, kind, name] of [['acme', 'customer', 'Acme'], ['vendor', 'vendor', 'Bulut']] as const) {
    people[key] = (await owner.post(`${base()}/contacts`, { kind, name })).json().id;
  }
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('A27 tax rates: exact decimals, tax accounts, roles', () => {
  test('a rate is an exact decimal string; floats, numbers and out-of-range values are refused', async () => {
    const r = await mkRate({ name: 'KDV 18', rate: '18', accountId: acc['2300'] });
    assert.equal(r.status, 'active');
    assert.equal(r.versions.length, 1);
    assert.equal(r.versions[0]!.rate, '18');
    assert.equal(r.current?.rate, '18');
    assert.equal((await mkRate({ name: 'NY', rate: '8.875', accountId: acc['2300'] })).versions[0]!.rate, '8.875');
    for (const rate of [18, '18.00001', '-1', '101', '1e1', '18,5', '']) {
      const bad = await owner.post(`${base()}/tax-rates`, { name: 'X', kind: 'vat', rate, accountId: acc['2300'], effectiveFrom: '2026-01-01' });
      assert.equal(bad.statusCode, 400, `${JSON.stringify(rate)}: ${bad.body}`);
    }
  });

  test('the tax account must be a tax liability or asset (not cash, receivable, payable, income or equity)', async () => {
    for (const code of ['1010', '1200', '2000', '4000', '3000', '6000']) {
      const r = await owner.post(`${base()}/tax-rates`, { name: 'Y', kind: 'gst', rate: '5', accountId: acc[code], effectiveFrom: '2026-01-01' });
      assert.equal(r.statusCode, 400, code);
      assert.equal(r.json().error.code, 'invalid_tax_account', code);
    }
    await mkRate({ name: 'Input', kind: 'sales_tax', rate: '5', accountId: acc['2200'] });
  });

  test('only owner/admin manage rates; viewer and accountant read; outsider 404; foreign origin 403', async () => {
    const r = await mkRate({ name: 'Roles', rate: '10', accountId: acc['2300'] });
    const body = { name: 'Z', kind: 'vat', rate: '1', accountId: acc['2300'], effectiveFrom: '2026-01-01' };
    for (const s of [viewer, accountant]) {
      assert.equal((await s.post(`${base()}/tax-rates`, body)).statusCode, 403);
      assert.equal((await s.post(`${base()}/tax-rates/${r.id}/versions`, { rate: '2', accountId: acc['2300'], effectiveFrom: '2026-06-01' })).statusCode, 403);
      assert.equal((await s.post(`${base()}/tax-rates/${r.id}/archive`)).statusCode, 403);
      assert.equal((await s.get(`${base()}/tax-rates`)).statusCode, 200);
    }
    assert.equal((await outsider.get(`${base()}/tax-rates`)).statusCode, 404);
    assert.equal((await outsider.post(`${base()}/tax-rates`, body)).statusCode, 404);
    const evil = await owner.request({ method: 'POST', url: `${base()}/tax-rates`, payload: body, headers: { origin: 'https://evil.test' } });
    assert.equal(evil.statusCode, 403);
    assert.equal(evil.json().error.code, 'origin_forbidden');
    assert.equal((await owner.request({ method: 'DELETE', url: `${base()}/tax-rates/${r.id}` })).statusCode, 404, 'no delete route');
  });

  test('every change writes an audit entry', async () => {
    const r = await mkRate({ name: 'Audit', rate: '3', accountId: acc['2300'] });
    await owner.post(`${base()}/tax-rates/${r.id}/versions`, { rate: '4', accountId: acc['2300'], effectiveFrom: '2026-07-01' });
    await owner.post(`${base()}/tax-rates/${r.id}/archive`);
    await owner.post(`${base()}/tax-rates/${r.id}/unarchive`);
    const rows = await db.owner.query<{ action: string }>(`select action from audit_log where tenant_id = $1 and target_id = $2 order by created_at`, [org, r.id]);
    assert.deepEqual(rows.rows.map((x) => x.action), ['tax_rate.created', 'tax_rate.version_added', 'tax_rate.archived', 'tax_rate.unarchived']);
  });
});

describe('A28 versions are dated and append-only; posted documents never change', () => {
  test('a new version applies from its date; posted and draft invoices keep the version they were saved with', async () => {
    const r = await mkRate({ name: 'Versioned', rate: '18', accountId: acc['2300'] });
    const posted = await createInvoice(sales([{ accountId: acc['4000'], quantity: 1, unitPrice: '100.00', taxRateId: r.id }], '2026-11-01'));
    await postInvoice(posted.id);
    const draft = await createInvoice(sales([{ accountId: acc['4000'], quantity: 1, unitPrice: '100.00', taxRateId: r.id }], '2026-12-15'));
    const v2 = await owner.post(`${base()}/tax-rates/${r.id}/versions`, { rate: '20', accountId: acc['2300'], effectiveFrom: '2026-12-01' });
    assert.equal(v2.statusCode, 201, v2.body);
    const after = Invoice.parse((await owner.get(`${base()}/invoices/${posted.id}`)).json());
    assert.equal(after.total, '118.00');
    assert.deepEqual(await entryLines(after.journalEntryId), [['1200', '11800'], ['4000', '-10000'], ['2300', '-1800']]);
    const d = Invoice.parse((await owner.get(`${base()}/invoices/${draft.id}`)).json());
    assert.equal(d.total, '118.00', 'nothing is re-applied silently');
    assert.equal(d.staleTaxRates, true, 'the draft says a newer rate applies to its date');
    // Yeniden kaydetmek yeni sürümü görünür biçimde uygular.
    const resaved = await owner.patch(`${base()}/invoices/${draft.id}`, { lines: [{ accountId: acc['4000'], quantity: 1, unitPrice: '100.00', taxRateId: r.id }] });
    assert.equal(Invoice.parse(resaved.json()).total, '120.00');
    assert.equal(Invoice.parse(resaved.json()).staleTaxRates, false);
    // Kasım tarihli yeni fatura hâlâ %18.
    assert.equal((await createInvoice(sales([{ accountId: acc['4000'], quantity: 1, unitPrice: '100.00', taxRateId: r.id }], '2026-11-20'))).total, '118.00');
  });

  test('a version must start after the latest one; a date before the first version has no rate', async () => {
    const r = await mkRate({ name: 'Order', rate: '5', accountId: acc['2300'], effectiveFrom: '2026-06-01' });
    const same = await owner.post(`${base()}/tax-rates/${r.id}/versions`, { rate: '6', accountId: acc['2300'], effectiveFrom: '2026-06-01' });
    assert.equal(same.statusCode, 409);
    assert.equal(same.json().error.code, 'tax_rate_version_order');
    const early = await owner.post(`${base()}/invoices`, sales([{ accountId: acc['4000'], quantity: 1, unitPrice: '10.00', taxRateId: r.id }], '2026-05-31'));
    assert.equal(early.statusCode, 400);
    assert.equal(early.json().error.code, 'tax_rate_not_effective');
  });

  test('versions and rates cannot be updated or deleted, even by the table owner', async () => {
    const r = await mkRate({ name: 'Frozen', rate: '7', accountId: acc['2300'] });
    await assert.rejects(db.owner.query(`update tax_rate_version set rate = 8 where tax_rate_id = $1`, [r.id]), /tax_rate_version_immutable/);
    await assert.rejects(db.owner.query(`delete from tax_rate_version where tax_rate_id = $1`, [r.id]), /tax_rate_version_immutable/);
    await assert.rejects(db.owner.query(`delete from tax_rate where id = $1`, [r.id]), /tax_rate_no_delete/);
  });

  test('archive blocks new selections only; unarchive restores', async () => {
    const r = await mkRate({ name: 'Archived', rate: '9', accountId: acc['2300'] });
    const inv = await createInvoice(sales([{ accountId: acc['4000'], quantity: 1, unitPrice: '10.00', taxRateId: r.id }]));
    assert.equal((await owner.post(`${base()}/tax-rates/${r.id}/archive`)).statusCode, 200);
    const refused = await owner.post(`${base()}/invoices`, sales([{ accountId: acc['4000'], quantity: 1, unitPrice: '10.00', taxRateId: r.id }]));
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().error.code, 'tax_rate_archived');
    assert.equal((await postInvoice(inv.id)).total, '10.90', 'an existing draft still posts with the rate the user saw');
    assert.equal((await owner.post(`${base()}/tax-rates/${r.id}/unarchive`)).statusCode, 200);
    await createInvoice(sales([{ accountId: acc['4000'], quantity: 1, unitPrice: '10.00', taxRateId: r.id }]));
  });
});

describe('A29–A31 invoices and documents: visible calculation, override, posting split', () => {
  test('sales invoice: tax per line (half-up), shown on the line; net to revenue, tax to the tax account, gross to receivables', async () => {
    const k18 = await mkRate({ name: 'KDV %18', rate: '18', accountId: acc['2300'] });
    const k5 = await mkRate({ name: 'Reduced', rate: '5', accountId: acc['2300'] });
    const inv = await createInvoice(sales([
      { description: 'A', accountId: acc['4000'], quantity: 3, unitPrice: '33.33', taxRateId: k18.id },
      { description: 'B', accountId: acc['4000'], quantity: 1, unitPrice: '0.50', taxRateId: k5.id },
    ]));
    assert.equal(inv.total, '118.52');
    const taxLines = inv.lines.filter((l) => l.isTax);
    assert.deepEqual(taxLines.map((l) => [l.amount, l.tax?.rate, l.tax?.base, l.tax?.computed, l.tax?.overridden, l.taxForLine]),
      [['18.00', '18', '99.99', '18.00', false, 1], ['0.03', '5', '0.50', '0.03', false, 3]]);
    assert.equal(taxLines[0]!.tax?.name, 'KDV %18');
    const p = await postInvoice(inv.id);
    assert.deepEqual(await entryLines(p.journalEntryId), [['1200', '11852'], ['4000', '-9999'], ['2300', '-1800'], ['4000', '-50'], ['2300', '-3']]);
  });

  test('override: the user changes the amount; computed stays visible and the line is marked; 0 means no tax line', async () => {
    const r = await mkRate({ name: 'Override', rate: '18', accountId: acc['2300'] });
    const inv = await createInvoice(sales([
      { accountId: acc['4000'], quantity: 1, unitPrice: '99.99', taxRateId: r.id, taxAmount: '17.99' },
      { accountId: acc['4000'], quantity: 1, unitPrice: '10.00', taxRateId: r.id, taxAmount: '0' },
    ]));
    const tax = inv.lines.filter((l) => l.isTax);
    assert.equal(tax.length, 1);
    assert.deepEqual([tax[0]!.amount, tax[0]!.tax?.computed, tax[0]!.tax?.overridden], ['17.99', '18.00', true]);
    assert.equal(inv.total, '127.98');
  });

  test('the manual tax line (K57) still works next to a rate', async () => {
    const r = await mkRate({ name: 'Mixed', rate: '10', accountId: acc['2300'] });
    const inv = await createInvoice(sales([
      { accountId: acc['4000'], quantity: 1, unitPrice: '100.00', taxRateId: r.id },
      { description: 'Manual', accountId: acc['2300'], unitPrice: '1.00', isTax: true },
    ]));
    assert.equal(inv.total, '111.00');
    assert.equal(inv.lines.filter((l) => l.isTax && !l.tax).length, 1);
    const bad = await owner.post(`${base()}/invoices`, sales([{ accountId: acc['2300'], unitPrice: '1.00', isTax: true, taxRateId: r.id }]));
    assert.equal(bad.statusCode, 400, 'a rate goes on a net line, not on a manual tax line');
  });

  test('supplier bill: tax debited to the tax account, payables credited with the gross', async () => {
    const r = await mkRate({ name: 'Bill', rate: '18', accountId: acc['2300'] });
    const bill = await createInvoice({ kind: 'bill', supplierReference: 'B-77', contactId: people.vendor, issueDate: '2026-11-03', dueDate: '2026-12-03',
      lines: [{ accountId: acc['6000'], quantity: 1, unitPrice: '200.00', taxRateId: r.id }] });
    const p = await postInvoice(bill.id);
    assert.equal(p.total, '236.00');
    assert.deepEqual(await entryLines(p.journalEntryId), [['2000', '-23600'], ['6000', '20000'], ['2300', '3600']]);
  });

  test('expense (inclusive) and income (exclusive) documents post three lines through the same document path', async () => {
    const r18 = await mkRate({ name: 'Doc18', rate: '18', accountId: acc['2300'] });
    const r20 = await mkRate({ name: 'Doc20', rate: '20', accountId: acc['2300'] });
    const e = await owner.post(`${base()}/documents`, { kind: 'expense', date: '2026-11-05', amount: '118.00', categoryAccountId: acc['6000'], paymentAccountId: acc['1010'], taxRateId: r18.id, taxMode: 'inclusive', post: true });
    assert.equal(e.statusCode, 201, e.body);
    const ed = LedgerDocument.parse(e.json());
    assert.deepEqual([ed.amount, ed.tax?.net, ed.tax?.amount, ed.tax?.computed, ed.tax?.overridden], ['118.00', '100.00', '18.00', '18.00', false]);
    assert.deepEqual(await entryLines(ed.journalEntryId), [['6000', '10000'], ['1010', '-11800'], ['2300', '1800']]);
    const i = await owner.post(`${base()}/documents`, { kind: 'income', date: '2026-11-06', amount: '50.00', categoryAccountId: acc['4000'], paymentAccountId: acc['1010'], taxRateId: r20.id, post: true });
    assert.equal(i.statusCode, 201, i.body);
    const id = LedgerDocument.parse(i.json());
    assert.equal(id.amount, '60.00');
    assert.deepEqual(await entryLines(id.journalEntryId), [['1010', '6000'], ['4000', '-5000'], ['2300', '-1000']]);
    const o = await owner.post(`${base()}/documents`, { kind: 'expense', date: '2026-11-07', amount: '118.00', categoryAccountId: acc['6000'], paymentAccountId: acc['1010'], taxRateId: r18.id, taxMode: 'inclusive', taxAmount: '17.00' });
    assert.equal(o.statusCode, 201, o.body);
    assert.deepEqual([LedgerDocument.parse(o.json()).tax?.net, LedgerDocument.parse(o.json()).tax?.overridden], ['101.00', true]);
  });

  test('JPY (0 decimals) and KWD (3 decimals) organizations', async () => {
    for (const [currency, price, expectTax, expectTotal, rate] of [['JPY', '125', '13', '138', '10'], ['KWD', '1.234', '0.062', '1.296', '5']] as const) {
      const o = (await owner.post('/v1/organizations', { displayName: `Tax ${currency}`, baseCurrency: currency, locale: 'en', timezone: 'UTC' })).json().id as string;
      const a: Record<string, string> = {};
      for (const x of Account.array().parse((await owner.post(`${base(o)}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json())) a[x.code] = x.id;
      const c = (await owner.post(`${base(o)}/contacts`, { kind: 'customer', name: 'C' })).json().id;
      const r = await mkRate({ name: currency, rate, accountId: a['2300'] }, owner, o);
      const inv = await createInvoice({ kind: 'sales', contactId: c, issueDate: '2026-11-01', dueDate: '2026-11-30', lines: [{ accountId: a['4000'], quantity: 1, unitPrice: price, taxRateId: r.id }] }, o);
      assert.equal(inv.lines.find((l) => l.isTax)?.amount, expectTax, currency);
      assert.equal(inv.total, expectTotal, currency);
    }
  });
});

describe('A32 tax summary is derived from the ledger only', () => {
  test('collected vs paid per rate and period equals the ledger movement of the tax accounts; CSV is escaped (K43)', async () => {
    const o = (await owner.post('/v1/organizations', { displayName: 'Summary', baseCurrency: 'USD', locale: 'tr', timezone: 'UTC' })).json().id as string;
    await addMember(db, ownerId, o, (await viewer.get('/v1/me')).json().user.id, 'viewer@tax.test', 'viewer');
    const a: Record<string, string> = {};
    for (const x of Account.array().parse((await owner.post(`${base(o)}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json())) a[x.code] = x.id;
    const cust = (await owner.post(`${base(o)}/contacts`, { kind: 'customer', name: 'C' })).json().id;
    const vend = (await owner.post(`${base(o)}/contacts`, { kind: 'vendor', name: 'V' })).json().id;
    const r = await mkRate({ name: '=HYPERLINK("http://evil.test")', rate: '20', accountId: a['2300'] }, owner, o);
    const inv = (lines: object[], date: string, kind = 'sales') => createInvoice({ kind, contactId: kind === 'sales' ? cust : vend, issueDate: date, dueDate: '2026-12-31', ...(kind === 'bill' ? { supplierReference: `R-${date}` } : {}), lines }, o);
    // Kasım: satış 500.00 → 100.00 tahsil; tedarikçi 100.00 → 20.00 ödenen; elle vergi satırı 5.00; iptal edilen satış 50.00 → 10.00 (net 0)
    await postInvoice((await inv([{ accountId: a['4000'], quantity: 1, unitPrice: '500.00', taxRateId: r.id }], '2026-11-02')).id, o);
    await postInvoice((await inv([{ accountId: a['6000'], quantity: 1, unitPrice: '100.00', taxRateId: r.id }], '2026-11-03', 'bill')).id, o);
    await postInvoice((await inv([{ accountId: a['4000'], quantity: 1, unitPrice: '25.00' }, { accountId: a['2300'], unitPrice: '5.00', isTax: true }], '2026-11-04')).id, o);
    const voided = await postInvoice((await inv([{ accountId: a['4000'], quantity: 1, unitPrice: '50.00', taxRateId: r.id }], '2026-11-05')).id, o);
    assert.equal((await owner.post(`${base(o)}/invoices/${voided.id}/void`, { date: '2026-11-06' })).statusCode, 200);
    // Aralık (dönem dışı): 1000.00 → 200.00
    await postInvoice((await inv([{ accountId: a['4000'], quantity: 1, unitPrice: '1000.00', taxRateId: r.id }], '2026-12-02')).id, o);
    // Taslak sayılmaz
    await inv([{ accountId: a['4000'], quantity: 1, unitPrice: '999.00', taxRateId: r.id }], '2026-11-10');

    const res = await viewer.get(`${base(o)}/reports/tax-summary?from=2026-11-01&to=2026-11-30`);
    assert.equal(res.statusCode, 200, res.body);
    const s = TaxSummary.parse(res.json());
    const rated = s.rows.find((x) => x.rateId === r.id)!;
    assert.deepEqual([rated.rate, rated.collected, rated.paid, rated.net], ['20', '100.00', '20.00', '80.00']);
    const manual = s.rows.find((x) => x.rateId === null)!;
    assert.deepEqual([manual.collected, manual.paid], ['5.00', '0.00']);
    assert.deepEqual([s.totals.collected, s.totals.paid, s.totals.net], ['105.00', '20.00', '85.00']);
    assert.equal(s.difference, '0.00');
    assert.equal(s.consistent, true);
    // Defterle aynı: 2300'ün Kasım hareketi (açılış 0) = 85.00 alacak.
    const tb = TrialBalance.parse((await owner.get(`${base(o)}/reports/trial-balance?asOf=2026-11-30`)).json());
    assert.equal(tb.rows.find((x) => x.code === '2300')!.credit, s.ledgerTotal);
    assert.equal(s.ledgerTotal, '85.00');

    const csv = await viewer.get(`${base(o)}/reports/tax-summary?from=2026-11-01&to=2026-11-30&format=csv`);
    assert.equal(csv.statusCode, 200);
    assert.match(String(csv.headers['content-type']), /text\/csv/);
    const rows = parseCsv(csv.body.replace(/^﻿/, ''));
    assert.ok(rows.some((x) => x[0] === `'=HYPERLINK("http://evil.test")` && x.includes('100.00')), JSON.stringify(rows));
    assert.ok(rows.some((x) => x[0] === 'DIFFERENCE WITH LEDGER' && x.includes('0.00')));
    assert.equal((await outsider.get(`${base(o)}/reports/tax-summary?from=2026-11-01&to=2026-11-30`)).statusCode, 404);
  });
});

describe('isolation and export', () => {
  test('a rate of another organization cannot be used or read (API and RLS)', async () => {
    const r = await mkRate({ name: 'Private', rate: '18', accountId: acc['2300'] });
    const other = (await outsider.post('/v1/organizations', { displayName: 'Other', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id as string;
    const a: Record<string, string> = {};
    for (const x of Account.array().parse((await outsider.post(`${base(other)}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json())) a[x.code] = x.id;
    const c = (await outsider.post(`${base(other)}/contacts`, { kind: 'customer', name: 'C' })).json().id;
    const used = await outsider.post(`${base(other)}/invoices`, { kind: 'sales', contactId: c, issueDate: '2026-11-01', dueDate: '2026-11-30', lines: [{ accountId: a['4000'], quantity: 1, unitPrice: '1.00', taxRateId: r.id }] });
    assert.equal(used.statusCode, 400);
    assert.equal(used.json().error.code, 'invalid_tax_rate');
    assert.equal((await outsider.post(`${base(org)}/tax-rates/${r.id}/archive`)).statusCode, 404);
    const outsiderId = (await outsider.get('/v1/me')).json().user.id;
    const seen = await asApp(db.app, { userId: outsiderId, tenantId: other }, async (cl) =>
      (await cl.query(`select (select count(*) from tax_rate)::int as r, (select count(*) from tax_rate_version)::int as v`)).rows[0]);
    assert.deepEqual(seen, { r: 0, v: 0 });
  });

  test('tax tables are in the export catalog and the archive (K122)', async () => {
    const tables = EXPORTED_TABLES.map((x) => x.table);
    assert.ok(tables.includes('public.tax_rate') && tables.includes('public.tax_rate_version'));
    const req = await owner.post(`${base()}/export`, {});
    assert.equal(req.statusCode, 201, req.body);
    const zip = unzip((await owner.get(req.json().downloadPath)).rawPayload);
    const rates = zip.find((x) => x.name === 'csv/tax_rate.csv');
    assert.ok(rates && rates.data.toString('utf8').includes('KDV 18'));
    assert.ok(zip.find((x) => x.name === 'csv/tax_rate_version.csv'));
    assert.ok(zip.find((x) => x.name === 'csv/invoice_line.csv')!.data.toString('utf8').split('\r\n')[0]!.includes('tax_rate_version_id'));
  });
});
