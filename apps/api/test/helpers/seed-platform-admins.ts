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
  // Rehber denetimi (directory-moderation.spec.ts, K164): ayrı yönetici hesapları.
  ['E2eDirectoryAdminDesktop00000007', 'dadmin-desktop@example.test'],
  ['E2eDirectoryAdminMobile000000008', 'dadmin-mobile@example.test'],
] as const;
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  for (const [id, email] of accounts) {
    await client.query(`insert into auth_user (id, name, email, email_verified) values ($1, 'Platform Admin', $2, true)`, [id, email]);
    await client.query(`insert into auth_account (id, account_id, provider_id, user_id, password) values ($1, $2, 'credential', $2, $3)`,
      [`${id}-acc`, id, await hashPassword(password)]);
  }
  // G2 (accountants.spec.ts, K156): muhasebeci türünde, yönetici OLMAYAN iki hesap. Önceden açılır ki uçtan uca koşu
  // genel saatlik e-posta sınırına (60) bir doğrulama e-postası daha eklemesin; kayıt formunun tür seçimi ayrı testte.
  for (const [id, email] of [['E2eG2AccountantDesktop0000000005', 'g2-desktop@example.test'], ['E2eG2AccountantMobile00000000006', 'g2-mobile@example.test'],
    // Rehber denetimi: kilitlenecek profilin sahibi (yönetici değil).
    ['E2eDirectoryOwnerDesktop00000009', 'downer-desktop@example.test'], ['E2eDirectoryOwnerMobile000000010', 'downer-mobile@example.test']]) {
    await client.query(`insert into auth_user (id, name, email, email_verified, account_type) values ($1, 'Ayşe Defter', $2, true, 'accountant')`, [id, email]);
    await client.query(`insert into auth_account (id, account_id, provider_id, user_id, password) values ($1, $2, 'credential', $2, $3)`,
      [`${id}-acc`, id, await hashPassword('accountants spec password 2026')]);
  }
  // Sahiplik devri (ownership-transfer.spec.ts, K171): proje × dil başına sahip + üye, yönetici değil. Aynı nedenle
  // önceden açılır: sekiz kayıt daha genel doğrulama havuzunu (60/sa) aşıp sonraki testlerin e-postasını durduruyordu.
  for (const project of ['desktop', 'mobile']) {
    for (const locale of ['tr', 'en']) {
      for (const who of ['owner', 'member']) {
        const id = `E2eOwnership${who === 'owner' ? 'Owner' : 'Membr'}${project === 'desktop' ? 'Dsk' : 'Mob'}${locale.toUpperCase()}0000000`;
        await client.query(`insert into auth_user (id, name, email, email_verified) values ($1, $2, $3, true)`,
          [id, who === 'owner' ? 'Ayşe Owner' : 'Mehmet Member', `own-${who}-${project}-${locale}@example.test`]);
        await client.query(`insert into auth_account (id, account_id, provider_id, user_id, password) values ($1, $2, 'credential', $2, $3)`,
          [`${id}-acc`, id, await hashPassword('ownership transfer password 2026')]);
      }
    }
  }
} finally {
  await client.end();
}
console.log(`seeded ${accounts.length} platform admin accounts and 4 G2 accountant accounts and 8 ownership accounts`);
