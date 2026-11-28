// Küme düzeyi kurulum: süper kullanıcıyla çalışır (yalnız kurulumda ve testlerde).
// Rolleri oluşturur/günceller ve veritabanını tablo sahibi role verir. Hiçbir veriyi silmez;
// `dropDatabase` yalnız adı `accrora_test_` ile başlayan geçici test veritabanlarını kabul eder.
import pg from 'pg';

export interface RolePasswords {
  ownerPassword: string;
  appPassword: string;
}

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`invalid identifier: ${name}`);
  return `"${name}"`;
}

async function withAdmin<T>(adminUrl: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function bootstrapCluster(adminUrl: string, passwords: RolePasswords): Promise<void> {
  await withAdmin(adminUrl, async (c) => {
    // Paralel kurulumlarda rol oluşturma yarışını önler.
    await c.query(`select pg_advisory_lock(hashtext('accrora_bootstrap'))`);
    try {
      for (const [role, password] of [
        ['accrora_owner', passwords.ownerPassword],
        ['accrora_app', passwords.appPassword],
      ] as const) {
        const exists = await c.query('select 1 from pg_roles where rolname = $1', [role]);
        const verb = exists.rowCount ? 'alter' : 'create';
        // Parola SQL'e literal olarak gömülür (DDL parametre almaz); escapeLiteral ile kaçışlanır.
        await c.query(
          `${verb} role ${ident(role)} with login nosuperuser nocreatedb nocreaterole noreplication nobypassrls noinherit password ${c.escapeLiteral(password)}`,
        );
      }
      await c.query(`revoke accrora_owner from accrora_app`).catch(() => {});
    } finally {
      await c.query(`select pg_advisory_unlock(hashtext('accrora_bootstrap'))`);
    }
  });
}

export async function createDatabase(adminUrl: string, name: string): Promise<void> {
  await withAdmin(adminUrl, async (c) => {
    const exists = await c.query('select 1 from pg_database where datname = $1', [name]);
    if (!exists.rowCount) {
      await c.query(`create database ${ident(name)} owner accrora_owner template template0 encoding 'UTF8'`);
    }
    await c.query(`revoke all on database ${ident(name)} from public`);
    await c.query(`grant connect on database ${ident(name)} to accrora_app`);
  });
}

export async function dropDatabase(adminUrl: string, name: string): Promise<void> {
  if (!name.startsWith('accrora_test_')) throw new Error(`refusing to drop non-test database: ${name}`);
  await withAdmin(adminUrl, (c) => c.query(`drop database if exists ${ident(name)} with (force)`));
}
