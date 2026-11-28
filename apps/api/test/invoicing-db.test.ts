// Fatura ve borçlar — veritabanı katmanı (A16–A23). Testler uygulama rolüyle (RLS) ve gerekiyorsa tablo sahibiyle
// doğrudan SQL yazar: API'yi atlayan her yolda kurallar veritabanında da geçerli olmalı.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { addMember, asApp, createOrg, createTestDatabase, insertUser, type Context, type TestDatabase } from './helpers/db.ts';
import { draftReversal, insertInvoice, insertPayment, post, voidVia } from './helpers/invoicing.ts';

let db: TestDatabase;
let alice: string;
let erin: string;
let bob: string;
let orgA: string;
let orgB: string;
let A: Context;
let B: Context;
const acc: Record<string, string> = {};
let customer: string;
let other: string;
let vendor: string;
let bCustomer: string;
let bAr: string;
let bSales: string;

const fails = (message: string) => (e: unknown) => (e as { message?: string }).message === message;
const denied = (e: unknown) => (e as { code?: string }).code === '42501';

async function mkAccount(ctx: Context, code: string, type: string, subtype: string) {
  return asApp(db.app, ctx, async (c) => (await c.query<{ id: string }>(
    `insert into account (tenant_id, code, name, type, subtype) values ($1, $2, $2, $3, $4) returning id`,
    [ctx.tenantId, code, type, subtype])).rows[0]!.id);
}
async function mkContact(ctx: Context, kind: string, name: string) {
  return asApp(db.app, ctx, async (c) => (await c.query<{ id: string }>(
    `insert into contact (tenant_id, kind, name) values ($1, $2, $3) returning id`, [ctx.tenantId, kind, name])).rows[0]!.id);
}
const sales = (o: { contact?: string; lines?: [string, number, number, boolean?][]; date?: string; due?: string } = {}) =>
  ({ kind: 'sales' as const, contact: o.contact ?? customer, control: acc.ar!, lines: o.lines ?? [[acc.sales!, 2, 500]], ...(o.date ? { date: o.date } : {}), ...(o.due ? { due: o.due } : {}) });

/** Satış faturası yazar ve keser; numarası ve kaydı döner. */
async function issued(o: Parameters<typeof sales>[0] = {}) {
  return asApp(db.app, A, async (c) => {
    const inv = await insertInvoice(c, orgA, sales(o));
    await post(c, inv.entry);
    const n = (await c.query<{ number: string }>(`select number::text from invoice where id = $1`, [inv.id])).rows[0]!.number;
    return { ...inv, number: Number(n) };
  });
}
const balance = async (account: string) =>
  BigInt((await db.owner.query(`select coalesce(sum(l.amount_minor), 0)::text as b from journal_line l join journal_entry j on j.id = l.entry_id
    where l.account_id = $1 and j.status = 'posted'`, [account])).rows[0].b);

before(async () => {
  db = await createTestDatabase();
  alice = await insertUser(db, 'alice@inv.test');
  erin = await insertUser(db, 'erin@inv.test');
  bob = await insertUser(db, 'bob@inv.test');
  orgA = await createOrg(db, alice, 'Invoices A');
  orgB = await createOrg(db, bob, 'Invoices B');
  await addMember(db, alice, orgA, erin, 'erin@inv.test', 'viewer');
  A = { userId: alice, tenantId: orgA };
  B = { userId: bob, tenantId: orgB };
  acc.bank = await mkAccount(A, '1010', 'asset', 'cash_bank');
  acc.ar = await mkAccount(A, '1200', 'asset', 'receivable');
  acc.ap = await mkAccount(A, '2000', 'liability', 'payable');
  acc.tax = await mkAccount(A, '2300', 'liability', 'tax_payable');
  acc.card = await mkAccount(A, '2100', 'liability', 'credit_card');
  acc.equity = await mkAccount(A, '3000', 'equity', 'owner_equity');
  acc.sales = await mkAccount(A, '4000', 'income', 'sales');
  acc.returns = await mkAccount(A, '4900', 'income', 'contra_revenue');
  acc.software = await mkAccount(A, '6000', 'expense', 'software');
  acc.equipment = await mkAccount(A, '1500', 'asset', 'fixed_asset');
  customer = await mkContact(A, 'customer', 'Acme');
  other = await mkContact(A, 'customer', 'Other');
  vendor = await mkContact(A, 'vendor', 'Cloud Inc');
  bAr = await mkAccount(B, '1200', 'asset', 'receivable');
  bSales = await mkAccount(B, '4000', 'income', 'sales');
  bCustomer = await mkContact(B, 'customer', 'B customer');
});

after(async () => {
  await db?.close();
});

