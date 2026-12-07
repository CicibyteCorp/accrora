// Muhasebeci / mali müşavir rehberi (DECISIONS K158–K161, migrasyon 0029).
//
// Herkese açık liste (GET /v1/directory, oturumsuz): yalnız yayınlanmış profiller (RLS: published veya sahibi), süzgeçler
// tür, ülke, şehir (büyük/küçük harf duyarsız tam eşleşme), dil; sayfa başına 50. Hesap kimliği hiç dönmez; her girişte
// `verified: false` ("Bilgiler doğrulanmamıştır"). Ücret, fiyat, komisyon alanı yok.
// Sahibi (/v1/directory/me*, oturum + K45 köken): profili kaydet (yayın durumunu değiştirmez), yayınla, yayından kaldır.
// Silme (K168): sahip kendi profilini siler; yayından kaldırma veriyi tutar ve profili hemen gizler. Kilit kullanıcıya bağlıdır (K169).
import type { FastifyInstance } from 'fastify';
import { sql, type SQL } from 'drizzle-orm';
import { DirectoryQuery, SaveDirectoryProfileBody } from '@accrora/api-client/contract';
import { withContext, type Db } from './db/client.ts';
import { HttpError, parse } from './http.ts';
import type { RateLimiter } from './rate-limit.ts';
import { user } from './routes/v1.ts';

export interface DirectoryLimits {
  /** Herkese açık liste: istemci adresi başına (K78 kovası). */
  listPerIpHour: number;
  listPerIpDay: number;
  /** Profil kaydetme, yayınlama, yayından kaldırma: kullanıcı başına. */
  writesPerUserHour: number;
}

export const defaultDirectoryLimits: Readonly<DirectoryLimits> = Object.freeze({
  listPerIpHour: 300,
  listPerIpDay: 3000,
  writesPerUserHour: 30,
});

const PAGE_SIZE = 50;
const HOUR = 3600;

type Row = {
  id: string; kind: 'accountant' | 'advisor'; display_name: string; country: string; city: string; languages: string[];
  title: string | null; contact_email: string | null; contact_phone: string | null; website: string | null;
  published: boolean; published_at: Date | string | null; locked: boolean;
};

// Kilit (K164–K166): sahibe yalnız kilitli olup olmadığı döner; gerekçe ve kilitleyen yönetici dönmez (K166).
// Kilit kullanıcıya bağlı ayrı kayıtta (K169, 0031): profil silinse de kalır. RLS sahibine yalnız kendi kaydını gösterir.
const LOCKED = (userId: SQL | string) => sql`exists (select 1 from app.directory_lock l where l.user_id = ${userId} and l.unlocked_at is null)`;
const COLUMNS = sql`id, kind, display_name, country, city, languages, title, contact_email, contact_phone, website, published, published_at,
  ${LOCKED(sql`directory_profile.user_id`)} as locked`;

function entry(r: Row) {
  return {
    id: r.id, kind: r.kind, displayName: r.display_name, country: r.country, city: r.city, languages: r.languages,
    title: r.title, email: r.contact_email, phone: r.contact_phone, website: r.website, verified: false as const,
  };
}

function mine(r: Row) {
  const { verified: _v, ...rest } = entry(r);
  return { ...rest, published: r.published, publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null, locked: r.locked === true };
}

