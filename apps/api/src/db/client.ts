import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from './schema.ts';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Bağlantı havuzu. Bağlantı beklemesi sınırlıdır (varsayılan 10 sn): havuz tükenirse istek asılı kalmaz, hata döner
 * (inceleme bulgusu: işlem içinden aynı havuza ikinci istek kilitlenmeye yol açıyordu).
 */
export function createDb(connectionString: string, options: { max?: number; applicationName?: string; connectionTimeoutMillis?: number } = {}): { db: Db; pool: pg.Pool } {
  const pool = new pg.Pool({
    connectionString,
    max: options.max ?? 10,
    application_name: options.applicationName ?? 'accrora-api',
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 10_000,
  });
  return { db: drizzle(pool, { schema }), pool };
}

export interface RequestContext {
  userId: string;
  tenantId?: string;
}

/**
 * Kullanıcı (ve isteğe bağlı kiracı) bağlamında bir işlem açar. RLS politikaları bu
 * değerleri okur; değerler işlem sonunda kendiliğinden sıfırlanır (set_config ..., true).
 */
export async function withContext<T>(db: Db, ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.user_id', ${ctx.userId}, true), set_config('app.tenant_id', ${ctx.tenantId ?? ''}, true)`,
    );
    return fn(tx);
  });
}

/** Bağlamı yalnız bir kiracı için değiştirir (aynı işlem içinde, ör. organizasyon kurulduktan sonra). */
export async function setTenant(tx: Tx, tenantId: string): Promise<void> {
  await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
}
