// Sürümlü SQL migrasyonlarını (apps/api/drizzle) tablo sahibi rolle uygular.
// Kullanım: DATABASE_OWNER_URL=... node src/db/migrate.ts
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

export const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

export async function runMigrations(ownerUrl: string, folder: string = migrationsFolder): Promise<void> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    const who = await client.query<{ owner: boolean }>(
      `select d.datdba = r.oid as owner from pg_database d, pg_roles r
        where d.datname = current_database() and r.rolname = current_user`,
    );
    if (!who.rows[0]?.owner) throw new Error('migrations must run as the database owner role');
    await migrate(drizzle(client), { migrationsFolder: folder });
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) throw new Error('DATABASE_OWNER_URL is required');
  await runMigrations(url);
  console.log('migrations applied');
}
