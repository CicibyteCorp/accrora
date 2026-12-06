// Test veritabanı: her test dosyası kendi geçici veritabanını kurar, migrasyonları
// tablo sahibi rolle çalıştırır, uygulamaya yalnız RLS'e tabi `accrora_app` rolünü verir.
import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';
import { bootstrapCluster, createDatabase, dropDatabase } from '../../src/db/bootstrap.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { endPool } from '../../src/db/client.ts';

export interface TestDatabase {
  name: string;
  appUrl: string;
  ownerUrl: string;
  /** Uygulama rolüyle bağlı havuz (RLS geçerli). */
  app: pg.Pool;
  /** Tablo sahibiyle bağlı havuz: yalnız test verisi hazırlamak için. */
  owner: pg.Pool;
  close(): Promise<void>;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} tanımlı değil: veritabanı testleri scripts/remote-test.sh ile ~/accrora/secrets/test.env kullanılarak çalışır`);
  }
  return value;
}

function withCredentials(base: string, user: string, password: string, database: string): string {
  const url = new URL(base);
  url.username = user;
  url.password = password;
  url.pathname = `/${database}`;
  return url.toString();
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const adminUrl = required('DATABASE_ADMIN_URL');
  const ownerPassword = required('ACCRORA_OWNER_PASSWORD');
  const appPassword = required('ACCRORA_APP_PASSWORD');
  const name = `accrora_test_${randomBytes(6).toString('hex')}`;

  await bootstrapCluster(adminUrl, { ownerPassword, appPassword });
  await createDatabase(adminUrl, name);

  const ownerUrl = withCredentials(adminUrl, 'accrora_owner', ownerPassword, name);
  const appUrl = withCredentials(adminUrl, 'accrora_app', appPassword, name);
  await runMigrations(ownerUrl);

  const app = new pg.Pool({ connectionString: appUrl, max: 5 });
  const owner = new pg.Pool({ connectionString: ownerUrl, max: 2 });
  return {
    name,
    appUrl,
    ownerUrl,
    app,
    owner,
    async close() {
      // Bağlantılar sunucuda kapanmadan veritabanı düşürülmez (drop ... with (force) yarım kapanmış bağlantıyı sonlandırır).
      await endPool(app);
      await endPool(owner);
      // Yalnız bu dosyanın oluşturduğu geçici test veritabanı kaldırılır.
      await dropDatabase(adminUrl, name);
    },
  };
}

export interface Context {
  userId?: string;
  tenantId?: string;
}

/** Uygulama rolüyle, verilen kullanıcı/kiracı bağlamında bir işlem çalıştırır; sonunda geri alır. */
export async function asApp<T>(pool: pg.Pool, ctx: Context, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true)`,
      [ctx.userId ?? '', ctx.tenantId ?? ''],
    );
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Kimlik tablosuna doğrudan test kullanıcısı ekler (tablo sahibiyle). */
export async function insertUser(db: TestDatabase, email: string, verified = true): Promise<string> {
  const id = randomBytes(12).toString('hex');
  await db.owner.query(
    `insert into auth_user (id, name, email, email_verified) values ($1, $2, $3, $4)`,
    [id, email.split('@')[0], email, verified],
  );
  return id;
}

export async function createOrg(db: TestDatabase, userId: string, displayName: string): Promise<string> {
  return asApp(db.app, { userId }, async (c) => {
    const r = await c.query<{ id: string }>(
      `select app.create_organization($1, null, 'USD', 'en', 'UTC') as id`,
      [displayName],
    );
    return r.rows[0]!.id;
  });
}

/** Davet + kabul yoluyla bir kullanıcıyı verilen rolle kiracıya ekler (sahip rolü için sonra yükseltir). */
export async function addMember(db: TestDatabase, ownerId: string, tenantId: string, userId: string, email: string, role: string) {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  const invited = role === 'owner' ? 'admin' : role;
  await asApp(db.app, { userId: ownerId, tenantId }, (c) => c.query(
    `insert into invitation (tenant_id, email, role, token_hash, invited_by, expires_at)
     values ($1, $2, $3, $4, $5, now() + interval '1 day')`, [tenantId, email, invited, hash, ownerId]));
  await asApp(db.app, { userId }, (c) => c.query('select * from app.accept_invitation($1)', [hash]));
  if (role === 'owner') {
    await asApp(db.app, { userId: ownerId, tenantId }, (c) =>
      c.query(`update membership set role = 'owner' where tenant_id = $1 and user_id = $2`, [tenantId, userId]));
  }
}
