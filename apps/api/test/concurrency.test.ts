// Eşzamanlılık: iki gerçek bağlantı, iki ayrı READ COMMITTED işlem.
// 1) İki sahipli organizasyon artık kurulamaz (tek sahip, K171): eski "iki sahip birbirini düşürür" senaryosunun
//    yerini ownership-transfer.test.ts'teki eşzamanlı devir ve devir/silme yarışı testleri alır.
// 2) Aynı kullanıcının eşzamanlı ilk iki organizasyon kurulumu tek faturalama hesabı üretir.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { createTestDatabase, insertUser, type TestDatabase } from './helpers/db.ts';

let db: TestDatabase;

before(async () => {
  db = await createTestDatabase();
});

after(async () => {
  await db?.close();
});

type Isolation = 'read committed' | 'repeatable read' | 'serializable';
const levels: Isolation[] = ['read committed', 'repeatable read', 'serializable'];

async function begin(userId: string, tenantId = '', isolation: Isolation = 'read committed'): Promise<pg.PoolClient> {
  const c = await db.app.connect();
  await c.query(`begin isolation level ${isolation}`);
  await c.query(`select set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true)`, [userId, tenantId]);
  return c;
}

/** İki işlemi çakıştırır: ilki değişikliği yapar (kesinleşmeden), ikincisi aynı anda başlar. */
async function race(
  first: (c: pg.PoolClient) => Promise<unknown>,
  second: (c: pg.PoolClient) => Promise<unknown>,
  c1: pg.PoolClient,
  c2: pg.PoolClient,
) {
  const results: { first?: unknown; second?: unknown } = {};
  try {
    await first(c1);
    const pending = second(c2).then(
      () => 'ok',
      (e: { message?: string }) => e.message ?? 'error',
    );
    // İkinci işlem kilitte beklerse ilki kesinleşince devam eder.
    await new Promise((r) => setTimeout(r, 200));
    await c1.query('commit');
    results.first = 'ok';
    results.second = await pending;
    if (results.second === 'ok') await c2.query('commit');
    else await c2.query('rollback');
  } finally {
    await c1.query('rollback').catch(() => {});
    await c2.query('rollback').catch(() => {});
    c1.release();
    c2.release();
  }
  return results;
}

describe('billing account under concurrency', () => {
  for (const level of levels) {
    test(`two simultaneous first organizations share one billing account (${level})`, async () => {
      const u = await insertUser(db, `race-billing-${level.replace(' ', '-')}@c.test`);
      const c1 = await begin(u, '', level);
      const c2 = await begin(u, '', level);
      await c1.query('select count(*) from billing_account');
      await c2.query('select count(*) from billing_account');
      const create = (name: string) => (c: pg.PoolClient) =>
        c.query(`select app.create_organization($1, null, 'USD', 'en', 'UTC')`, [name]);
      const r = await race(create('First'), create('Second'), c1, c2);
      assert.ok(r.second === 'ok' || /could not serialize/.test(String(r.second)), String(r.second));
      const accounts = await db.owner.query(`select id from billing_account where owner_user_id = $1`, [u]);
      assert.equal(accounts.rowCount, 1);
      const orgs = await db.owner.query(`select distinct billing_account_id from organization where created_by = $1`, [u]);
      assert.equal(orgs.rowCount, 1);
    });
  }
});