export function registerDirectory(app: FastifyInstance, options: { db: Db; limiter: RateLimiter; limits?: Partial<DirectoryLimits> }): void {
  const { db, limiter } = options;
  const limits = { ...defaultDirectoryLimits, ...options.limits };

  async function writeLimit(userId: string) {
    if (!await limiter.take('directory-write:user:h', userId, HOUR, limits.writesPerUserHour)) {
      throw new HttpError(429, 'rate_limited', 'too many requests');
    }
  }

  app.get('/v1/directory', async (request, reply) => {
    const q = parse(DirectoryQuery, request.query ?? {});
    if (!await limiter.takeIp('directory-list', request.ip, limits.listPerIpHour, limits.listPerIpDay)) {
      throw new HttpError(429, 'rate_limited', 'too many requests');
    }
    const page = q.page ?? 1;
    const where = [sql`published`];
    if (q.kind) where.push(sql`kind = ${q.kind}`);
    if (q.country) where.push(sql`country = ${q.country}`);
    if (q.city) where.push(sql`lower(city) = lower(${q.city})`);
    if (q.language) where.push(sql`${q.language} = any(languages)`);
    // Oturumsuz bağlam (app.user_id boş): RLS yalnız yayınlanmış satırları gösterir.
    const rows = await withContext(db, { userId: '' }, (tx) => tx.execute<Row>(sql`
      select ${COLUMNS} from app.directory_profile where ${sql.join(where, sql` and `)}
       order by country, lower(city), lower(display_name), id
       limit ${PAGE_SIZE + 1} offset ${(page - 1) * PAGE_SIZE}`));
    reply.header('cache-control', 'no-store');
    return { items: rows.rows.slice(0, PAGE_SIZE).map(entry), page, hasMore: rows.rows.length > PAGE_SIZE };
  });

  app.get('/v1/directory/me', async (request) => {
    const me = user(request);
    const rows = await withContext(db, { userId: me.id }, (tx) => tx.execute<Row>(sql`
      select ${COLUMNS} from app.directory_profile where user_id = ${me.id}`));
    // Profil silinmiş olsa da kilit sahibine gösterilir (K169); gerekçe gösterilmez (K166).
    const lock = await withContext(db, { userId: me.id }, (tx) => tx.execute<{ locked: boolean }>(sql`select ${LOCKED(me.id)} as locked`));
    return { profile: rows.rows[0] ? mine(rows.rows[0]) : null, locked: lock.rows[0]?.locked === true };
  });

  app.put('/v1/directory/me', async (request) => {
    const me = user(request);
    const b = parse(SaveDirectoryProfileBody, request.body);
    await writeLimit(me.id);
    const rows = await withContext(db, { userId: me.id }, (tx) => tx.execute<Row>(sql`
      insert into app.directory_profile (user_id, kind, display_name, country, city, languages, title, contact_email, contact_phone, website)
      values (${me.id}, ${b.kind}, ${b.displayName}, ${b.country}, ${b.city}, ${`{${[...new Set(b.languages)].join(',')}}`}::text[],
              ${b.title ?? null}, ${b.email ?? null}, ${b.phone ?? null}, ${b.website ?? null})
      on conflict (user_id) do update set kind = excluded.kind, display_name = excluded.display_name, country = excluded.country,
        city = excluded.city, languages = excluded.languages, title = excluded.title, contact_email = excluded.contact_email,
        contact_phone = excluded.contact_phone, website = excluded.website, updated_at = clock_timestamp()
      returning ${COLUMNS}`));
    return mine(rows.rows[0]!);
  });

  // Sahibin kendi profilini silmesi (K168): yalnız kendi satırı (RLS DELETE politikası da aynı). Kilit kaydı ve içeriksiz
  // denetim kaydı (app.directory_audit_log, tetikleyici) kalır.
  app.delete('/v1/directory/me', async (request) => {
    const me = user(request);
    await writeLimit(me.id);
    const rows = await withContext(db, { userId: me.id }, (tx) => tx.execute<{ id: string }>(sql`
      delete from app.directory_profile where user_id = ${me.id} returning id`));
    if (!rows.rows[0]) throw new HttpError(409, 'directory_profile_missing', 'no profile');
    return { ok: true as const };
  });

  for (const [path, published] of [['publish', true], ['unpublish', false]] as const) {
    app.post(`/v1/directory/me/${path}`, async (request) => {
      const me = user(request);
      await writeLimit(me.id);
      // Destek ekibinin kilidi (K165): yayın 409 ile reddedilir; veritabanı CHECK'i (0030) aynı kuralı ayrıca uygular.
      if (published) {
        const cur = await withContext(db, { userId: me.id }, (tx) => tx.execute<{ locked: boolean }>(sql`select ${LOCKED(me.id)} as locked`));
        if (cur.rows[0]?.locked) throw new HttpError(409, 'directory_profile_locked', 'locked by support');
      }
      const rows = await withContext(db, { userId: me.id }, (tx) => tx.execute<Row>(sql`
        update app.directory_profile
           set published = ${published}, published_at = ${published ? sql`clock_timestamp()` : sql`published_at`}, updated_at = clock_timestamp()
         where user_id = ${me.id}
        returning ${COLUMNS}`));
      if (!rows.rows[0]) throw new HttpError(409, 'directory_profile_missing', 'save a profile first');
      return mine(rows.rows[0]);
    });
  }
}