describe('A16 invoice numbers', () => {
  test('A16 a draft has no number; the number is assigned at issue, gapless per organization, per series', async () => {
    const draft = await asApp(db.app, A, (c) => insertInvoice(c, orgA, sales()));
    assert.equal((await db.owner.query(`select number from invoice where id = $1`, [draft.id])).rows[0].number, null);
    const first = await issued();
    const second = await issued();
    assert.equal(second.number, first.number + 1);
    // Taslak sayaç tüketmez; başarısız kesinleştirme (geri alınan işlem) de tüketmez.
    await assert.rejects(asApp(db.app, A, async (c) => {
      const bad = await insertInvoice(c, orgA, sales());
      await c.query(`update invoice set total_minor = 999 where id = $1`, [bad.id]);
      await post(c, bad.entry);
    }), (e: { message?: string }) => ['invoice_mismatch', 'entry_unbalanced'].includes(e.message ?? ''));
    const third = await issued();
    assert.equal(third.number, second.number + 1, 'a rolled back issue leaves no gap');
    // Dekontların ayrı serisi vardır ve 1'den başlar.
    const cn = await asApp(db.app, A, async (c) => {
      const x = await insertInvoice(c, orgA, { kind: 'credit_note', contact: customer, control: acc.ar!, original: third.id, lines: [[acc.returns!, 1, 100]], date: '2026-11-05' });
      await post(c, x.entry);
      return (await c.query(`select number::int as n from invoice where id = $1`, [x.id])).rows[0].n;
    });
    assert.equal(cn, 1);
    // Başka kiracının serisi bağımsızdır.
    const b = await asApp(db.app, B, async (c) => {
      const x = await insertInvoice(c, orgB, { kind: 'sales', contact: bCustomer, control: bAr, lines: [[bSales, 1, 100]] });
      await post(c, x.entry);
      return (await c.query(`select number::int as n from invoice where id = $1`, [x.id])).rows[0].n;
    });
    assert.equal(b, 1);
    // Sayaç numaraların boşluksuz olduğunu doğrular.
    const all = await db.owner.query(`select number::int as n from invoice where tenant_id = $1 and kind = 'sales' and number is not null order by number`, [orgA]);
    assert.deepEqual(all.rows.map((r) => r.n), all.rows.map((_, i) => i + 1));
  });

  test('A16 nobody can set or change a number directly, not even the table owner', async () => {
    const draft = await asApp(db.app, A, (c) => insertInvoice(c, orgA, sales()));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update invoice set number = 99 where id = $1`, [draft.id])), denied);
    await assert.rejects(db.owner.query(`update invoice set number = 99 where id = $1`, [draft.id]), fails('invoice_number_at_issue'));
    const inv = await issued();
    await assert.rejects(db.owner.query(`update invoice set number = 999 where id = $1`, [inv.id]), fails('invoice_immutable'));
    await assert.rejects(asApp(db.app, A, async (c) => {
      const x = crypto.randomUUID();
      const e = (await c.query(`insert into journal_entry (tenant_id, entry_date, currency, source_type, source_id) values ($1, '2026-11-01', 'USD', 'sales_invoice', $2) returning id`, [orgA, x])).rows[0].id;
      await c.query(`insert into invoice (id, tenant_id, kind, contact_id, issue_date, due_date, control_account_id, currency, total_minor, journal_entry_id, number)
        values ($1, $2, 'sales', $3, '2026-11-01', '2026-11-30', $4, 'USD', 100, $5, 7)`, [x, orgA, customer, acc.ar, e]);
    }), fails('invoice_number_at_issue'));
  });
});

describe('A17 issued invoices are immutable', () => {
  test('A17 an issued invoice and its lines cannot be changed or deleted, including by the table owner', async () => {
    const inv = await issued();
    for (const q of [
      `update invoice set notes = 'x' where id = $1`,
      `update invoice set due_date = '2027-01-01' where id = $1`,
      `update invoice set total_minor = 1 where id = $1`,
      `delete from invoice where id = $1`,
    ]) {
      await assert.rejects(db.owner.query(q, [inv.id]), fails('invoice_immutable'), q);
    }
    await assert.rejects(db.owner.query(`update invoice_line set amount_minor = 1, unit_price_minor = 1, quantity = 1 where invoice_id = $1`, [inv.id]), fails('invoice_immutable'));
    await assert.rejects(db.owner.query(`delete from invoice_line where invoice_id = $1`, [inv.id]), fails('invoice_immutable'));
    await assert.rejects(db.owner.query(`insert into invoice_line (tenant_id, invoice_id, line_no, account_id, quantity, unit_price_minor, amount_minor) values ($1, $2, 9, $3, 1, 1, 1)`,
      [orgA, inv.id, acc.sales]), fails('invoice_immutable'));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update invoice set notes = 'x' where id = $1`, [inv.id])), fails('invoice_immutable'));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`delete from invoice where id = $1`, [inv.id])), denied);
    await assert.rejects(db.owner.query(`truncate invoice_line`), fails('ledger_is_append_only'));
  });

  test('A17 editing a draft after submit is refused; the draft is editable before', async () => {
    const draft = await asApp(db.app, A, (c) => insertInvoice(c, orgA, sales()));
    const r = await asApp(db.app, A, (c) => c.query(`update invoice set notes = 'edited' where id = $1`, [draft.id]));
    assert.equal(r.rowCount, 1);
    await asApp(db.app, A, (c) => c.query(`update journal_entry set status = 'pending_approval' where id = $1`, [draft.entry]));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update invoice set notes = 'after submit' where id = $1`, [draft.id])), fails('invoice_immutable'));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update invoice_line set description = 'x' where invoice_id = $1`, [draft.id])), fails('invoice_immutable'));
  });

  test('A17 identity, link and source fields cannot change', async () => {
    const draft = await asApp(db.app, A, (c) => insertInvoice(c, orgA, sales()));
    const second = await asApp(db.app, A, (c) => insertInvoice(c, orgA, sales()));
    await assert.rejects(db.owner.query(`update invoice set journal_entry_id = $2 where id = $1`, [draft.id, second.entry]), fails('invoice_identity_immutable'));
    await assert.rejects(db.owner.query(`update invoice set kind = 'bill' where id = $1`, [draft.id]), fails('invoice_identity_immutable'));
    // Kaydın kaynak bağı sökülemez veya başka faturaya çevrilemez (A13).
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update journal_entry set source_type = null, source_id = null where id = $1`, [draft.entry])), fails('document_link_immutable'));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update journal_entry set source_id = $2 where id = $1`, [draft.entry, second.id])), fails('document_link_immutable'));
  });

  test('A17 a new invoice binds only to its own draft entry (no attaching to a posted entry)', async () => {
    const posted = await issued();
    await assert.rejects(asApp(db.app, A, async (c) => {
      const x = crypto.randomUUID();
      await c.query(`insert into invoice (id, tenant_id, kind, contact_id, issue_date, due_date, control_account_id, currency, total_minor, journal_entry_id)
        values ($1, $2, 'sales', $3, '2026-11-01', '2026-11-30', $4, 'USD', 1000, $5)`, [x, orgA, customer, acc.ar, posted.entry]);
    }), fails('invoice_entry_mismatch'));
  });
});

