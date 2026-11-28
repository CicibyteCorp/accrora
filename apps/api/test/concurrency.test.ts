// Eşzamanlılık: iki gerçek bağlantı, iki ayrı READ COMMITTED işlem.
// 1) İki sahip aynı anda birbirinin sahipliğini kaldıramaz (rol düşürme ve üyelik silme yolları).
// 2) Aynı kullanıcının eşzamanlı ilk iki organizasyon kurulumu tek faturalama hesabı üretir.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import type pg from 'pg';
import { asApp, createOrg, createTestDatabase, insertUser, type TestDatabase } from './helpers/db.ts';

let db: TestDatabase;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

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

/** İki sahipli bir organizasyon kurar. */
async function twoOwners(label: string) {
  const a = await insertUser(db, `a-${label}@c.test`);
  const b = await insertUser(db, `b-${label}@c.test`);
  const org = await createOrg(db, a, `Org ${label}`);
  const token = randomBytes(32).toString('base64url');
  await asApp(db.app, { userId: a, tenantId: org }, (c) => c.query(
    `insert into invitation (tenant_id, email, role, token_hash, invited_by, expires_at)
     values ($1, $2, 'admin', $3, $4, now() + interval '1 day')`, [org, `b-${label}@c.test`, hash(token), a]));
  await asApp(db.app, { userId: b }, (c) => c.query('select * from app.accept_invitation($1)', [hash(token)]));
  await asApp(db.app, { userId: a, tenantId: org }, (c) =>
    c.query(`update membership set role = 'owner' where tenant_id = $1 and user_id = $2`, [org, b]));
  return { a, b, org };
}

async function owners(org: string): Promise<number> {
  const r = await db.owner.query(`select count(*)::int as n from membership where tenant_id = $1 and role = 'owner'`, [org]);
  return r.rows[0].n;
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

/** Daha sıkı yalıtımda ikinci işlem ya iş kuralıyla ya da serileştirme hatasıyla (40001) reddedilir. */
const refused = (result: unknown) => result === 'last_owner' || /could not serialize/.test(String(result));

describe('the last owner under concurrency', () => {
  for (const level of levels) {
    test(`two owners demoting each other at the same time leave one owner (${level})`, async () => {
      const { a, b, org } = await twoOwners(`demote-${level.replace(' ', '-')}`);
      const c1 = await begin(a, org, level);
      const c2 = await begin(b, org, level);
      // Anlık görüntü iki işlemde de değişiklikten önce alınsın.
      await c1.query('select count(*) from membership');
      await c2.query('select count(*) from membership');
      const r = await race(
        (c) => c.query(`update membership set role = 'member' where tenant_id = $1 and user_id = $2`, [org, b]),
        (c) => c.query(`update membership set role = 'member' where tenant_id = $1 and user_id = $2`, [org, a]),
        c1, c2,
      );
      assert.ok(refused(r.second), String(r.second));
      assert.equal(await owners(org), 1);
    });

    test(`two owners removing each other at the same time leave one owner (${level})`, async () => {
      const { a, b, org } = await twoOwners(`remove-${level.replace(' ', '-')}`);
      const c1 = await begin(a, org, level);
      const c2 = await begin(b, org, level);
      await c1.query('select count(*) from membership');
      await c2.query('select count(*) from membership');
      const r = await race(
        (c) => c.query(`delete from membership where tenant_id = $1 and user_id = $2`, [org, b]),
        (c) => c.query(`delete from membership where tenant_id = $1 and user_id = $2`, [org, a]),
        c1, c2,
      );
      assert.ok(refused(r.second), String(r.second));
      assert.equal(await owners(org), 1);
    });
  }
});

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
