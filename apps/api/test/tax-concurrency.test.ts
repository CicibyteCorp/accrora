// G3 vergi oranı eşzamanlılığı (A28, K175): iki gerçek bağlantı, iki işlem; READ COMMITTED, REPEATABLE READ, SERIALIZABLE.
// Beklenen: kesinleşen belge, kaydedildiği sürümle kalır (yeni sürüm onu değiştirmez); arşiv ile satır yazımı sıralanır;
// aynı tarihe iki sürüm eklenemez. Hiçbir durumda karışık tutarlı kayıt yok.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { asApp, createOrg, createTestDatabase, insertUser, type TestDatabase } from './helpers/db.ts';
import { insertInvoice, post } from './helpers/invoicing.ts';

type Isolation = 'read committed' | 'repeatable read' | 'serializable';
const levels: Isolation[] = ['read committed', 'repeatable read', 'serializable'];
const SERIAL = /could not serialize|deadlock/;

let db: TestDatabase;
let owner: string;

before(async () => {
  db = await createTestDatabase();
  owner = await insertUser(db, 'race@tax.test');
});

after(async () => {
  await db?.close();
});

async function setupOrg(label: string) {
  const tenantId = await createOrg(db, owner, `Tax race ${label}`);
  const ctx = { userId: owner, tenantId };
  const mk = (code: string, type: string, subtype: string) => asApp(db.app, ctx, async (c) =>
    (await c.query<{ id: string }>(`insert into account (tenant_id, code, name, type, subtype) values ($1, $2, $2, $3, $4) returning id`,
      [tenantId, code, type, subtype])).rows[0]!.id);
  const o = { tenantId, ctx, ar: await mk('1200', 'asset', 'receivable'), sales: await mk('4000', 'income', 'sales'), vat: await mk('2300', 'liability', 'tax_payable'), customer: '', rate: '', v1: '' };
  await asApp(db.app, ctx, async (c) => {
    o.customer = (await c.query<{ id: string }>(`insert into contact (tenant_id, kind, name) values ($1, 'customer', 'C') returning id`, [tenantId])).rows[0]!.id;
    o.rate = (await c.query<{ id: string }>(`insert into tax_rate (tenant_id, name, kind) values ($1, 'KDV', 'vat') returning id`, [tenantId])).rows[0]!.id;
    o.v1 = (await c.query<{ id: string }>(`insert into tax_rate_version (tenant_id, tax_rate_id, rate, account_id, effective_from) values ($1, $2, '18', $3, '2026-01-01') returning id`,
      [tenantId, o.rate, o.vat])).rows[0]!.id;
  });
  return o;
}
type Org = Awaited<ReturnType<typeof setupOrg>>;

/** Taslak satış faturası: 100.00 net + 18.00 vergi (v1'e sabitli). */
const draftInvoice = (o: Org) => asApp(db.app, o.ctx, async (c) => {
  const inv = await insertInvoice(c, o.tenantId, { kind: 'sales', contact: o.customer, control: o.ar, lines: [[o.sales, 1, 10000], [o.vat, 1, 1800, true]] });
  // API'nin yaptığı gibi: vergi satırı sürüme sabitli yazılır (sil + ekle).
  await c.query(`delete from invoice_line where invoice_id = $1 and line_no = 2`, [inv.id]);
  await c.query(`insert into invoice_line (tenant_id, invoice_id, line_no, account_id, quantity, unit_price_minor, amount_minor, is_tax, tax_rate_version_id, tax_base_minor, tax_computed_minor, tax_base_line_no)
    values ($1, $2, 2, $3, 1, 1800, 1800, true, $4, 10000, 1800, 1)`, [o.tenantId, inv.id, o.vat, o.v1]);
  return inv;
});

