// Kiracılar arası erişim test paketi — veritabanı katmanı.
// Uygulama rolü (accrora_app) RLS'i atlayamaz ve tablo sahibi değildir; sunucu kodu
// hata yapsa bile başka kiracının satırına ulaşılamadığını burada gösteriyoruz.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { asApp, createOrg, createTestDatabase, insertUser, type TestDatabase } from './helpers/db.ts';

let db: TestDatabase;
let alice: string; // A sahibi
let bob: string; // B sahibi
let carol: string; // A üyesi, sonra yönetici
let erin: string; // A üyesi
let dave: string; // kiracısız
let orgA: string;
let orgB: string;

const rlsViolation = (e: unknown) => (e as { code?: string }).code === '42501';
const raised = (message: string) => (e: unknown) => (e as { message?: string }).message === message;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

async function invite(by: string, tenant: string, email: string, role: string, token = randomBytes(32).toString('base64url')) {
  await asApp(db.app, { userId: by, tenantId: tenant }, (c) =>
    c.query(
      `insert into invitation (tenant_id, email, role, token_hash, invited_by, expires_at)
       values ($1, $2, $3, $4, $5, now() + interval '7 days')`,
      [tenant, email, role, hash(token), by],
    ));
  return token;
}

async function accept(userId: string, token: string) {
  return asApp(db.app, { userId }, (c) =>
    c.query(`select * from app.accept_invitation($1)`, [hash(token)]));
}

before(async () => {
  db = await createTestDatabase();
  alice = await insertUser(db, 'alice@a.test');
  bob = await insertUser(db, 'bob@b.test');
  carol = await insertUser(db, 'carol@a.test');
  erin = await insertUser(db, 'erin@a.test');
  dave = await insertUser(db, 'dave@d.test');
  orgA = await createOrg(db, alice, 'Org A');
  orgB = await createOrg(db, bob, 'Org B');
  await accept(carol, await invite(alice, orgA, 'carol@a.test', 'member'));
  await accept(erin, await invite(alice, orgA, 'erin@a.test', 'member'));
});

after(async () => {
  await db?.close();
});

