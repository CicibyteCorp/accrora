// Fatura eşzamanlılığı: iki gerçek bağlantı, iki işlem; READ COMMITTED, REPEATABLE READ ve SERIALIZABLE.
// İlk işlem değişikliğini yapar ve bekler; ikinci aynı anda başlar; ilki kesinleşince ikincinin sonucu ölçülür.
// Beklenen: iş kuralı hatası ya da serileştirme hatası; asla çift numara, boşluk veya fazla tahsilat.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { asApp, createOrg, createTestDatabase, insertUser, type TestDatabase } from './helpers/db.ts';
import { draftReversal, insertInvoice, insertPayment, post } from './helpers/invoicing.ts';

type Isolation = 'read committed' | 'repeatable read' | 'serializable';
const levels: Isolation[] = ['read committed', 'repeatable read', 'serializable'];

let db: TestDatabase;
let owner: string;

before(async () => {
  db = await createTestDatabase();
  owner = await insertUser(db, 'race@inv.test');
});

after(async () => {
  await db?.close();
});

async function setupOrg(label: string) {
  const tenantId = await createOrg(db, owner, `Race ${label}`);
  const ctx = { userId: owner, tenantId };
  const mk = (code: string, type: string, subtype: string) => asApp(db.app, ctx, async (c) =>
    (await c.query<{ id: string }>(`insert into account (tenant_id, code, name, type, subtype) values ($1, $2, $2, $3, $4) returning id`,
      [tenantId, code, type, subtype])).rows[0]!.id);
  const o = {
    tenantId, ctx,
    bank: await mk('1010', 'asset', 'cash_bank'), ar: await mk('1200', 'asset', 'receivable'),
    sales: await mk('4000', 'income', 'sales'), returns: await mk('4900', 'income', 'contra_revenue'),
    customer: '',
  };
  o.customer = await asApp(db.app, ctx, async (c) => (await c.query<{ id: string }>(
    `insert into contact (tenant_id, kind, name) values ($1, 'customer', 'C') returning id`, [tenantId])).rows[0]!.id);
  return o;
}
type Org = Awaited<ReturnType<typeof setupOrg>>;

const issuedInvoice = (o: Org, amount = 1000) => asApp(db.app, o.ctx, async (c) => {
  const inv = await insertInvoice(c, o.tenantId, { kind: 'sales', contact: o.customer, control: o.ar, lines: [[o.sales, 1, amount]] });
  await post(c, inv.entry);
  return inv;
});

async function begin(tenantId: string, isolation: Isolation): Promise<pg.PoolClient> {
  const c = await db.app.connect();
  await c.query(`begin isolation level ${isolation}`);
  await c.query(`select set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true)`, [owner, tenantId]);
  await c.query('select count(*) from invoice'); // anlık görüntü şimdi alınsın
  return c;
}

async function race(c1: pg.PoolClient, c2: pg.PoolClient, first: (c: pg.PoolClient) => Promise<unknown>, second: (c: pg.PoolClient) => Promise<unknown>) {
  try {
    await first(c1);
    const pending = second(c2).then(async () => { await c2.query('commit'); return 'ok'; }, (e: { message?: string }) => e.message ?? 'error');
    await new Promise((r) => setTimeout(r, 250));
    await c1.query('commit');
    return await pending;
  } finally {
    await c1.query('rollback').catch(() => {});
    await c2.query('rollback').catch(() => {});
    c1.release();
    c2.release();
  }
}

const serializationOr = (expected: RegExp) => (result: string) => expected.test(result) || /could not serialize/.test(result);
const applied = async (tenantId: string, invoiceId: string) =>
  Number((await db.owner.query(`select app.invoice_applied_minor($1, $2)::bigint as n`, [tenantId, invoiceId])).rows[0].n);