describe('A18 single accounting path', () => {
  test('A18 issuing posts Dr receivable / Cr revenue; the receipt posts Dr bank / Cr receivable; revenue is posted once', async () => {
    const before = { sales: await balance(acc.sales!), ar: await balance(acc.ar!), bank: await balance(acc.bank!) };
    const inv = await issued({ lines: [[acc.sales!, 3, 1000]] });
    await asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 3000, cash: acc.bank!, control: acc.ar! }));
    assert.equal(await balance(acc.sales!) - before.sales, -3000n, 'revenue credited exactly once');
    assert.equal(await balance(acc.ar!) - before.ar, 0n, 'receivable cleared');
    assert.equal(await balance(acc.bank!) - before.bank, 3000n);
  });

  test('A18 a receipt whose lines touch revenue (or anything but bank/receivable) cannot be posted', async () => {
    const inv = await issued();
    await assert.rejects(asApp(db.app, A, async (c) => {
      const p = await insertPayment(c, orgA, { invoice: inv.id, amount: 100, cash: acc.bank!, control: acc.ar!, post: false });
      await c.query(`update journal_line set account_id = $2 where entry_id = $1 and amount_minor < 0`, [p.entry, acc.sales]);
      await post(c, p.entry);
    }), fails('linked_entry_not_editable'));
    // Kasa hesabı yerine gelir hesabı: tahsilat satırı zaten reddedilir.
    await assert.rejects(asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 100, cash: acc.sales!, control: acc.ar! })), fails('payment_account_type'));
  });

  test('A18 a general journal entry with an invoicing source but no invoice cannot be posted (fake source)', async () => {
    const inv = await issued();
    for (const type of ['sales_invoice', 'customer_receipt', 'credit_note', 'bill', 'supplier_payment']) {
      await assert.rejects(asApp(db.app, A, async (c) => {
        const e = (await c.query(`insert into journal_entry (tenant_id, entry_date, currency, source_type, source_id) values ($1, '2026-11-02', 'USD', $2, $3) returning id`,
          [orgA, type, inv.id])).rows[0].id;
        await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, 1, $3, 100, 'USD'), ($1, $2, 2, $4, -100, 'USD')`,
          [orgA, e, acc.ar, acc.sales]);
        await post(c, e);
      }), fails('invoice_mismatch'), type);
    }
  });

  test('A18 lines must mirror the invoice: total, accounts, amounts and date', async () => {
    // Uygulama bağlı kaydın satırını ve başlığını doğrudan yazamaz (A25).
    for (const entryLines of [
      [[acc.ar!, 1000], [acc.returns!, -1000]],
      [[acc.ar!, 500], [acc.sales!, -500]],
    ] as [string, number][][]) {
      await assert.rejects(asApp(db.app, A, (c) => insertInvoice(c, orgA, { ...sales(), entryLines })), fails('linked_entry_not_editable'));
    }
    await assert.rejects(asApp(db.app, A, async (c) => {
      const x = await insertInvoice(c, orgA, sales());
      await c.query(`update journal_entry set entry_date = '2026-11-02' where id = $1`, [x.entry]);
    }), fails('linked_entry_not_editable'));
    await assert.rejects(asApp(db.app, A, async (c) => {
      const x = await insertInvoice(c, orgA, sales());
      await c.query(`update invoice set total_minor = 5 where id = $1`, [x.id]);
      await post(c, x.entry);
    }), (e: { message?: string }) => ['invoice_mismatch', 'entry_unbalanced'].includes(e.message ?? ''));
    // İkinci savunma: koruma tablo sahibince kapatılıp satırlar değiştirilse de kayıt faturayla uyuşmadan kesinleşmez.
    const x = await asApp(db.app, A, (c) => insertInvoice(c, orgA, sales()));
    for (const tamper of [
      `update journal_line set account_id = '${acc.returns}' where entry_id = $1 and amount_minor < 0`,
      `update journal_line set amount_minor = amount_minor * 2 where entry_id = $1`,
      `update journal_entry set entry_date = '2026-11-02' where id = $1`,
    ]) {
      const c = await db.owner.connect();
      try {
        await c.query('begin');
        await c.query('alter table journal_line disable trigger journal_line_linked_guard');
        await c.query('alter table journal_entry disable trigger journal_entry_invoicing_link');
        await c.query(tamper, [x.entry]);
        await c.query(`update journal_entry set status = 'posted' where id = $1`, [x.entry]);
        await assert.rejects(c.query('commit'), fails('invoice_mismatch'), tamper);
      } finally {
        await c.query('rollback').catch(() => {});
        c.release();
      }
    }
  });

  test('A18 the payable side mirrors: bill Dr expense / Cr payable, payment Dr payable / Cr bank', async () => {
    const before = { exp: await balance(acc.software!), ap: await balance(acc.ap!), bank: await balance(acc.bank!) };
    await asApp(db.app, A, async (c) => {
      const bill = await insertInvoice(c, orgA, { kind: 'bill', contact: vendor, control: acc.ap!, lines: [[acc.software!, 1, 700], [acc.equipment!, 1, 300]], reference: 'V-77' });
      await post(c, bill.entry);
      await insertPayment(c, orgA, { invoice: bill.id, kind: 'payment', amount: 1000, cash: acc.bank!, control: acc.ap! });
    });
    assert.equal(await balance(acc.software!) - before.exp, 700n, 'expense debited once');
    assert.equal(await balance(acc.ap!) - before.ap, 0n);
    assert.equal(await balance(acc.bank!) - before.bank, -1000n);
  });

  test('A18 accounts and contacts must fit the document', async () => {
    await assert.rejects(asApp(db.app, A, (c) => insertInvoice(c, orgA, { kind: 'sales', contact: customer, control: acc.ar!, lines: [[acc.software!, 1, 100]] })), fails('invoice_line_account'));
    await assert.rejects(asApp(db.app, A, (c) => insertInvoice(c, orgA, { kind: 'sales', contact: customer, control: acc.bank!, lines: [[acc.sales!, 1, 100]] })), fails('invoice_control_account'));
    await assert.rejects(asApp(db.app, A, (c) => insertInvoice(c, orgA, { kind: 'sales', contact: vendor, control: acc.ar!, lines: [[acc.sales!, 1, 100]] })), fails('document_contact_kind'));
    await assert.rejects(asApp(db.app, A, (c) => insertInvoice(c, orgA, { kind: 'bill', contact: vendor, control: acc.ap!, lines: [[acc.sales!, 1, 100]] })), fails('invoice_line_account'));
    await assert.rejects(asApp(db.app, A, (c) => insertInvoice(c, orgA, { kind: 'bill', contact: vendor, control: acc.ar!, lines: [[acc.software!, 1, 100]] })), fails('invoice_control_account'));
    // Ödeme satış faturasına, tahsilat tedarikçi faturasına bağlanamaz.
    const inv = await issued();
    await assert.rejects(asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, kind: 'payment', amount: 1, cash: acc.bank!, control: acc.ar! })), fails('payment_invoice_kind'));
  });

  test('A18 period lock and four-eyes apply to invoices and payments through the ledger engine', async () => {
    const lockOrg = await createOrg(db, alice, 'Lock and approval');
    const L = { userId: alice, tenantId: lockOrg };
    const ar = await mkAccount(L, '1200', 'asset', 'receivable');
    const rev = await mkAccount(L, '4000', 'income', 'sales');
    const cust = await mkContact(L, 'customer', 'C');
    await asApp(db.app, L, (c) => c.query(`update ledger_settings set locked_through = '2026-10-31' where tenant_id = $1`, [lockOrg]));
    await assert.rejects(asApp(db.app, L, async (c) => {
      const x = await insertInvoice(c, lockOrg, { kind: 'sales', contact: cust, control: ar, lines: [[rev, 1, 100]], date: '2026-10-15' });
      await post(c, x.entry);
    }), fails('period_locked'));
    await asApp(db.app, L, (c) => c.query(`update ledger_settings set require_approval = true where tenant_id = $1`, [lockOrg]));
    const draft = await asApp(db.app, L, (c) => insertInvoice(c, lockOrg, { kind: 'sales', contact: cust, control: ar, lines: [[rev, 1, 100]], date: '2026-11-15' }));
    await assert.rejects(asApp(db.app, L, (c) => post(c, draft.entry)), fails('approval_required'));
    await asApp(db.app, L, (c) => c.query(`update journal_entry set status = 'pending_approval' where id = $1`, [draft.entry]));
    await assert.rejects(asApp(db.app, L, (c) => c.query(`update journal_entry set status = 'approved' where id = $1`, [draft.entry])), fails('approver_must_differ'));
    assert.equal((await db.owner.query(`select number from invoice where id = $1`, [draft.id])).rows[0].number, null, 'pending invoice has no number');
  });

  test('A18 four-eyes: whoever edits an invoice draft (header or lines) cannot approve it', async () => {
    const org = await createOrg(db, alice, 'Four eyes invoices');
    const F = { userId: alice, tenantId: org };
    const frank = await insertUser(db, `frank-${crypto.randomUUID()}@inv.test`);
    const gina = await insertUser(db, `gina-${crypto.randomUUID()}@inv.test`);
    const frankEmail = (await db.owner.query(`select email from auth_user where id = $1`, [frank])).rows[0].email;
    const ginaEmail = (await db.owner.query(`select email from auth_user where id = $1`, [gina])).rows[0].email;
    await addMember(db, alice, org, frank, frankEmail, 'admin');
    await addMember(db, alice, org, gina, ginaEmail, 'admin');
    const ar = await mkAccount(F, '1200', 'asset', 'receivable');
    const rev = await mkAccount(F, '4000', 'income', 'sales');
    const cust = await mkContact(F, 'customer', 'C');
    await asApp(db.app, F, (c) => c.query(`update ledger_settings set require_approval = true where tenant_id = $1`, [org]));
    const inv = await asApp(db.app, F, (c) => insertInvoice(c, org, { kind: 'sales', contact: cust, control: ar, lines: [[rev, 1, 100]] }));
    // Frank yalnız fatura başlığını (not) değiştirir; Gina yalnız bir satırın açıklamasını.
    await asApp(db.app, { userId: frank, tenantId: org }, (c) => c.query(`update invoice set notes = 'frank' where id = $1`, [inv.id]));
    await asApp(db.app, { userId: gina, tenantId: org }, (c) => c.query(`update invoice_line set description = 'gina' where invoice_id = $1`, [inv.id]));
    await asApp(db.app, F, (c) => c.query(`update journal_entry set status = 'pending_approval' where id = $1`, [inv.entry]));
    for (const who of [frank, gina, alice]) {
      await assert.rejects(asApp(db.app, { userId: who, tenantId: org }, (c) => c.query(`update journal_entry set status = 'approved' where id = $1`, [inv.entry])), fails('approver_must_differ'));
    }
    const contributors = (await db.owner.query(`select contributors from journal_entry where id = $1`, [inv.entry])).rows[0].contributors as string[];
    assert.ok(contributors.includes(frank) && contributors.includes(gina), 'editors are recorded as contributors');
  });

  test('A18 RLS: another tenant cannot read or write invoices, lines, payments or voids', async () => {
    const inv = await issued();
    for (const table of ['invoice', 'invoice_line', 'payment', 'document_void', 'invoice_profile']) {
      const r = await asApp(db.app, B, (c) => c.query(`select count(*)::int as n from ${table} where tenant_id = $1`, [orgA]));
      assert.equal(r.rows[0].n, 0, table);
    }
    await assert.rejects(asApp(db.app, B, async (c) => {
      const x = crypto.randomUUID();
      const e = (await c.query(`insert into journal_entry (tenant_id, entry_date, currency, source_type, source_id) values ($1, '2026-11-01', 'USD', 'customer_receipt', $2) returning id`, [orgB, x])).rows[0].id;
      await c.query(`insert into payment (id, tenant_id, kind, invoice_id, pay_date, amount_minor, currency, cash_account_id, journal_entry_id) values ($1, $2, 'receipt', $3, '2026-11-02', 1, 'USD', $4, $5)`,
        [x, orgB, inv.id, bSales, e]);
    }));
    // Yabancı kiracının satırına ekleme reddedilir (RLS veya donma kuralı; hangisi önce gelirse).
    await assert.rejects(asApp(db.app, B, (c) => c.query(`insert into invoice_line (tenant_id, invoice_id, line_no, account_id, quantity, unit_price_minor, amount_minor) values ($1, $2, 5, $3, 1, 1, 1)`,
      [orgA, inv.id, acc.sales])));
    const draftA = await asApp(db.app, A, (c) => insertInvoice(c, orgA, sales()));
    await assert.rejects(asApp(db.app, B, (c) => c.query(`insert into invoice_line (tenant_id, invoice_id, line_no, account_id, quantity, unit_price_minor, amount_minor) values ($1, $2, 5, $3, 1, 1, 1)`,
      [orgA, draftA.id, acc.sales])), denied);
    const updated = await asApp(db.app, B, (c) => c.query(`update invoice set notes = 'from B' where id = $1`, [draftA.id]));
    assert.equal(updated.rowCount, 0, 'B cannot see the draft to update it');
    const lines = await db.owner.query(`select count(*)::int as n from invoice_line where invoice_id = any($1)`, [[inv.id, draftA.id]]);
    assert.equal(lines.rows[0].n, 2, 'no line was added from tenant B');
    // Görüntüleyici yazamaz.
    await assert.rejects(asApp(db.app, { userId: erin, tenantId: orgA }, (c) => insertInvoice(c, orgA, sales())));
    await assert.rejects(asApp(db.app, { userId: erin, tenantId: orgA }, (c) => c.query(`insert into invoice_profile (tenant_id, legal_name) values ($1, 'x')`, [orgA])), denied);
  });
});

describe('A19 no over-allocation', () => {
  test('A19 partial receipts are allowed; more than the invoice is refused', async () => {
    const inv = await issued({ lines: [[acc.sales!, 1, 1000]] });
    await asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 400, cash: acc.bank!, control: acc.ar! }));
    await asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 500, cash: acc.bank!, control: acc.ar! }));
    await assert.rejects(asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 101, cash: acc.bank!, control: acc.ar! })), fails('payment_exceeds_open_balance'));
    await asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 100, cash: acc.bank!, control: acc.ar! }));
  });

  test('A19 a credit note cannot exceed the open balance (after receipts and other credit notes)', async () => {
    const inv = await issued({ lines: [[acc.sales!, 1, 1000]] });
    await asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 600, cash: acc.bank!, control: acc.ar! }));
    const credit = (amount: number) => asApp(db.app, A, async (c) => {
      const x = await insertInvoice(c, orgA, { kind: 'credit_note', contact: customer, control: acc.ar!, original: inv.id, lines: [[acc.returns!, 1, amount]], date: '2026-11-05' });
      await post(c, x.entry);
      return x;
    });
    await assert.rejects(credit(401), fails('credit_exceeds_open_balance'));
    const cn = await credit(300);
    await assert.rejects(credit(101), fails('credit_exceeds_open_balance'));
    await assert.rejects(asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 101, cash: acc.bank!, control: acc.ar! })), fails('payment_exceeds_open_balance'));
    // Dekont kaydı alacak hesabını azaltır, gelirin tersini (iade hesabı) yazar.
    const lines = await db.owner.query(`select account_id, amount_minor::int as m from journal_line where entry_id = $1 order by line_no`, [cn.entry]);
    assert.deepEqual(lines.rows, [{ account_id: acc.ar, m: -300 }, { account_id: acc.returns, m: 300 }]);
  });

  test('A19 a credit note must point at a sales invoice of the same customer and control account', async () => {
    const inv = await issued();
    await assert.rejects(asApp(db.app, A, (c) => insertInvoice(c, orgA, { kind: 'credit_note', contact: other, control: acc.ar!, original: inv.id, lines: [[acc.returns!, 1, 1]] })), fails('credit_note_original'));
    const bill = await asApp(db.app, A, async (c) => {
      const b = await insertInvoice(c, orgA, { kind: 'bill', contact: vendor, control: acc.ap!, lines: [[acc.software!, 1, 50]] });
      await post(c, b.entry);
      return b;
    });
    await assert.rejects(asApp(db.app, A, (c) => insertInvoice(c, orgA, { kind: 'credit_note', contact: vendor, control: acc.ap!, original: bill.id, lines: [[acc.returns!, 1, 1]] })));
  });

  test('A19 nothing applies to a draft or voided invoice', async () => {
    const draft = await asApp(db.app, A, (c) => insertInvoice(c, orgA, sales()));
    await assert.rejects(asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: draft.id, amount: 1, cash: acc.bank!, control: acc.ar! })), fails('invoice_not_open'));
    const inv = await issued();
    await asApp(db.app, A, (c) => voidVia(c, orgA, { invoice: inv.id }, inv.entry));
    await assert.rejects(asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 1, cash: acc.bank!, control: acc.ar! })), fails('invoice_not_open'));
    await assert.rejects(asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 1, cash: acc.bank!, control: acc.ar!, date: '2026-10-01' })));
  });
});

describe('A20 linked entries are reversed only by voiding the document', () => {
  test('A20 the general journal cannot reverse an invoice or payment entry', async () => {
    const inv = await issued();
    const pay = await asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 100, cash: acc.bank!, control: acc.ar! }));
    for (const entry of [inv.entry, pay.entry]) {
      await assert.rejects(asApp(db.app, A, async (c) => {
        const rev = await draftReversal(c, orgA, entry);
        await post(c, rev);
      }), fails('linked_entry_reverse_forbidden'));
    }
    // Onay bekleyen yol: ters kayıt onaya gönderilip onaylansa da kesinleşmez.
    const approvals = await createOrg(db, alice, 'Approval reversal');
    const P = { userId: alice, tenantId: approvals };
    const ar = await mkAccount(P, '1200', 'asset', 'receivable');
    const rev = await mkAccount(P, '4000', 'income', 'sales');
    const cust = await mkContact(P, 'customer', 'C');
    const x = await asApp(db.app, P, async (c) => {
      const i = await insertInvoice(c, approvals, { kind: 'sales', contact: cust, control: ar, lines: [[rev, 1, 100]] });
      await post(c, i.entry);
      return i;
    });
    await addMember(db, alice, approvals, erin, 'erin@inv.test', 'admin');
    await asApp(db.app, P, (c) => c.query(`update ledger_settings set require_approval = true where tenant_id = $1`, [approvals]));
    const r = await asApp(db.app, P, async (c) => {
      const id = await draftReversal(c, approvals, x.entry);
      await c.query(`update journal_entry set status = 'pending_approval' where id = $1`, [id]);
      return id;
    });
    await asApp(db.app, { userId: erin, tenantId: approvals }, (c) => c.query(`update journal_entry set status = 'approved' where id = $1`, [r]));
    await assert.rejects(asApp(db.app, P, (c) => post(c, r)), fails('linked_entry_reverse_forbidden'));
  });

  test('A20 a void row must point at a reversal of the target itself', async () => {
    const inv = await issued();
    const otherInv = await issued();
    await assert.rejects(asApp(db.app, A, async (c) => {
      const rev = await draftReversal(c, orgA, otherInv.entry);
      await c.query(`insert into document_void (tenant_id, invoice_id, reversal_entry_id) values ($1, $2, $3)`, [orgA, inv.id, rev]);
    }), fails('void_mismatch'));
    // Hedef bir faturaysa iptal satırı başka bir faturanın ters kaydını kesinleştiremez.
    await assert.rejects(asApp(db.app, A, async (c) => {
      const rev = await draftReversal(c, orgA, inv.entry);
      await c.query(`insert into document_void (tenant_id, payment_id, reversal_entry_id)
        select $1, p.id, $2 from payment p where p.tenant_id = $1 limit 1`, [orgA, rev]);
      await post(c, rev);
    }));
    await assert.rejects(db.owner.query(`update document_void set reason = 'x'`), fails('ledger_is_append_only'));
    await assert.rejects(db.owner.query(`delete from document_void`), fails('ledger_is_append_only'));
  });

  test('A20 an invoice with receipts or credit notes cannot be voided; void the payments first', async () => {
    const inv = await issued();
    const pay = await asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 100, cash: acc.bank!, control: acc.ar! }));
    await assert.rejects(asApp(db.app, A, (c) => voidVia(c, orgA, { invoice: inv.id }, inv.entry)), fails('invoice_has_payments'));
    // İptal satırı kesinleştirmeden önce, eklenirken de reddedilir (erken hata).
    await assert.rejects(asApp(db.app, A, async (c) => {
      const rev = await draftReversal(c, orgA, inv.entry);
      await c.query(`insert into document_void (tenant_id, invoice_id, reversal_entry_id) values ($1, $2, $3)`, [orgA, inv.id, rev]);
    }), fails('invoice_has_payments'));
    await asApp(db.app, A, (c) => voidVia(c, orgA, { payment: pay.id }, pay.entry));
    await asApp(db.app, A, (c) => voidVia(c, orgA, { invoice: inv.id }, inv.entry));
  });

  test('A20 a void is final: its reversal cannot be reversed', async () => {
    const inv = await issued();
    const pay = await asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 100, cash: acc.bank!, control: acc.ar! }));
    const voidEntry = await asApp(db.app, A, (c) => voidVia(c, orgA, { payment: pay.id }, pay.entry));
    await assert.rejects(asApp(db.app, A, async (c) => {
      const rev = await draftReversal(c, orgA, voidEntry);
      await post(c, rev);
    }), fails('document_void_final'));
    // Aynı ödeme ikinci kez iptal edilemez.
    await assert.rejects(asApp(db.app, A, (c) => voidVia(c, orgA, { payment: pay.id }, pay.entry)));
  });
});

describe('A21 status is computed and history is kept', () => {
  test('A21 voiding a payment restores the open balance; nothing is deleted', async () => {
    const inv = await issued({ lines: [[acc.sales!, 1, 1000]] });
    const pay = await asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 1000, cash: acc.bank!, control: acc.ar! }));
    const applied = async () => (await db.owner.query(`select app.invoice_applied_minor($1, $2)::int as n`, [orgA, inv.id])).rows[0].n;
    assert.equal(await applied(), 1000);
    await asApp(db.app, A, (c) => voidVia(c, orgA, { payment: pay.id }, pay.entry));
    assert.equal(await applied(), 0);
    // Yeni tahsilat yeniden kabul edilir; iptal edilen ödeme kayıtta kalır.
    await asApp(db.app, A, (c) => insertPayment(c, orgA, { invoice: inv.id, amount: 1000, cash: acc.bank!, control: acc.ar! }));
    const kept = await db.owner.query(`select count(*)::int as n from payment where invoice_id = $1`, [inv.id]);
    assert.equal(kept.rows[0].n, 2);
    await assert.rejects(db.owner.query(`delete from payment where id = $1`, [pay.id]), fails('payment_immutable'));
    await assert.rejects(db.owner.query(`update payment set amount_minor = 1 where id = $1`, [pay.id]), fails('payment_immutable'));
  });

  test('A21 there is no stored status or overdue column', async () => {
    const cols = await db.owner.query(`select column_name from information_schema.columns where table_name = 'invoice'`);
    const names = cols.rows.map((r) => r.column_name);
    for (const banned of ['status', 'overdue', 'is_overdue', 'paid_minor', 'open_minor']) assert.ok(!names.includes(banned), banned);
  });
});

describe('A23 tax is a manual line', () => {
  test('A23 a tax line goes to the account the user chooses; cash, receivable, payable and equity are refused', async () => {
    const inv = await issued({ lines: [[acc.sales!, 1, 1000], [acc.tax!, 1, 200, true]] });
    assert.equal(inv.total, 1200n);
    const lines = await db.owner.query(`select account_id, amount_minor::int as m from journal_line where entry_id = $1 order by line_no`, [inv.entry]);
    assert.deepEqual(lines.rows, [{ account_id: acc.ar, m: 1200 }, { account_id: acc.sales, m: -1000 }, { account_id: acc.tax, m: -200 }]);
    for (const bad of [acc.bank!, acc.ar!, acc.ap!, acc.equity!, acc.card!]) {
      await assert.rejects(asApp(db.app, A, (c) => insertInvoice(c, orgA, sales({ lines: [[acc.sales!, 1, 100], [bad, 1, 10, true]] }))), fails('invoice_line_account'));
    }
    // Yalnız vergi satırından oluşan fatura kesilemez.
    await assert.rejects(asApp(db.app, A, async (c) => {
      const x = await insertInvoice(c, orgA, sales({ lines: [[acc.tax!, 1, 10, true]] }));
      await post(c, x.entry);
    }), fails('invoice_mismatch'));
  });
});

describe('attachments on bills', () => {
  test('only bills hold attachments; limits are shared with receipts', async () => {
    const inv = await issued();
    const key = `${orgA}/${crypto.randomUUID()}`;
    await assert.rejects(asApp(db.app, A, (c) => c.query(
      `insert into attachment (tenant_id, invoice_id, storage_key, display_name, content_type, size_bytes, sha256) values ($1, $2, $3, 'a.pdf', 'application/pdf', 10, $4)`,
      [orgA, inv.id, key, 'a'.repeat(64)])), fails('attachment_invoice_kind'));
    const bill = await asApp(db.app, A, (c) => insertInvoice(c, orgA, { kind: 'bill', contact: vendor, control: acc.ap!, lines: [[acc.software!, 1, 50]] }));
    await asApp(db.app, A, (c) => c.query(
      `insert into attachment (tenant_id, invoice_id, storage_key, display_name, content_type, size_bytes, sha256) values ($1, $2, $3, 'a.pdf', 'application/pdf', 10, $4)`,
      [orgA, bill.id, key, 'a'.repeat(64)]));
    await assert.rejects(asApp(db.app, A, (c) => c.query(
      `insert into attachment (tenant_id, invoice_id, document_id, storage_key, display_name, content_type, size_bytes, sha256)
       values ($1, $2, gen_random_uuid(), $3, 'a.pdf', 'application/pdf', 10, $4)`,
      [orgA, bill.id, `${orgA}/${crypto.randomUUID()}`, 'b'.repeat(64)])), (e: unknown) => (e as { code?: string }).code === '23514');
  });
});
