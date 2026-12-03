// Şema (src/db/schema.ts) ile depodaki SQL migrasyonları birbirinden kopamaz:
// şemada yapılan her değişiklik gözden geçirilmiş bir migrasyon dosyası gerektirir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const apiDir = fileURLToPath(new URL('..', import.meta.url));

test('the Drizzle schema has no changes missing from the SQL migrations', async () => {
  // drizzle-kit çıktı yolunu göreli bekler; geçici kopya apps/api altında açılır ve silinir.
  const rel = `.drift-${randomBytes(4).toString('hex')}`;
  const out = join(apiDir, rel);
  try {
    await cp(join(apiDir, 'drizzle'), out, { recursive: true });
    const before = (await readdir(out)).sort();
    const { stdout, stderr } = await run(
      join(apiDir, 'node_modules/.bin/drizzle-kit'),
      ['generate', '--dialect', 'postgresql', '--schema', './src/db/schema.ts', '--out', `./${rel}`],
      { cwd: apiDir, env: { ...process.env, NO_COLOR: '1' } },
    );
    assert.match(`${stdout}\n${stderr}`, /No schema changes/);
    assert.deepEqual((await readdir(out)).sort(), before);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test('migration files are numbered without gaps and listed in the journal', async () => {
  const files = (await readdir(join(apiDir, 'drizzle'))).filter((f) => f.endsWith('.sql')).sort();
  const { default: journal } = await import(join(apiDir, 'drizzle/meta/_journal.json'), { with: { type: 'json' } });
  const tags = (journal as { entries: { idx: number; tag: string }[] }).entries.map((e) => `${e.tag}.sql`);
  assert.deepEqual(files, tags);
  files.forEach((f, i) => assert.ok(f.startsWith(String(i).padStart(4, '0')), f));
});

test('upgrading a database from 0003 keeps data and backfills ledger settings', async () => {
  const { bootstrapCluster, createDatabase, dropDatabase } = await import('../src/db/bootstrap.ts');
  const { runMigrations } = await import('../src/db/migrate.ts');
  const { default: pg } = await import('pg');
  const { mkdir, writeFile, copyFile, readFile } = await import('node:fs/promises');
  const admin = process.env.DATABASE_ADMIN_URL!;
  const ownerPassword = process.env.ACCRORA_OWNER_PASSWORD!;
  const appPassword = process.env.ACCRORA_APP_PASSWORD!;
  assert.ok(admin && ownerPassword && appPassword, 'database env');
  const name = `accrora_test_upgrade_${randomBytes(4).toString('hex')}`;
  const url = (user: string, password: string) => {
    const u = new URL(admin); u.username = user; u.password = password; u.pathname = `/${name}`; return u.toString();
  };
  // 0000–0003 ile eski bir veritabanı.
  const rel = `.upgrade-${randomBytes(4).toString('hex')}`;
  const old = join(apiDir, rel);
  await mkdir(join(old, 'meta'), { recursive: true });
  const journal = JSON.parse(await readFile(join(apiDir, 'drizzle/meta/_journal.json'), 'utf8'));
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 3);
  await writeFile(join(old, 'meta/_journal.json'), JSON.stringify(journal));
  for (const e of journal.entries) await copyFile(join(apiDir, 'drizzle', `${e.tag}.sql`), join(old, `${e.tag}.sql`));
  await bootstrapCluster(admin, { ownerPassword, appPassword });
  await createDatabase(admin, name);
  const ownerPool = new pg.Pool({ connectionString: url('accrora_owner', ownerPassword) });
  const appPool = new pg.Pool({ connectionString: url('accrora_app', appPassword) });
  try {
    await runMigrations(url('accrora_owner', ownerPassword), old);
    await ownerPool.query(`insert into auth_user (id, name, email, email_verified) values ('u-old', 'Old', 'old@u.test', true)`);
    const ctx = async <T>(tenant: string, fn: (c: import('pg').PoolClient) => Promise<T>) => {
      const c = await appPool.connect();
      try {
        await c.query('begin');
        await c.query(`select set_config('app.user_id', 'u-old', true), set_config('app.tenant_id', $1, true)`, [tenant]);
        const r = await fn(c);
        await c.query('commit');
        return r;
      } finally { c.release(); }
    };
    const org = await ctx('', async (c) => (await c.query(`select app.create_organization('Old Co', null, 'TRY', 'tr', 'UTC') as id`)).rows[0].id as string);

    // Yükseltme: 0004 ve 0005.
    await runMigrations(url('accrora_owner', ownerPassword));
    const settings = await ownerPool.query(`select tenant_id, next_entry_number::int as n from ledger_settings`);
    assert.deepEqual(settings.rows, [{ tenant_id: org, n: 1 }]);
    const kept = await ownerPool.query(`select display_name from organization where id = $1`, [org]);
    assert.equal(kept.rows[0].display_name, 'Old Co');
    // Eski organizasyonda defter çalışır.
    const number = await ctx(org, async (c) => {
      const a = (code: string, type: string, subtype: string) => c.query(
        `insert into account (tenant_id, code, name, type, subtype) values ($1, $2, $2, $3, $4) returning id`, [org, code, type, subtype]);
      const cash = (await a('1000', 'asset', 'cash_bank')).rows[0].id;
      const sales = (await a('4000', 'income', 'sales')).rows[0].id;
      const e = (await c.query(`insert into journal_entry (tenant_id, entry_date, currency) values ($1, '2026-11-28', 'TRY') returning id`, [org])).rows[0].id;
      await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, 1, $3, 100, 'TRY'), ($1, $2, 2, $4, -100, 'TRY')`, [org, e, cash, sales]);
      return (await c.query(`update journal_entry set status = 'posted' where id = $1 returning entry_number::int as n`, [e])).rows[0].n;
    });
    assert.equal(number, 1);
  } finally {
    await ownerPool.end();
    await appPool.end();
    await dropDatabase(admin, name);
    await rm(old, { recursive: true, force: true });
  }
});

test('upgrading from 0005 backfills contributors on open entries', async () => {
  const { bootstrapCluster, createDatabase, dropDatabase } = await import('../src/db/bootstrap.ts');
  const { runMigrations } = await import('../src/db/migrate.ts');
  const { default: pg } = await import('pg');
  const { mkdir, writeFile, copyFile, readFile } = await import('node:fs/promises');
  const admin = process.env.DATABASE_ADMIN_URL!;
  const ownerPassword = process.env.ACCRORA_OWNER_PASSWORD!;
  const appPassword = process.env.ACCRORA_APP_PASSWORD!;
  const name = `accrora_test_upgrade_${randomBytes(4).toString('hex')}`;
  const url = (user: string, password: string) => {
    const u = new URL(admin); u.username = user; u.password = password; u.pathname = `/${name}`; return u.toString();
  };
  const rel = `.upgrade-${randomBytes(4).toString('hex')}`;
  const old = join(apiDir, rel);
  await mkdir(join(old, 'meta'), { recursive: true });
  const journal = JSON.parse(await readFile(join(apiDir, 'drizzle/meta/_journal.json'), 'utf8'));
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 5);
  await writeFile(join(old, 'meta/_journal.json'), JSON.stringify(journal));
  for (const e of journal.entries) await copyFile(join(apiDir, 'drizzle', `${e.tag}.sql`), join(old, `${e.tag}.sql`));
  await bootstrapCluster(admin, { ownerPassword, appPassword });
  await createDatabase(admin, name);
  const ownerPool = new pg.Pool({ connectionString: url('accrora_owner', ownerPassword) });
  const appPool = new pg.Pool({ connectionString: url('accrora_app', appPassword) });
  try {
    await runMigrations(url('accrora_owner', ownerPassword), old);
    await ownerPool.query(`insert into auth_user (id, name, email, email_verified) values ('u5', 'U5', 'u5@u.test', true)`);
    const c = await appPool.connect();
    let entry = '';
    try {
      await c.query('begin');
      await c.query(`select set_config('app.user_id', 'u5', true)`);
      const org = (await c.query(`select app.create_organization('Five', null, 'USD', 'en', 'UTC') as id`)).rows[0].id;
      await c.query(`select set_config('app.tenant_id', $1, true)`, [org]);
      const a = (code: string, type: string, subtype: string) => c.query(
        `insert into account (tenant_id, code, name, type, subtype) values ($1, $2, $2, $3, $4) returning id`, [org, code, type, subtype]);
      const cash = (await a('1000', 'asset', 'cash_bank')).rows[0].id;
      const sales = (await a('4000', 'income', 'sales')).rows[0].id;
      entry = (await c.query(`insert into journal_entry (tenant_id, entry_date, currency) values ($1, '2026-11-28', 'USD') returning id`, [org])).rows[0].id;
      await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, 1, $3, 5, 'USD'), ($1, $2, 2, $4, -5, 'USD')`, [org, entry, cash, sales]);
      await c.query(`update journal_entry set status = 'pending_approval' where id = $1`, [entry]);
      await c.query('commit');
    } finally { c.release(); }
    await runMigrations(url('accrora_owner', ownerPassword));
    const r = await ownerPool.query(`select contributors, status from journal_entry where id = $1`, [entry]);
    assert.deepEqual(r.rows[0], { contributors: ['u5'], status: 'pending_approval' });
  } finally {
    await ownerPool.end();
    await appPool.end();
    await dropDatabase(admin, name);
    await rm(old, { recursive: true, force: true });
  }
});

test('upgrading from 0007 keeps posted entries and adds bookkeeping with a default fiscal year', async () => {
  const { bootstrapCluster, createDatabase, dropDatabase } = await import('../src/db/bootstrap.ts');
  const { runMigrations } = await import('../src/db/migrate.ts');
  const { default: pg } = await import('pg');
  const { mkdir, writeFile, copyFile, readFile } = await import('node:fs/promises');
  const admin = process.env.DATABASE_ADMIN_URL!;
  const ownerPassword = process.env.ACCRORA_OWNER_PASSWORD!;
  const appPassword = process.env.ACCRORA_APP_PASSWORD!;
  const name = `accrora_test_upgrade_${randomBytes(4).toString('hex')}`;
  const url = (user: string, password: string) => {
    const u = new URL(admin); u.username = user; u.password = password; u.pathname = `/${name}`; return u.toString();
  };
  const rel = `.upgrade-${randomBytes(4).toString('hex')}`;
  const old = join(apiDir, rel);
  await mkdir(join(old, 'meta'), { recursive: true });
  const journal = JSON.parse(await readFile(join(apiDir, 'drizzle/meta/_journal.json'), 'utf8'));
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 7);
  await writeFile(join(old, 'meta/_journal.json'), JSON.stringify(journal));
  for (const e of journal.entries) await copyFile(join(apiDir, 'drizzle', `${e.tag}.sql`), join(old, `${e.tag}.sql`));
  await bootstrapCluster(admin, { ownerPassword, appPassword });
  await createDatabase(admin, name);
  const ownerPool = new pg.Pool({ connectionString: url('accrora_owner', ownerPassword) });
  const appPool = new pg.Pool({ connectionString: url('accrora_app', appPassword) });
  try {
    await runMigrations(url('accrora_owner', ownerPassword), old);
    await ownerPool.query(`insert into auth_user (id, name, email, email_verified) values ('u7', 'U7', 'u7@u.test', true)`);
    const c = await appPool.connect();
    let org = '';
    try {
      await c.query('begin');
      await c.query(`select set_config('app.user_id', 'u7', true)`);
      org = (await c.query(`select app.create_organization('Seven', null, 'USD', 'en', 'UTC') as id`)).rows[0].id;
      await c.query(`select set_config('app.tenant_id', $1, true)`, [org]);
      const a = (code: string, type: string, subtype: string) => c.query(
        `insert into account (tenant_id, code, name, type, subtype) values ($1, $2, $2, $3, $4) returning id`, [org, code, type, subtype]);
      const cash = (await a('1000', 'asset', 'cash_bank')).rows[0].id;
      const sales = (await a('4000', 'income', 'sales')).rows[0].id;
      const e = (await c.query(`insert into journal_entry (tenant_id, entry_date, currency) values ($1, '2026-11-28', 'USD') returning id`, [org])).rows[0].id;
      await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, 1, $3, 700, 'USD'), ($1, $2, 2, $4, -700, 'USD')`, [org, e, cash, sales]);
      await c.query(`update journal_entry set status = 'posted' where id = $1`, [e]);
      await c.query('commit');
    } finally { c.release(); }
    await runMigrations(url('accrora_owner', ownerPassword));
    const s = await ownerPool.query(`select fiscal_year_start_month from ledger_settings where tenant_id = $1`, [org]);
    assert.equal(s.rows[0].fiscal_year_start_month, 1);
    const posted = await ownerPool.query(`select count(*)::int as n from journal_entry where tenant_id = $1 and status = 'posted'`, [org]);
    assert.equal(posted.rows[0].n, 1);
    for (const table of ['contact', 'ledger_document', 'attachment']) {
      const r = await ownerPool.query(`select relrowsecurity from pg_class where relname = $1`, [table]);
      assert.equal(r.rows[0].relrowsecurity, true, table);
    }
  } finally {
    await ownerPool.end();
    await appPool.end();
    await dropDatabase(admin, name);
    await rm(old, { recursive: true, force: true });
  }
});

test('G1 upgrading from 0022 keeps existing organizations, their currency and entries; new columns are null', async () => {
  const { bootstrapCluster, createDatabase, dropDatabase } = await import('../src/db/bootstrap.ts');
  const { runMigrations } = await import('../src/db/migrate.ts');
  const { default: pg } = await import('pg');
  const { mkdir, writeFile, copyFile, readFile } = await import('node:fs/promises');
  const { supportedCurrencies } = await import('@accrora/core');
  const admin = process.env.DATABASE_ADMIN_URL!;
  const ownerPassword = process.env.ACCRORA_OWNER_PASSWORD!;
  const appPassword = process.env.ACCRORA_APP_PASSWORD!;
  const name = `accrora_test_upgrade_${randomBytes(4).toString('hex')}`;
  const url = (user: string, password: string) => {
    const u = new URL(admin); u.username = user; u.password = password; u.pathname = `/${name}`; return u.toString();
  };
  const rel = `.upgrade-${randomBytes(4).toString('hex')}`;
  const old = join(apiDir, rel);
  await mkdir(join(old, 'meta'), { recursive: true });
  const journal = JSON.parse(await readFile(join(apiDir, 'drizzle/meta/_journal.json'), 'utf8'));
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 22);
  await writeFile(join(old, 'meta/_journal.json'), JSON.stringify(journal));
  for (const e of journal.entries) await copyFile(join(apiDir, 'drizzle', `${e.tag}.sql`), join(old, `${e.tag}.sql`));
  await bootstrapCluster(admin, { ownerPassword, appPassword });
  await createDatabase(admin, name);
  const ownerPool = new pg.Pool({ connectionString: url('accrora_owner', ownerPassword) });
  const appPool = new pg.Pool({ connectionString: url('accrora_app', appPassword) });
  const inTenant = async <T>(tenant: string, fn: (c: import('pg').PoolClient) => Promise<T>) => {
    const c = await appPool.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.user_id', 'u22', true), set_config('app.tenant_id', $1, true)`, [tenant]);
      const r = await fn(c);
      await c.query('commit');
      return r;
    } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
  };
  try {
    await runMigrations(url('accrora_owner', ownerPassword), old);
    await ownerPool.query(`insert into auth_user (id, name, email, email_verified) values ('u22', 'U22', 'u22@u.test', true)`);
    // Canlıdaki gibi: biri defterli (TRY, kesinleşmiş kayıt), biri boş (JPY) iki organizasyon.
    const busy = await inTenant('', async (c) => (await c.query(`select app.create_organization('Busy', 'Busy Ltd', 'TRY', 'tr', 'Europe/Istanbul') as id`)).rows[0].id as string);
    const empty = await inTenant('', async (c) => (await c.query(`select app.create_organization('Empty', null, 'JPY', 'en', 'Asia/Tokyo') as id`)).rows[0].id as string);
    await inTenant(busy, async (c) => {
      const a = (code: string, type: string, subtype: string) => c.query(
        `insert into account (tenant_id, code, name, type, subtype) values ($1, $2, $2, $3, $4) returning id`, [busy, code, type, subtype]);
      const cash = (await a('1000', 'asset', 'cash_bank')).rows[0].id;
      const sales = (await a('4000', 'income', 'sales')).rows[0].id;
      const e = (await c.query(`insert into journal_entry (tenant_id, entry_date, currency) values ($1, '2026-11-28', 'TRY') returning id`, [busy])).rows[0].id;
      await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, 1, $3, 150000, 'TRY'), ($1, $2, 2, $4, -150000, 'TRY')`, [busy, e, cash, sales]);
      await c.query(`update journal_entry set status = 'posted' where id = $1`, [e]);
    });

    await runMigrations(url('accrora_owner', ownerPassword));

    const orgs = await ownerPool.query(
      `select id, display_name, legal_name, base_currency, locale, timezone, country, country_pack_id, country_pack_version from organization order by display_name`);
    assert.deepEqual(orgs.rows.map((o) => [o.display_name, o.legal_name, o.base_currency, o.locale, o.timezone, o.country, o.country_pack_id, o.country_pack_version]), [
      ['Busy', 'Busy Ltd', 'TRY', 'tr', 'Europe/Istanbul', null, null, null],
      ['Empty', null, 'JPY', 'en', 'Asia/Tokyo', null, null, null],
    ]);
    const lines = await ownerPool.query(`select amount_minor::text as m from journal_line where tenant_id = $1 order by line_no`, [busy]);
    assert.deepEqual(lines.rows.map((r) => r.m), ['150000', '-150000']);
    const currencies = await ownerPool.query(`select code from currency order by code`);
    assert.deepEqual(currencies.rows.map((r) => r.code), [...supportedCurrencies]);
    // Eski organizasyonlarda ülke ve saat dilimi değişir; defterli olanın para birimi kilitli, boş olanınki değil.
    await inTenant(busy, (c) => c.query(`update organization set country = 'TR', timezone = 'UTC', updated_at = now() where id = $1`, [busy]));
    await assert.rejects(inTenant(busy, (c) => c.query(`update organization set base_currency = 'USD' where id = $1`, [busy])), /base_currency_locked/);
    await inTenant(empty, (c) => c.query(`update organization set base_currency = 'KWD', country = 'KW' where id = $1`, [empty]));
    // Eski beş bağımsız değişkenli kurulum işlevi hâlâ çalışır (eski API sürümü yükseltme sırasında).
    const legacy = await inTenant('', async (c) => (await c.query(`select app.create_organization('Legacy', null, 'USD', 'en', 'UTC') as id`)).rows[0].id as string);
    const row = await ownerPool.query(`select country from organization where id = $1`, [legacy]);
    assert.equal(row.rows[0].country, null);
  } finally {
    await ownerPool.end();
    await appPool.end();
    await dropDatabase(admin, name);
    await rm(old, { recursive: true, force: true });
  }
});
