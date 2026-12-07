// G4 çoklu para birimi (K179–K186, A33–A37) — API ve veritabanı. Ana para birimi TRY. Elle hesaplanmış değerler
// (kur = belgenin 1 biriminin TRY karşılığı; ana tutar yarım yukarı, sıfırdan uzağa; satır başına çevrilir):
//   Satış USD @34.5: 3 × 33.33 = 99.99 → 3,449.655 → 3,449.66; 1 × 0.50 → 17.25; toplam 100.49 USD = 3,466.91 TRY
//   100.00 USD @34.5 = 3,450.00; tahsilat @35 = 3,500.00 → gerçekleşen kur farkı +50.00 (kazanç)
//   Kısmi: 33.33 @34.5 = 1,149.885 → 1,149.89 (iki kez); son 33.34 @34.5 = 1,150.23, taşınan kalan 3,450.00 − 2,299.78 = 1,150.22
//          → kur farkı satırı −0.01 (yuvarlama, A7); alacak hesabı TRY'de tam sıfır
//   Tedarikçi EUR @36: 200.00 EUR = 7,200.00; ödeme @36.5 = 7,300.00 → kayıp −100.00
//   Dekont 40.00 USD @35 = 1,400.00 gelirden; taşınan 4,000/10,000 × 3,450.00 = 1,380.00 → kur farkı +20.00; kalan 60.00 @34.5 = 2,070.00
//   Gider belgesi EUR @36.1234, KDV dahil 18%: brüt 118.00 → 4,262.5612 → 4,262.56; vergi 18.00 → 650.2212 → 650.22; net 3,612.34
//   Gerçekleşmemiş: açık 100.00 USD taşınan 3,450.00, değerleme kuru 35 → 3,500.00, fark +50.00 (kayda alınmaz)
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Account } from '@accrora/api-client/contract';
import { addMember, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, signUp, type Session, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let admin: Session;
let viewer: Session;
let outsider: Session;
let org: string;
let ownerId: string;
const acc: Record<string, string> = {};
const people: Record<string, string> = {};
const base = (o = org) => `/v1/organizations/${o}`;
type Json = Record<string, any>;

async function ok(r: { statusCode: number; body: string; json: () => unknown }, status = 200): Promise<Json> {
  assert.equal(r.statusCode, status, r.body);
  return r.json() as Json;
}
async function createInvoice(body: Record<string, unknown>) {
  return ok(await owner.post(`${base()}/invoices`, body), 201);
}
async function postInvoice(id: string) {
  return ok(await owner.post(`${base()}/invoices/${id}/post`));
}
async function issued(body: Record<string, unknown>) {
  return postInvoice((await createInvoice(body)).id);
}
const usdSales = (lines: object[], extra: Record<string, unknown> = {}) => ({
  kind: 'sales', contactId: people.acme, issueDate: '2026-11-01', dueDate: '2026-12-31', currency: 'USD', exchangeRate: '34.5', lines, ...extra,
});
const hundred = [{ accountId: '', quantity: 1, unitPrice: '100.00' }];
const lines100 = () => hundred.map((l) => ({ ...l, accountId: acc['4000'] }));
async function receipt(invoiceId: string, body: Record<string, unknown>, s: Session = owner) {
  return s.post(`${base()}/invoices/${invoiceId}/payments`, { date: '2026-11-20', cashAccountId: acc['1010'], ...body });
}
/** Kaydın satırları: [hesap kodu, TRY en küçük birim, işlem para birimi, işlem tutarı]. */
async function entryLines(entryId: string) {
  const r = await db.owner.query<{ code: string; amount: string; txc: string | null; txa: string | null }>(
    `select a.code, l.amount_minor::text as amount, l.tx_currency as txc, l.tx_amount_minor::text as txa
       from journal_line l join account a on a.id = l.account_id where l.entry_id = $1 order by l.line_no`, [entryId]);
  return r.rows.map((x) => [x.code, x.amount, x.txc, x.txa]);
}
async function balance(accountId: string) {
  const r = await db.owner.query<{ s: string }>(
    `select coalesce(sum(l.amount_minor), 0)::text as s from journal_line l join journal_entry j on j.id = l.entry_id
      where l.account_id = $1 and j.status = 'posted'`, [accountId]);
  return r.rows[0]!.s;
}
async function controlBalanceOf(invoiceId: string) {
  // Faturanın kontrol hesabındaki kendisine ait kesinleşmiş satırlar (fatura, tahsilat, dekont): TRY ve belge para birimi.
  const r = await db.owner.query<{ base: string; tx: string }>(`
    with src as (
      select i.id as invoice_id, i.journal_entry_id as entry_id, i.control_account_id as control from invoice i where i.id = $1
      union all select p.invoice_id, p.journal_entry_id, i.control_account_id from payment p join invoice i on i.id = p.invoice_id where p.invoice_id = $1
      union all select c.original_invoice_id, c.journal_entry_id, c.control_account_id from invoice c where c.original_invoice_id = $1)
    select coalesce(sum(l.amount_minor), 0)::text as base, coalesce(sum(l.tx_amount_minor), 0)::text as tx
      from src s join journal_entry j on j.id = s.entry_id and j.status = 'posted'
      join journal_line l on l.entry_id = j.id and l.account_id = s.control`, [invoiceId]);
  return [r.rows[0]!.base, r.rows[0]!.tx];
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@fx.test');
  admin = await signUp(t, 'admin@fx.test');
  viewer = await signUp(t, 'viewer@fx.test');
  outsider = await signUp(t, 'outsider@fx.test');
  org = (await owner.post('/v1/organizations', { displayName: 'Kur Ltd', baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul' })).json().id;
  for (const a of Account.array().parse((await owner.post(`${base()}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json())) acc[a.code] = a.id;
  ownerId = (await owner.get(`${base()}/members`)).json()[0].userId;
  await addMember(db, ownerId, org, (await admin.get('/v1/me')).json().user.id, 'admin@fx.test', 'admin');
  await addMember(db, ownerId, org, (await viewer.get('/v1/me')).json().user.id, 'viewer@fx.test', 'viewer');
  for (const [key, kind, name] of [['acme', 'customer', 'Acme Inc'], ['vendor', 'vendor', 'Euro GmbH']] as const) {
    people[key] = (await owner.post(`${base()}/contacts`, { kind, name })).json().id;
  }
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('A35 exchange difference account (ledger settings)', () => {
  test('only other income / other expense can hold exchange differences; only owner/admin set it; viewer reads', async () => {
    for (const code of ['1010', '1200', '4000', '2300', '3000']) {
      const r = await owner.patch(`${base()}/ledger/settings`, { fxAccountId: acc[code] });
      assert.equal(r.statusCode, 400, `${code}: ${r.body}`);
      assert.equal(r.json().error.code, 'invalid_fx_account', code);
    }
    assert.equal((await viewer.patch(`${base()}/ledger/settings`, { fxAccountId: acc['4800'] })).statusCode, 403);
    assert.equal((await outsider.patch(`${base()}/ledger/settings`, { fxAccountId: acc['4800'] })).statusCode, 404);
    const evil = await owner.request({ method: 'PATCH', url: `${base()}/ledger/settings`, payload: { fxAccountId: acc['4800'] }, headers: { origin: 'https://evil.test' } });
    assert.equal(evil.statusCode, 403);
    const s = await ok(await owner.patch(`${base()}/ledger/settings`, { fxAccountId: acc['4800'] }));
    assert.equal(s.fxAccountId, acc['4800']);
    assert.equal((await ok(await viewer.get(`${base()}/ledger/settings`))).fxAccountId, acc['4800']);
    const audit = await db.owner.query(`select 1 from audit_log where tenant_id = $1 and action = 'ledger.settings_changed' and metadata ? 'fxAccountId'`, [org]);
    assert.equal(audit.rowCount, 1);
  });
});

describe('A33 document currency and entered rate; the ledger stays in the base currency', () => {
  test('a USD sales invoice converts line by line (half-up) into TRY; the entry carries the transaction currency', async () => {
    const inv = await issued(usdSales([
      { accountId: acc['4000'], quantity: 3, unitPrice: '33.33' },
      { accountId: acc['4000'], quantity: 1, unitPrice: '0.50' },
    ]));
    assert.equal(inv.currency, 'USD');
    assert.equal(inv.exchangeRate, '34.5');
    assert.equal(inv.total, '100.49');
    assert.equal(inv.baseCurrency, 'TRY');
    assert.equal(inv.baseTotal, '3466.91');
    assert.deepEqual(await entryLines(inv.journalEntryId), [
      ['1200', '346691', 'USD', '10049'], ['4000', '-344966', 'USD', '-9999'], ['4000', '-1725', 'USD', '-50'],
    ]);
    const entry = await db.owner.query<{ currency: string }>('select currency from journal_entry where id = $1', [inv.journalEntryId]);
    assert.equal(entry.rows[0]!.currency, 'TRY', 'the ledger entry is in the base currency');
  });

  test('rates are exact decimal strings; a foreign document needs one; the base currency takes none or 1', async () => {
    for (const exchangeRate of [34.5, '0', '-1', '1e3', '34,5', '', '0.00000000001']) {
      const r = await owner.post(`${base()}/invoices`, usdSales(lines100(), { exchangeRate }));
      assert.equal(r.statusCode, 400, `${JSON.stringify(exchangeRate)}: ${r.body}`);
    }
    const missing = await owner.post(`${base()}/invoices`, usdSales(lines100(), { exchangeRate: undefined }));
    assert.equal(missing.statusCode, 400);
    assert.equal(missing.json().error.code, 'exchange_rate_required');
    const baseWrong = await owner.post(`${base()}/invoices`, usdSales(lines100(), { currency: 'TRY', exchangeRate: '2' }));
    assert.equal(baseWrong.statusCode, 400);
    assert.equal(baseWrong.json().error.code, 'invalid_exchange_rate');
    const unknown = await owner.post(`${base()}/invoices`, usdSales(lines100(), { currency: 'XXX' }));
    assert.equal(unknown.statusCode, 400);
    const plain = await createInvoice(usdSales(lines100(), { currency: 'TRY', exchangeRate: undefined }));
    assert.equal(plain.currency, 'TRY');
    assert.equal(plain.exchangeRate, null);
    assert.equal(plain.baseTotal, '100.00');
  });

  test('A36 the rate is pinned when saved: a draft re-saves visibly, a posted invoice never changes (table owner too)', async () => {
    const draft = await createInvoice(usdSales(lines100()));
    assert.equal(draft.baseTotal, '3450.00');
    const resaved = await ok(await owner.patch(`${base()}/invoices/${draft.id}`, { exchangeRate: '35' }));
    assert.equal(resaved.baseTotal, '3500.00');
    assert.deepEqual(await entryLines(draft.journalEntryId), [['1200', '350000', 'USD', '10000'], ['4000', '-350000', 'USD', '-10000']]);
    const posted = await postInvoice(draft.id);
    await assert.rejects(db.owner.query('update invoice set exchange_rate = 40 where id = $1', [posted.id]), /invoice_immutable/);
    await assert.rejects(db.owner.query('update invoice_line set base_amount_minor = 1 where invoice_id = $1', [posted.id]), /invoice_immutable/);
    // Sonraki farklı kurlu tahsilat faturanın ana tutarını değiştirmez.
    await ok(await receipt(posted.id, { amount: '10.00', exchangeRate: '40' }), 201);
    const again = await ok(await owner.get(`${base()}/invoices/${posted.id}`));
    assert.equal(again.exchangeRate, '35');
    assert.equal(again.baseTotal, '3500.00');
    assert.deepEqual(await entryLines(posted.journalEntryId), [['1200', '350000', 'USD', '10000'], ['4000', '-350000', 'USD', '-10000']]);
  });

  test('the database refuses a base amount that is not the rounded conversion, and a rate on a base-currency document', async () => {
    const draft = await createInvoice(usdSales(lines100()));
    await assert.rejects(db.owner.query('update invoice_line set base_amount_minor = base_amount_minor + 1 where invoice_id = $1', [draft.id]), /fx_base_mismatch/);
    const plain = await createInvoice(usdSales(lines100(), { currency: 'TRY', exchangeRate: undefined }));
    await assert.rejects(db.owner.query('update invoice set exchange_rate = 2, base_total_minor = 20000 where id = $1', [plain.id]), /fx_base_currency_rate/);
  });
});

describe('A34 realised exchange difference on payment; the control account ends at zero in base', () => {
  test('receipt at a higher rate books a gain on the exchange difference account', async () => {
    const inv = await issued(usdSales(lines100()));
    const p = await ok(await receipt(inv.id, { amount: '100.00', exchangeRate: '35' }), 201);
    assert.equal(p.exchangeRate, '35');
    assert.equal(p.baseAmount, '3500.00');
    assert.equal(p.settledBase, '3450.00');
    assert.equal(p.fxDifference, '50.00');
    assert.deepEqual(await entryLines(p.journalEntryId), [['1010', '350000', 'USD', '10000'], ['1200', '-345000', 'USD', '-10000'], ['4800', '-5000', null, null]]);
    assert.deepEqual(await controlBalanceOf(inv.id), ['0', '0']);
    const view = await ok(await owner.get(`${base()}/invoices/${inv.id}`));
    assert.equal(view.status, 'paid');
    assert.equal(view.open, '0.00');
  });

  test('partial receipts carry their share; the closing one carries the rest exactly, rounding goes to its own line', async () => {
    const inv = await issued(usdSales(lines100()));
    const a = await ok(await receipt(inv.id, { amount: '33.33', exchangeRate: '34.5' }), 201);
    assert.deepEqual(await entryLines(a.journalEntryId), [['1010', '114989', 'USD', '3333'], ['1200', '-114989', 'USD', '-3333']]);
    const b = await ok(await receipt(inv.id, { amount: '33.33', exchangeRate: '34.5' }), 201);
    assert.equal(b.settledBase, '1149.89');
    const c = await ok(await receipt(inv.id, { amount: '33.34', exchangeRate: '34.5' }), 201);
    assert.equal(c.baseAmount, '1150.23');
    assert.equal(c.settledBase, '1150.22');
    assert.equal(c.fxDifference, '0.01');
    assert.deepEqual(await entryLines(c.journalEntryId), [['1010', '115023', 'USD', '3334'], ['1200', '-115022', 'USD', '-3334'], ['4800', '-1', null, null]]);
    assert.deepEqual(await controlBalanceOf(inv.id), ['0', '0']);
    const aging = await ok(await owner.get(`${base()}/reports/ar-aging?asOf=2026-12-31`));
    assert.equal(aging.consistent, true);
    assert.equal(aging.invoices.some((x: Json) => x.invoiceId === inv.id), false);
  });

  test('a EUR supplier bill paid at a higher rate books a loss', async () => {
    const bill = await issued({ kind: 'bill', contactId: people.vendor, issueDate: '2026-11-02', dueDate: '2026-12-02', supplierReference: 'EU-1',
      currency: 'EUR', exchangeRate: '36', lines: [{ accountId: acc['6000'], quantity: 1, unitPrice: '200.00' }] });
    assert.equal(bill.baseTotal, '7200.00');
    const p = await ok(await owner.post(`${base()}/invoices/${bill.id}/payments`, { date: '2026-11-25', cashAccountId: acc['1010'], amount: '200.00', exchangeRate: '36.5' }), 201);
    assert.equal(p.fxDifference, '-100.00');
    assert.deepEqual(await entryLines(p.journalEntryId), [['2000', '720000', 'EUR', '20000'], ['1010', '-730000', 'EUR', '-20000'], ['4800', '10000', null, null]]);
    assert.deepEqual(await controlBalanceOf(bill.id), ['0', '0']);
  });

  test('a credit note at its own rate reverses revenue at that rate and settles the receivable at the carried rate', async () => {
    const inv = await issued(usdSales(lines100()));
    const cn = await ok(await owner.post(`${base()}/invoices/${inv.id}/credit-notes`, {
      issueDate: '2026-11-10', exchangeRate: '35', lines: [{ accountId: acc['4000'], quantity: 1, unitPrice: '40.00' }],
    }), 201);
    const posted = await postInvoice(cn.id);
    assert.equal(posted.baseTotal, '1400.00');
    assert.equal(posted.settledBase, '1380.00');
    assert.deepEqual(await entryLines(posted.journalEntryId), [['1200', '-138000', 'USD', '-4000'], ['4000', '140000', 'USD', '4000'], ['4800', '-2000', null, null]]);
    const p = await ok(await receipt(inv.id, { amount: '60.00', exchangeRate: '34.5' }), 201);
    assert.equal(p.settledBase, '2070.00');
    assert.equal(p.fxDifference, '0.00');
    assert.deepEqual(await controlBalanceOf(inv.id), ['0', '0']);
  });

  test('a payment must be in its invoice currency; voiding mirrors the transaction currency and reopens the invoice', async () => {
    const inv = await issued(usdSales(lines100()));
    const wrong = await receipt(inv.id, { amount: '100.00' });
    assert.equal(wrong.statusCode, 400, 'a foreign receipt needs its rate');
    assert.equal(wrong.json().error.code, 'exchange_rate_required');
    const p = await ok(await receipt(inv.id, { amount: '100.00', exchangeRate: '35' }), 201);
    const v = await ok(await owner.post(`${base()}/payments/${p.id}/void`, { date: '2026-11-21' }));
    assert.equal(v.status, 'voided');
    const rev = await db.owner.query<{ id: string }>('select reversal_entry_id as id from document_void where payment_id = $1', [p.id]);
    assert.deepEqual(await entryLines(rev.rows[0]!.id), [['1010', '-350000', 'USD', '-10000'], ['1200', '345000', 'USD', '10000'], ['4800', '5000', null, null]]);
    assert.deepEqual(await controlBalanceOf(inv.id), ['345000', '10000']);
    assert.equal((await ok(await owner.get(`${base()}/invoices/${inv.id}`))).open, '100.00');
  });

  test('a stale settlement is refused at posting and recomputed on resubmit (four eyes)', async () => {
    const inv = await issued(usdSales(lines100()));
    await ok(await owner.patch(`${base()}/ledger/settings`, { requireApproval: true }));
    try {
      const a = await ok(await receipt(inv.id, { amount: '33.33', exchangeRate: '34.5' }), 201);
      const b = await ok(await receipt(inv.id, { amount: '66.67', exchangeRate: '34.5' }), 201);
      assert.equal(b.status, 'pending_approval');
      assert.equal(b.settledBase, '2300.12', 'computed while the invoice was still fully open (6667 × 34.5 = 2,300.115 → 2,300.12)');
      await ok(await admin.post(`${base()}/payments/${a.id}/approve`));
      await ok(await owner.post(`${base()}/payments/${a.id}/post`));
      await ok(await admin.post(`${base()}/payments/${b.id}/approve`));
      const stale = await owner.post(`${base()}/payments/${b.id}/post`);
      assert.equal(stale.statusCode, 409, stale.body);
      assert.equal(stale.json().error.code, 'fx_settlement_stale');
      await ok(await admin.post(`${base()}/payments/${b.id}/reject`));
      const again = await ok(await owner.post(`${base()}/payments/${b.id}/submit`));
      assert.equal(again.settledBase, '2300.11', 'the closing receipt now carries the rest: 3,450.00 − 1,149.89');
      await ok(await admin.post(`${base()}/payments/${b.id}/approve`));
      await ok(await owner.post(`${base()}/payments/${b.id}/post`));
      assert.deepEqual(await controlBalanceOf(inv.id), ['0', '0']);
    } finally {
      await ok(await owner.patch(`${base()}/ledger/settings`, { requireApproval: false }));
    }
  });

  test('without an exchange difference account a payment with a difference is refused', async () => {
    const other = (await owner.post('/v1/organizations', { displayName: 'Hesapsız', baseCurrency: 'TRY', locale: 'tr', timezone: 'UTC' })).json().id;
    const a: Record<string, string> = {};
    for (const x of Account.array().parse((await owner.post(`${base(other)}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json())) a[x.code] = x.id;
    const c = (await owner.post(`${base(other)}/contacts`, { kind: 'customer', name: 'C' })).json().id;
    const inv = await ok(await owner.post(`${base(other)}/invoices`, { kind: 'sales', contactId: c, issueDate: '2026-11-01', dueDate: '2026-12-01',
      currency: 'USD', exchangeRate: '34.5', lines: [{ accountId: a['4000'], quantity: 1, unitPrice: '100.00' }] }), 201);
    await ok(await owner.post(`${base(other)}/invoices/${inv.id}/post`));
    const r = await owner.post(`${base(other)}/invoices/${inv.id}/payments`, { date: '2026-11-20', cashAccountId: a['1010'], amount: '100.00', exchangeRate: '35' });
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'fx_account_required');
    // Fark yoksa hesap gerekmez.
    await ok(await owner.post(`${base(other)}/invoices/${inv.id}/payments`, { date: '2026-11-20', cashAccountId: a['1010'], amount: '100.00', exchangeRate: '34.5' }), 201);
    // Başka kiracının hesabı kur farkı hesabı olamaz.
    const foreign = await owner.patch(`${base(other)}/ledger/settings`, { fxAccountId: acc['4800'] });
    assert.equal(foreign.statusCode, 400);
  });
});

describe('A33 income and expense documents in a foreign currency', () => {
  test('a EUR expense with inclusive tax converts gross and tax; net is the remainder', async () => {
    const rate = await ok(await owner.post(`${base()}/tax-rates`, { name: 'KDV 18', kind: 'vat', rate: '18', accountId: acc['2300'], effectiveFrom: '2026-01-01' }), 201);
    const d = await ok(await owner.post(`${base()}/documents`, {
      kind: 'expense', date: '2026-11-05', amount: '118.00', currency: 'EUR', exchangeRate: '36.1234', taxRateId: rate.id, taxMode: 'inclusive',
      categoryAccountId: acc['6000'], paymentAccountId: acc['1010'], post: true,
    }), 201);
    assert.equal(d.currency, 'EUR');
    assert.equal(d.exchangeRate, '36.1234');
    assert.equal(d.baseAmount, '4262.56');
    assert.deepEqual(await entryLines(d.journalEntryId), [['6000', '361234', 'EUR', '10000'], ['1010', '-426256', 'EUR', '-11800'], ['2300', '65022', 'EUR', '1800']]);
  });
});

describe('A37 account currency: a foreign-currency bank holds only that currency', () => {
  test('create, rules, receipts into it, manual journal refused, currency fixed once used', async () => {
    const usdBank = await ok(await owner.post(`${base()}/accounts`, { code: '1020', name: 'USD banka', type: 'asset', subtype: 'cash_bank', currency: 'USD' }), 201);
    assert.equal(usdBank.currency, 'USD');
    const sameAsBase = await owner.post(`${base()}/accounts`, { code: '1021', name: 'TRY?', type: 'asset', subtype: 'cash_bank', currency: 'TRY' });
    assert.equal(sameAsBase.statusCode, 400);
    assert.equal(sameAsBase.json().error.code, 'account_currency_base');
    const income = await owner.post(`${base()}/accounts`, { code: '4810', name: 'USD gelir', type: 'income', subtype: 'other_income', currency: 'USD' });
    assert.equal(income.statusCode, 400);
    assert.equal(income.json().error.code, 'account_currency_subtype');

    const tryInv = await issued(usdSales(lines100(), { currency: 'TRY', exchangeRate: undefined }));
    const mismatch = await receipt(tryInv.id, { amount: '100.00', cashAccountId: usdBank.id });
    assert.equal(mismatch.statusCode, 409, mismatch.body);
    assert.equal(mismatch.json().error.code, 'account_currency_mismatch');

    const inv = await issued(usdSales(lines100()));
    const p = await ok(await receipt(inv.id, { amount: '100.00', exchangeRate: '35', cashAccountId: usdBank.id }), 201);
    assert.deepEqual((await entryLines(p.journalEntryId))[0], ['1020', '350000', 'USD', '10000']);
    const ledger = await ok(await owner.get(`${base()}/accounts/${usdBank.id}/ledger`));
    assert.equal(ledger.balance, '3500.00');
    assert.equal(ledger.currency, 'USD');
    assert.equal(ledger.foreignBalance, '100.00');

    const manual = await owner.post(`${base()}/journal-entries`, { date: '2026-11-22', lines: [
      { accountId: usdBank.id, amount: '10.00' }, { accountId: acc['3000'], amount: '-10.00' }] });
    assert.equal(manual.statusCode, 409, manual.body);
    assert.equal(manual.json().error.code, 'account_currency_mismatch');
    await assert.rejects(db.owner.query(
      `insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, 9, $3, 1, 'TRY')`,
      [org, p.journalEntryId, usdBank.id]), /account_currency_mismatch|linked_entry_not_editable|posted/);

    const change = await owner.patch(`${base()}/accounts/${usdBank.id}`, { currency: 'EUR' });
    assert.equal(change.statusCode, 409);
    assert.equal(change.json().error.code, 'account_currency_in_use');
  });
});

describe('A37 unrealised exchange difference is a report with entered rates, never booked', () => {
  test('open foreign invoices are revalued at the entered rate; a missing rate is shown, nothing is posted', async () => {
    const other = (await owner.post('/v1/organizations', { displayName: 'Rapor Ltd', baseCurrency: 'TRY', locale: 'tr', timezone: 'UTC' })).json().id;
    const a: Record<string, string> = {};
    for (const x of Account.array().parse((await owner.post(`${base(other)}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json())) a[x.code] = x.id;
    const c = (await owner.post(`${base(other)}/contacts`, { kind: 'customer', name: 'C' })).json().id;
    const inv = await ok(await owner.post(`${base(other)}/invoices`, { kind: 'sales', contactId: c, issueDate: '2026-11-01', dueDate: '2026-12-01',
      currency: 'USD', exchangeRate: '34.5', lines: [{ accountId: a['4000'], quantity: 1, unitPrice: '100.00' }] }), 201);
    await ok(await owner.post(`${base(other)}/invoices/${inv.id}/post`));
    const before = await db.owner.query('select count(*)::int as n from journal_entry where tenant_id = $1', [other]);
    const r = await ok(await owner.get(`${base(other)}/reports/unrealized-fx?asOf=2026-11-30&rates=USD:35`));
    assert.equal(r.baseCurrency, 'TRY');
    assert.equal(r.booked, false);
    const row = r.receivables.find((x: Json) => x.invoiceId === inv.id);
    assert.deepEqual([row.currency, row.open, row.carried, row.revalued, row.difference], ['USD', '100.00', '3450.00', '3500.00', '50.00']);
    assert.equal(r.totals.difference, '50.00');
    const missing = await ok(await owner.get(`${base(other)}/reports/unrealized-fx?asOf=2026-11-30`));
    assert.deepEqual(missing.missingRates, ['USD']);
    assert.equal(missing.receivables[0].difference, null);
    for (const q of ['rates=USD:0', 'rates=USD:abc', 'rates=XXX:1', 'rates=TRY:2']) {
      assert.equal((await owner.get(`${base(other)}/reports/unrealized-fx?asOf=2026-11-30&${q}`)).statusCode, 400, q);
    }
    const afterCount = await db.owner.query('select count(*)::int as n from journal_entry where tenant_id = $1', [other]);
    assert.equal(afterCount.rows[0].n, before.rows[0].n, 'the report posts nothing');
    assert.equal((await viewer.get(`${base()}/reports/unrealized-fx?asOf=2026-11-30`)).statusCode, 200);
    assert.equal((await outsider.get(`${base()}/reports/unrealized-fx?asOf=2026-11-30`)).statusCode, 404);
  });
});
