// Bir ortamın veritabanını hazırlar: roller → veritabanı → migrasyonlar. Hiçbir şey silmez.
// Kullanım (süper kullanıcı bağlantısı yalnız bu tek seferlik konteynerde bulunur):
//   DATABASE_ADMIN_URL=... ACCRORA_OWNER_PASSWORD=... ACCRORA_APP_PASSWORD=... ACCRORA_DB_NAME=accrora_staging \
//   node src/db/setup.ts
import { bootstrapCluster, createDatabase } from './bootstrap.ts';
import { runMigrations } from './migrate.ts';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const adminUrl = required('DATABASE_ADMIN_URL');
const ownerPassword = required('ACCRORA_OWNER_PASSWORD');
const appPassword = required('ACCRORA_APP_PASSWORD');
const name = required('ACCRORA_DB_NAME');
if (!/^accrora_[a-z0-9_]+$/.test(name)) throw new Error(`database name must start with accrora_: ${name}`);

await bootstrapCluster(adminUrl, { ownerPassword, appPassword });
await createDatabase(adminUrl, name);
const owner = new URL(adminUrl);
owner.username = 'accrora_owner';
owner.password = ownerPassword;
owner.pathname = `/${name}`;
await runMigrations(owner.toString());
console.log(`database ${name} ready`);