for (const level of levels) {
  describe(`invoicing races (${level})`, () => {
    test(`issuing two invoices at once: no duplicate and no gap (${level})`, async () => {
      const o = await setupOrg(`issue-${level}`);
      const [d1, d2] = [await asApp(db.app, o.ctx, (c) => insertInvoice(c, o.tenantId, { kind: 'sales', contact: o.customer, control: o.ar, lines: [[o.sales, 1, 10]] })),
        await asApp(db.app, o.ctx, (c) => insertInvoice(c, o.tenantId, { kind: 'sales', contact: o.customer, control: o.ar, lines: [[o.sales, 1, 20]] }))];
      const c1 = await begin(o.tenantId, level);
      const c2 = await begin(o.tenantId, level);
      const second = await race(c1, c2, (c) => post(c, d1.entry), (c) => post(c, d2.entry));
      assert.ok(serializationOr(/^ok$/)(second), second);
      if (second !== 'ok') await asApp(db.app, o.ctx, (c) => post(c, d2.entry)); // istemci yeniden dener
      const r = await db.owner.query(`select number::int as n from invoice where tenant_id = $1 order by number`, [o.tenantId]);
      assert.deepEqual(r.rows.map((x) => x.n), [1, 2]);
    });

    test(`two receipts on one invoice at once cannot over-allocate (${level})`, async () => {
      const o = await setupOrg(`pay-${level}`);
      const inv = await issuedInvoice(o);
      const c1 = await begin(o.tenantId, level);
      const c2 = await begin(o.tenantId, level);
      const receipt = (c: pg.PoolClient) => insertPayment(c, o.tenantId, { invoice: inv.id, amount: 600, cash: o.bank, control: o.ar });
      const second = await race(c1, c2, receipt, receipt);
      assert.ok(serializationOr(/^payment_exceeds_open_balance$/)(second), second);
      assert.equal(await applied(o.tenantId, inv.id), 600);
    });

    test(`a credit note and a receipt at once cannot exceed the invoice (${level})`, async () => {
      const o = await setupOrg(`cn-${level}`);
      const inv = await issuedInvoice(o);
      const c1 = await begin(o.tenantId, level);
      const c2 = await begin(o.tenantId, level);
      const second = await race(c1, c2,
        async (c) => {
          const cn = await insertInvoice(c, o.tenantId, { kind: 'credit_note', contact: o.customer, control: o.ar, original: inv.id, lines: [[o.returns, 1, 700]], date: '2026-11-05' });
          await post(c, cn.entry);
        },
        (c) => insertPayment(c, o.tenantId, { invoice: inv.id, amount: 700, cash: o.bank, control: o.ar }));
      assert.ok(serializationOr(/^payment_exceeds_open_balance$/)(second), second);
      assert.equal(await applied(o.tenantId, inv.id), 700);
    });

    test(`voiding the same payment twice at once makes one void (${level})`, async () => {
      const o = await setupOrg(`void-${level}`);
      const inv = await issuedInvoice(o);
      const pay = await asApp(db.app, o.ctx, (c) => insertPayment(c, o.tenantId, { invoice: inv.id, amount: 300, cash: o.bank, control: o.ar }));
      const c1 = await begin(o.tenantId, level);
      const c2 = await begin(o.tenantId, level);
      const voidIt = async (c: pg.PoolClient) => {
        const rev = await draftReversal(c, o.tenantId, pay.entry);
        await c.query(`insert into document_void (tenant_id, payment_id, reversal_entry_id) values ($1, $2, $3)`, [o.tenantId, pay.id, rev]);
        await post(c, rev);
      };
      const second = await race(c1, c2, voidIt, voidIt);
      assert.ok(serializationOr(/duplicate key/)(second), second);
      const r = await db.owner.query(`select count(*)::int as n from document_void where payment_id = $1`, [pay.id]);
      assert.equal(r.rows[0].n, 1);
      assert.equal(await applied(o.tenantId, inv.id), 0);
    });

    test(`voiding an invoice while a receipt is posted at once: never both (${level})`, async () => {
      const o = await setupOrg(`voidpay-${level}`);
      const inv = await issuedInvoice(o);
      const c1 = await begin(o.tenantId, level);
      const c2 = await begin(o.tenantId, level);
      const second = await race(c1, c2,
        (c) => insertPayment(c, o.tenantId, { invoice: inv.id, amount: 100, cash: o.bank, control: o.ar }),
        async (c) => {
          const rev = await draftReversal(c, o.tenantId, inv.entry);
          await c.query(`insert into document_void (tenant_id, invoice_id, reversal_entry_id) values ($1, $2, $3)`, [o.tenantId, inv.id, rev]);
          await post(c, rev);
        });
      assert.ok(serializationOr(/^invoice_has_payments$/)(second), second);
      const voids = await db.owner.query(`select count(*)::int as n from document_void where invoice_id = $1`, [inv.id]);
      assert.equal(voids.rows[0].n, 0);
      assert.equal(await applied(o.tenantId, inv.id), 100);
    });

    test(`issuing while the period is being locked is refused (${level})`, async () => {
      const o = await setupOrg(`lock-${level}`);
      const d = await asApp(db.app, o.ctx, (c) => insertInvoice(c, o.tenantId, { kind: 'sales', contact: o.customer, control: o.ar, lines: [[o.sales, 1, 10]], date: '2026-12-15', due: '2026-12-31' }));
      const c1 = await begin(o.tenantId, level);
      const c2 = await begin(o.tenantId, level);
      const second = await race(c1, c2,
        (c) => c.query(`update ledger_settings set locked_through = '2026-12-31' where tenant_id = $1`, [o.tenantId]),
        (c) => post(c, d.entry));
      assert.ok(serializationOr(/^period_locked$/)(second), second);
      const r = await db.owner.query(`select number from invoice where id = $1`, [d.id]);
      assert.equal(r.rows[0].number, null, 'no number was consumed');
      const s = await db.owner.query(`select next_invoice_number::int as n from ledger_settings where tenant_id = $1`, [o.tenantId]);
      assert.equal(s.rows[0].n, 1);
    });
  });
}
