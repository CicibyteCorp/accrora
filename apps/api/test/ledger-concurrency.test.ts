// Defter eşzamanlılığı: iki gerçek bağlantı, iki işlem; READ COMMITTED ve REPEATABLE READ.
// İlk işlem değişikliğini yapar ve bekler; ikinci aynı anda başlar; ilki kesinleşince ikincinin
// sonucu ölçülür. Beklenen: iş kuralı hatası ya da serileştirme hatası; asla çift/kurala aykırı kayıt.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { asApp, createOrg, createTestDatabase, insertUser, type TestDatabase } from './helpers/db.ts';

type Isolation = 'read committed' | 'repeatable read';
const levels: Isolation[] = ['read committed', 'repeatable read'];

let db: TestDatabase;
let owner: string;

before(async () => {
  db = await createTestDatabase();
  owner = await insertUser(db, 'race-owner@l.test');
});

after(async () => {
  await db?.close();
});

async function setupOrg(label: string) {
  const tenantId = await createOrg(db, owner, `Race ${label}`);
  const ctx = { userId: owner, tenantId };
  const mk = (code: string, type: string, subtype: string) => asApp(db.app, ctx, async (c) =>
    (await c.query<{ id: string }>(
      `insert into account (tenant_id, code, name, type, subtype) values ($1, $2, $2, $3, $4) returning id`,
      [tenantId, code, type, subtype])).rows[0]!.id);
  return { tenantId, cash: await mk('1000', 'asset', 'cash_bank'), revenue: await mk('4000', 'income', 'sales') };
}

async function begin(tenantId: string, isolation: Isolation): Promise<pg.PoolClient> {
  const c = await db.app.connect();
  await c.query(`begin isolation level ${isolation}`);
  await c.query(`select set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true)`, [owner, tenantId]);
  await c.query('select count(*) from journal_entry'); // anlık görüntü şimdi alınsın
  return c;
}

async function writeEntry(c: pg.PoolClient, tenantId: string, lines: [string, number][], o: { date?: string; key?: string; reversalOf?: string; description?: string } = {}) {
  const r = await c.query<{ id: string }>(
    `insert into journal_entry (tenant_id, entry_type, entry_date, currency, description, idempotency_key, reversal_of)
     values ($1, $2, $3, 'USD', $4, $5, $6) returning id`,
    [tenantId, o.reversalOf ? 'reversal' : 'standard', o.date ?? '2026-11-20', o.description ?? '', o.key ?? null, o.reversalOf ?? null]);
  const id = r.rows[0]!.id;
  let n = 1;
  for (const [account, minor] of lines) {
    await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, $3, $4, $5, 'USD')`,
      [tenantId, id, n++, account, minor]);
  }
  await c.query(`update journal_entry set status = 'posted' where id = $1`, [id]);
  return id;
}

async function race(
  c1: pg.PoolClient, c2: pg.PoolClient,
  first: (c: pg.PoolClient) => Promise<unknown>, second: (c: pg.PoolClient) => Promise<unknown>,
): Promise<string> {
  try {
    await first(c1);
    const pending = second(c2).then(async () => { await c2.query('commit'); return 'ok'; },
      (e: { message?: string }) => e.message ?? 'error');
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

const serializationOr = (expected: RegExp) => (result: string) =>
  expected.test(result) || /could not serialize/.test(result);

for (const level of levels) {
  describe(`ledger races (${level})`, () => {
    test(`two postings with the same idempotency key create one entry (${level})`, async () => {
      const o = await setupOrg(`idem-${level}`);
      const c1 = await begin(o.tenantId, level);
      const c2 = await begin(o.tenantId, level);
      const post = (c: pg.PoolClient) => writeEntry(c, o.tenantId, [[o.cash, 100], [o.revenue, -100]], { key: 'same-key' });
      const second = await race(c1, c2, post, post);
      assert.ok(serializationOr(/duplicate key/)(second), second);
      const r = await db.owner.query(`select count(*)::int as n from journal_entry where tenant_id = $1 and idempotency_key = 'same-key'`, [o.tenantId]);
      assert.equal(r.rows[0].n, 1);
    });

    test(`posting while the period is being locked is refused (${level})`, async () => {
      const o = await setupOrg(`lock-${level}`);
      const c1 = await begin(o.tenantId, level);
      const c2 = await begin(o.tenantId, level);
      const second = await race(c1, c2,
        (c) => c.query(`update ledger_settings set locked_through = '2026-12-31' where tenant_id = $1`, [o.tenantId]),
        (c) => writeEntry(c, o.tenantId, [[o.cash, 100], [o.revenue, -100]], { date: '2026-12-15', description: 'in-locked' }));
      assert.ok(serializationOr(/^period_locked$/)(second), second);
      const r = await db.owner.query(`select count(*)::int as n from journal_entry where tenant_id = $1 and description = 'in-locked'`, [o.tenantId]);
      assert.equal(r.rows[0].n, 0);
    });

    test(`reversing the same entry twice at once creates one reversal (${level})`, async () => {
      const o = await setupOrg(`rev-${level}`);
      const original = await asApp(db.app, { userId: owner, tenantId: o.tenantId }, (c) =>
        writeEntry(c, o.tenantId, [[o.cash, 300], [o.revenue, -300]]));
      const c1 = await begin(o.tenantId, level);
      const c2 = await begin(o.tenantId, level);
      const reverse = (c: pg.PoolClient) => writeEntry(c, o.tenantId, [[o.cash, -300], [o.revenue, 300]], { reversalOf: original });
      const second = await race(c1, c2, reverse, reverse);
      assert.ok(serializationOr(/duplicate key/)(second), second);
      const r = await db.owner.query(`select count(*)::int as n from journal_entry where reversal_of = $1`, [original]);
      assert.equal(r.rows[0].n, 1);
    });

    test(`posting to an account that is being archived is refused (${level})`, async () => {
      const o = await setupOrg(`arch-${level}`);
      const c1 = await begin(o.tenantId, level);
      const c2 = await begin(o.tenantId, level);
      const second = await race(c1, c2,
        (c) => c.query(`update account set status = 'archived' where id = $1`, [o.revenue]),
        (c) => writeEntry(c, o.tenantId, [[o.cash, 100], [o.revenue, -100]], { description: 'to-archived' }));
      assert.ok(serializationOr(/^account_archived$/)(second), second);
      const r = await db.owner.query(`select count(*)::int as n from journal_entry where tenant_id = $1 and description = 'to-archived'`, [o.tenantId]);
      assert.equal(r.rows[0].n, 0);
    });
  });
}