async function begin(tenantId: string, isolation: Isolation): Promise<pg.PoolClient> {
  const c = await db.app.connect();
  await c.query(`begin isolation level ${isolation}`);
  await c.query(`select set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true)`, [owner, tenantId]);
  await c.query('select count(*) from tax_rate'); // anlık görüntü şimdi alınsın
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

const addVersion = (o: Org, date: string, rate = '20') => (c: pg.PoolClient) =>
  c.query(`insert into tax_rate_version (tenant_id, tax_rate_id, rate, account_id, effective_from) values ($1, $2, $3, $4, $5)`, [o.tenantId, o.rate, rate, o.vat, date]);

describe('A28 rate change during posting (two real connections)', () => {
  for (const level of levels) {
    test(`${level}: posting while a new version is added keeps the saved version and amounts`, async () => {
      const o = await setupOrg(`post-${level}`);
      const inv = await draftInvoice(o);
      const outcome = await race(await begin(o.tenantId, level), await begin(o.tenantId, level),
        (c) => post(c, inv.entry), addVersion(o, '2026-10-01'));
      assert.ok(outcome === 'ok' || SERIAL.test(outcome), outcome);
      const lines = await db.owner.query<{ amount: string }>(`select amount_minor::text as amount from journal_line where entry_id = $1 order by line_no`, [inv.entry]);
      assert.deepEqual(lines.rows.map((x) => x.amount), ['11800', '-10000', '-1800']);
      const status = await db.owner.query<{ status: string }>(`select status from journal_entry where id = $1`, [inv.entry]);
      assert.equal(status.rows[0]!.status, 'posted');
      const pinned = await db.owner.query<{ v: string }>(`select tax_rate_version_id as v from invoice_line where invoice_id = $1 and is_tax`, [inv.id]);
      assert.equal(pinned.rows[0]!.v, o.v1);
    });

    test(`${level}: a version added first, posting second: the posted document still uses its saved version`, async () => {
      const o = await setupOrg(`ver-${level}`);
      const inv = await draftInvoice(o);
      const outcome = await race(await begin(o.tenantId, level), await begin(o.tenantId, level),
        addVersion(o, '2026-10-01'), (c) => post(c, inv.entry));
      assert.ok(outcome === 'ok' || SERIAL.test(outcome), outcome);
      const lines = await db.owner.query<{ amount: string }>(`select amount_minor::text as amount from journal_line where entry_id = $1 order by line_no`, [inv.entry]);
      assert.deepEqual(lines.rows.map((x) => x.amount), ['11800', '-10000', '-1800']);
    });

    test(`${level}: two versions for the same date at once: exactly one wins`, async () => {
      const o = await setupOrg(`dup-${level}`);
      const outcome = await race(await begin(o.tenantId, level), await begin(o.tenantId, level), addVersion(o, '2026-09-01', '19'), addVersion(o, '2026-09-01', '21'));
      assert.notEqual(outcome, 'ok');
      const n = await db.owner.query<{ n: number }>(`select count(*)::int as n from tax_rate_version where tax_rate_id = $1`, [o.rate]);
      assert.equal(n.rows[0]!.n, 2);
    });

    test(`${level}: archiving first blocks a new tax line on the rate`, async () => {
      const o = await setupOrg(`arch-${level}`);
      const draft = await asApp(db.app, o.ctx, (c) => insertInvoice(c, o.tenantId, { kind: 'sales', contact: o.customer, control: o.ar, lines: [[o.sales, 1, 10000]] }));
      const outcome = await race(await begin(o.tenantId, level), await begin(o.tenantId, level),
        (c) => c.query(`update tax_rate set status = 'archived' where id = $1`, [o.rate]),
        (c) => c.query(`insert into invoice_line (tenant_id, invoice_id, line_no, account_id, quantity, unit_price_minor, amount_minor, is_tax, tax_rate_version_id, tax_base_minor, tax_computed_minor, tax_base_line_no)
          values ($1, $2, 2, $3, 1, 1800, 1800, true, $4, 10000, 1800, 1)`, [o.tenantId, draft.id, o.vat, o.v1]));
      assert.ok(/tax_rate_archived/.test(outcome) || SERIAL.test(outcome), outcome);
      const n = await db.owner.query<{ n: number }>(`select count(*)::int as n from invoice_line where invoice_id = $1`, [draft.id]);
      assert.equal(n.rows[0]!.n, 1);
    });
  }
});