describe('application role', () => {
  test('is not superuser, cannot bypass RLS and cannot create roles or databases', async () => {
    const r = await db.owner.query(
      `select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = 'accrora_app'`,
    );
    assert.deepEqual(r.rows[0], { rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false });
  });

  test('is not a member of the owner role', async () => {
    const r = await db.owner.query(`select pg_has_role('accrora_app', 'accrora_owner', 'member') as m`);
    assert.equal(r.rows[0].m, false);
  });

  test('owns no table, view, sequence or function', async () => {
    const r = await db.owner.query(
      `select c.relname from pg_class c join pg_roles o on o.oid = c.relowner
        where o.rolname = 'accrora_app'
       union all
       select p.proname from pg_proc p join pg_roles o on o.oid = p.proowner
        where o.rolname = 'accrora_app'`,
    );
    assert.deepEqual(r.rows, []);
  });

  test('every non-identity table in public has row level security enabled', async () => {
    const r = await db.owner.query(
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relname not like 'auth\\_%'`,
    );
    assert.ok(r.rows.length >= 5, 'expected tenant tables');
    for (const row of r.rows) assert.equal(row.relrowsecurity, true, row.relname);
  });

  test('every table with tenant_id has row level security enabled', async () => {
    const r = await db.owner.query(
      `select c.relname, c.relrowsecurity from pg_attribute a
         join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
        where a.attname = 'tenant_id' and not a.attisdropped and c.relkind = 'r' and n.nspname = 'public'`,
    );
    assert.ok(r.rows.length >= 3);
    for (const row of r.rows) assert.equal(row.relrowsecurity, true, row.relname);
  });

  test('security definer functions pin search_path and are not executable by PUBLIC', async () => {
    const r = await db.owner.query(
      `select p.proname, p.proconfig, has_function_privilege('public', p.oid, 'execute') as pub
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'app' and p.prosecdef`,
    );
    assert.ok(r.rows.length >= 3);
    for (const row of r.rows) {
      assert.ok((row.proconfig ?? []).some((s: string) => s.startsWith('search_path=')), row.proname);
      assert.equal(row.pub, false, row.proname);
    }
  });

  test('cannot read the migration journal', async () => {
    await assert.rejects(
      asApp(db.app, { userId: alice }, (c) => c.query('select * from drizzle.__drizzle_migrations')),
      rlsViolation,
    );
  });
});

describe('without context', () => {
  test('sees no tenant data at all', async () => {
    await asApp(db.app, {}, async (c) => {
      for (const table of ['organization', 'billing_account', 'membership', 'invitation', 'audit_log']) {
        const r = await c.query(`select count(*)::int as n from ${table}`);
        assert.equal(r.rows[0].n, 0, table);
      }
    });
  });

  test('cannot create an organization', async () => {
    await assert.rejects(
      asApp(db.app, {}, (c) => c.query(`select app.create_organization('X', null, 'USD', 'en', 'UTC')`)),
      raised('not_authenticated'),
    );
  });

  test('a malformed tenant id fails closed', async () => {
    await assert.rejects(asApp(db.app, { userId: alice, tenantId: 'not-a-uuid' }, (c) =>
      c.query('select count(*) from membership')));
  });
});

describe('organizations and billing accounts', () => {
  test('a user lists only organizations they belong to', async () => {
    const rows = await asApp(db.app, { userId: alice }, (c) => c.query('select id from organization'));
    assert.deepEqual(rows.rows.map((r) => r.id), [orgA]);
    const none = await asApp(db.app, { userId: dave }, (c) => c.query('select id from organization'));
    assert.equal(none.rowCount, 0);
  });

  test('inside a tenant context only that organization is visible, even to a member of several', async () => {
    const multi = await insertUser(db, 'multi@m.test');
    const first = await createOrg(db, multi, 'Multi 1');
    const second = await createOrg(db, multi, 'Multi 2');
    const inFirst = await asApp(db.app, { userId: multi, tenantId: first }, (c) => c.query('select id from organization'));
    assert.deepEqual(inFirst.rows.map((r) => r.id), [first]);
    const all = await asApp(db.app, { userId: multi }, (c) => c.query('select id from organization order by created_at'));
    assert.deepEqual(all.rows.map((r) => r.id), [first, second]);
  });

  test('a non-member gets nothing even when naming the other tenant', async () => {
    await asApp(db.app, { userId: alice, tenantId: orgB }, async (c) => {
      assert.equal((await c.query('select * from organization where id = $1', [orgB])).rowCount, 0);
      assert.equal((await c.query('select * from membership where tenant_id = $1', [orgB])).rowCount, 0);
      assert.equal((await c.query('select * from invitation where tenant_id = $1', [orgB])).rowCount, 0);
      assert.equal((await c.query('select * from audit_log where tenant_id = $1', [orgB])).rowCount, 0);
    });
  });

  test('a non-member cannot update another tenant', async () => {
    const r = await asApp(db.app, { userId: alice, tenantId: orgB }, (c) =>
      c.query(`update organization set display_name = 'pwned' where id = $1`, [orgB]));
    assert.equal(r.rowCount, 0);
    const check = await asApp(db.app, { userId: bob, tenantId: orgB }, (c) =>
      c.query('select display_name from organization where id = $1', [orgB]));
    assert.equal(check.rows[0].display_name, 'Org B');
  });

  test('the billing account is visible only to its owner', async () => {
    const mine = await asApp(db.app, { userId: alice }, (c) => c.query('select owner_user_id from billing_account'));
    assert.deepEqual(mine.rows.map((r) => r.owner_user_id), [alice]);
    const teammate = await asApp(db.app, { userId: carol }, (c) => c.query('select * from billing_account'));
    assert.equal(teammate.rowCount, 0);
  });

  test('the application cannot move an organization to another billing account or delete it', async () => {
    await assert.rejects(asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(`update organization set billing_account_id = billing_account_id where id = $1`, [orgA])), rlsViolation);
    await assert.rejects(asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(`delete from organization where id = $1`, [orgA])), rlsViolation);
  });

  test('a second organization reuses the user\'s billing account', async () => {
    const second = await createOrg(db, alice, 'Org A2');
    const r = await db.owner.query(
      `select count(distinct billing_account_id)::int as accounts, count(*)::int as orgs
         from organization where created_by = $1`, [alice]);
    assert.deepEqual(r.rows[0], { accounts: 1, orgs: 2 });
    const owned = await db.owner.query(`select count(*)::int as n from billing_account where owner_user_id = $1`, [alice]);
    assert.equal(owned.rows[0].n, 1);
    assert.ok(second);
  });

  test('an organization cannot use a currency the accounting core does not know', async () => {
    await assert.rejects(
      asApp(db.app, { userId: alice }, (c) => c.query(`select app.create_organization('X', null, 'XXX', 'en', 'UTC')`)),
      (e: unknown) => (e as { code?: string }).code === '23514',
    );
  });

  test('an unverified user cannot create an organization', async () => {
    const unverified = await insertUser(db, 'new@n.test', false);
    await assert.rejects(createOrg(db, unverified, 'N'), raised('email_not_verified'));
  });
});

describe('memberships', () => {
  test('tenant A context shows only tenant A members', async () => {
    const r = await asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query('select user_id, tenant_id from membership order by user_id'));
    assert.deepEqual(new Set(r.rows.map((x) => x.tenant_id)), new Set([orgA]));
    assert.deepEqual(new Set(r.rows.map((x) => x.user_id)), new Set([alice, carol, erin]));
  });

  test('memberships cannot be inserted directly', async () => {
    await assert.rejects(asApp(db.app, { userId: bob, tenantId: orgA }, (c) =>
      c.query(`insert into membership (tenant_id, user_id, role) values ($1, $2, 'owner')`, [orgA, bob])), rlsViolation);
    await assert.rejects(asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(`insert into membership (tenant_id, user_id, role) values ($1, $2, 'member')`, [orgA, dave])), rlsViolation);
  });

  test('a plain member cannot change roles', async () => {
    const r = await asApp(db.app, { userId: carol, tenantId: orgA }, (c) =>
      c.query(`update membership set role = 'admin' where user_id = $1 and tenant_id = $2`, [carol, orgA]));
    assert.equal(r.rowCount, 0);
  });

  test('an owner cannot change roles in another tenant', async () => {
    const r = await asApp(db.app, { userId: bob, tenantId: orgA }, (c) =>
      c.query(`update membership set role = 'viewer' where tenant_id = $1`, [orgA]));
    assert.equal(r.rowCount, 0);
    const d = await asApp(db.app, { userId: bob, tenantId: orgA }, (c) =>
      c.query(`delete from membership where tenant_id = $1`, [orgA]));
    assert.equal(d.rowCount, 0);
  });

  test('an admin cannot create an owner or touch the owner', async () => {
    await asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(`update membership set role = 'admin' where user_id = $1 and tenant_id = $2`, [carol, orgA]));
    await assert.rejects(asApp(db.app, { userId: carol, tenantId: orgA }, (c) =>
      c.query(`update membership set role = 'owner' where user_id = $1 and tenant_id = $2`, [erin, orgA])), rlsViolation);
    const r = await asApp(db.app, { userId: carol, tenantId: orgA }, (c) =>
      c.query(`update membership set role = 'viewer' where user_id = $1 and tenant_id = $2`, [alice, orgA]));
    assert.equal(r.rowCount, 0);
    const ok = await asApp(db.app, { userId: carol, tenantId: orgA }, (c) =>
      c.query(`update membership set role = 'accountant' where user_id = $1 and tenant_id = $2`, [erin, orgA]));
    assert.equal(ok.rowCount, 1);
  });

  test('the last owner cannot be demoted or removed', async () => {
    await assert.rejects(asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(`update membership set role = 'admin' where user_id = $1 and tenant_id = $2`, [alice, orgA])),
      raised('last_owner'));
    await assert.rejects(asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(`delete from membership where user_id = $1 and tenant_id = $2`, [alice, orgA])),
      raised('last_owner'));
  });
});

describe('invitations', () => {
  test('an admin of tenant A cannot invite into tenant B', async () => {
    await assert.rejects(invite(alice, orgB, 'x@x.test', 'member'), rlsViolation);
    // Bağlam A, satır B: WITH CHECK reddeder.
    await assert.rejects(asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(
        `insert into invitation (tenant_id, email, role, token_hash, invited_by, expires_at)
         values ($1, 'x@x.test', 'member', $2, $3, now() + interval '1 day')`,
        [orgB, hash('t'), alice],
      )), rlsViolation);
  });

  test('a plain member cannot invite', async () => {
    await assert.rejects(invite(erin, orgA, 'y@y.test', 'viewer'), rlsViolation);
  });

  test('an invitation cannot grant ownership', async () => {
    await assert.rejects(invite(alice, orgA, 'z@z.test', 'owner'));
  });

  test('invitations of tenant A are invisible from tenant B', async () => {
    await invite(alice, orgA, 'visible@a.test', 'viewer');
    const r = await asApp(db.app, { userId: bob, tenantId: orgB }, (c) =>
      c.query(`select * from invitation where email = 'visible@a.test'`));
    assert.equal(r.rowCount, 0);
  });

  test('only the invited email can accept, only once, and not after expiry', async () => {
    const token = await invite(alice, orgA, 'dave@d.test', 'viewer');
    await assert.rejects(accept(bob, token), raised('invitation_invalid'));
    await assert.rejects(accept(dave, 'wrong-token'), raised('invitation_invalid'));
    const r = await accept(dave, token);
    assert.deepEqual(r.rows[0], { tenant_id: orgA, role: 'viewer' });
    await assert.rejects(accept(dave, token), raised('invitation_invalid'));

    const late = await invite(bob, orgB, 'dave@d.test', 'viewer');
    await db.owner.query(`update invitation set expires_at = now() - interval '1 second' where token_hash = $1`, [hash(late)]);
    await assert.rejects(accept(dave, late), raised('invitation_invalid'));
  });

  test('a revoked invitation cannot be accepted', async () => {
    const token = await invite(bob, orgB, 'erin@a.test', 'viewer');
    await asApp(db.app, { userId: bob, tenantId: orgB }, (c) =>
      c.query(`update invitation set revoked_at = now() where token_hash = $1`, [hash(token)]));
    await assert.rejects(accept(erin, token), raised('invitation_invalid'));
  });
});

describe('audit log', () => {
  test('entries are tenant scoped', async () => {
    await asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(`insert into audit_log (tenant_id, actor_user_id, action) values ($1, $2, 'test.a')`, [orgA, alice]));
    const other = await asApp(db.app, { userId: bob, tenantId: orgB }, (c) =>
      c.query(`select * from audit_log where action = 'test.a'`));
    assert.equal(other.rowCount, 0);
    const mine = await asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(`select * from audit_log where action = 'test.a'`));
    assert.equal(mine.rowCount, 1);
  });

  test('cannot be written into another tenant or under another actor', async () => {
    await assert.rejects(asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(`insert into audit_log (tenant_id, actor_user_id, action) values ($1, $2, 'x')`, [orgB, alice])), rlsViolation);
    await assert.rejects(asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(`insert into audit_log (tenant_id, actor_user_id, action) values ($1, $2, 'x')`, [orgA, bob])), rlsViolation);
  });

  test('is append-only for the application and for the owner', async () => {
    await assert.rejects(asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(`update audit_log set action = 'changed'`)), rlsViolation);
    await assert.rejects(asApp(db.app, { userId: alice, tenantId: orgA }, (c) =>
      c.query(`delete from audit_log`)), rlsViolation);
    await assert.rejects(db.owner.query(`update audit_log set action = 'changed'`), raised('audit_log_is_append_only'));
    await assert.rejects(db.owner.query(`delete from audit_log`), raised('audit_log_is_append_only'));
    await assert.rejects(db.owner.query(`truncate audit_log`), raised('audit_log_is_append_only'));
  });
});
