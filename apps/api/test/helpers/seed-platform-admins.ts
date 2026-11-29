// Uçtan uca test: platform yöneticisi olacak iki hesabı sabit kimlikle önceden açar (K113: yöneticiler hesap
// kimliğiyle tanımlanır; API kimlikleri başlarken okur). Yalnız scripts/e2e/run.sh içinden, geçici test veritabanında.
// Parola Better Auth'un kendi özetleme işleviyle; adresler yalnız example.test. 2FA kapalı başlar (test açar).
import pg from 'pg';
import { hashPassword } from 'better-auth/crypto';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const password = 'platform admin password 2026';
const accounts = [
  ['E2ePlatformAdminDesktop000000001', 'padmin-desktop@example.test'],
  ['E2ePlatformAdminMobile0000000002', 'padmin-mobile@example.test'],
  // Destek kuyruğu (support.spec.ts): ayrı hesaplar, platform paneli testinin 2FA durumuna dokunmaz.
  ['E2eSupportAdminDesktop0000000003', 'sadmin-desktop@example.test'],
  ['E2eSupportAdminMobile00000000004', 'sadmin-mobile@example.test'],
] as const;
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  for (const [id, email] of accounts) {
    await client.query(`insert into auth_user (id, name, email, email_verified) values ($1, 'Platform Admin', $2, true)`, [id, email]);
    await client.query(`insert into auth_account (id, account_id, provider_id, user_id, password) values ($1, $2, 'credential', $2, $3)`,
      [`${id}-acc`, id, await hashPassword(password)]);
  }
} finally {
  await client.end();
}
console.log(`seeded ${accounts.length} platform admin accounts`);
