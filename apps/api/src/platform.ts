// Platform yönetim paneli (DECISIONS K110–K112): yalnız okunur organizasyon ve kullanıcı listeleri, sistem sağlığı.
//
// Yönetici listesi YALNIZ sunucu ortam değişkeninden: ACCRORA_PLATFORM_ADMIN_IDS, hesap kimlikleri (auth_user.id; üretimde
// ~/accrora/secrets/platform.env). E-posta hiçbir şeyi yetkilendirmez (K113): listedeki bir adrese henüz hesap
// açılmamışsa saldırgan o adresle önce kayıt olup sahibin doğrulama tıklamasıyla hesabı ele geçirebilirdi.
// Liste boşsa hiçbir platform rotası kaydedilmez: her yol eksik rota gibi 404, web menüsünde bölüm yok.
//
// Erişim koşulu (hepsi): oturumun hesap kimliği listede (tam eşleşme), e-posta doğrulanmış,
// 2FA açık ve **bu oturum ikinci adımı geçmiş** (app.session_second_factor; auth.ts girişte 2FA adımı tamamlanınca
// yazar). Listede olmayan herkes, oturumsuz dahil, eksik rotayla birebir aynı 404'ü alır (401/403 yok; başlıklar da
// aynı: Fastify'ın genel hız sınırı bu rotalarda kapalı, kendi sınırı yalnız listedeki yöneticiye uygulanır). Yalnız
// listedeki ama koşulu eksik yönetici /v1/platform/access'te nedenleri görür; veri rotaları ona da 404.
//
// Veri yalnız dar SECURITY DEFINER fonksiyonlarından (0020): fonksiyon oturumu yeniden denetler ve erişim kaydını
// (app.platform_audit_log) aynı işlemde yazar; kayıtsız veri dönmez. Defter, belge, fatura, ödeme, tutar, ek ve banka
// verisine hiç dokunulmaz.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { fromNodeHeaders } from 'better-auth/node';
import { sql } from 'drizzle-orm';
import { isIP } from 'node:net';
import { z } from 'zod';
import type { Auth } from './auth.ts';
import type { Db } from './db/client.ts';
import { migrationsFolder } from './db/migrate.ts';
import { HttpError, parse, sendError } from './http.ts';
import type { MalwareScanner } from './malware.ts';
import { ipBucketKey } from './client-ip.ts';
import type { RateLimiter } from './rate-limit.ts';

/** Better Auth hesap kimliği biçimi (rastgele, harf/rakam; `-` ve `_` de kabul). E-posta adresi kimlik değildir. */
const ACCOUNT_ID = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * Ortam değişkeni: virgülle ayrılmış hesap kimlikleri; boş veya tanımsız → panel kapalı. Biçimi bozuk giriş (e-posta
 * dahil) sunucuyu durdurur: yanlış yazılmış bir liste sessizce kimseyi veya başkasını yetkilendirmez. İleti değeri
 * yazmaz, yalnız sırasını. Bilinmeyen (hiçbir hesaba ait olmayan) kimlik kimseyi yetkilendirmez.
 */
export function parsePlatformAdminIds(value: string | undefined): string[] {
  if (value === undefined) return [];
  const out: string[] = [];
  const entries = value.split(',').map((s) => s.trim()).filter(Boolean);
  entries.forEach((entry, i) => {
    if (!ACCOUNT_ID.test(entry)) throw new Error(`ACCRORA_PLATFORM_ADMIN_IDS: entry ${i + 1} is not an account id`);
    if (!out.includes(entry)) out.push(entry);
  });
  return out;
}

export interface PlatformLimits {
  /** Listedeki yönetici hesabı başına (dakikada). */
  perAccountPerMinute: number;
  /** Listedeki yöneticinin istemci adresi başına (dakikada; K78 kovası: IPv4 tam, IPv6 /64). */
  perIpPerMinute: number;
}

export const defaultPlatformLimits: Readonly<PlatformLimits> = Object.freeze({ perAccountPerMinute: 120, perIpPerMinute: 240 });

/** "Uygun değil" nedenleri, gösterim sırasıyla. */
export const PLATFORM_REASONS = ['email_not_verified', 'password_required', 'two_factor_disabled', 'session_not_two_factor'] as const;
export type PlatformReason = (typeof PLATFORM_REASONS)[number];

export interface PlatformOptions {
  db: Db;
  auth: Auth;
  /** Hesap kimlikleri. Dizi istek anında okunur (testler hesap açıldıkça ekler); sunucu donmuş dizi verir. */
  adminIds: readonly string[];
  publicWebUrl: string;
  limiter: RateLimiter;
  limits?: Partial<PlatformLimits>;
  scanner: MalwareScanner;
  mailConfigured: boolean;
  /** Yayın etiketi (üretimde imaj etiketi = commit kısa özeti); yoksa null. */
  commit: string | null;
}

interface Identified {
  userId: string;
  sessionId: string;
  reasons: PlatformReason[];
}

const PageQuery = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(25),
}).strict();

/** Veritabanı kapısının reddi (Drizzle sarmalı olsa da). */
function isPlatformForbidden(error: unknown): boolean {
  let current: unknown = error;
  for (let i = 0; i < 4 && current; i++) {
    const e = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (e.code === 'P0001' && e.message === 'platform_forbidden') return true;
    current = e.cause;
  }
  return false;
}

const ROUTE_CONFIG = { config: { rateLimit: false } } as const;
const MINUTE = 60;

async function readJournal(): Promise<{ count: number; latest: string; byWhen: Map<number, string> }> {
  const journal = JSON.parse(await readFile(join(migrationsFolder, 'meta/_journal.json'), 'utf8')) as { entries: { idx: number; when: number; tag: string }[] };
  const byWhen = new Map<number, string>();
  for (const e of journal.entries) byWhen.set(e.when, e.tag);
  const last = journal.entries.at(-1);
  return { count: journal.entries.length, latest: last?.tag ?? '', byWhen };
}

async function apiVersion(): Promise<string> {
  try {
    const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Panelin kapısı: destek kuyruğu (support.ts) da aynı koşulu, aynı 404'ü ve aynı denetim kaydını kullanır (K110). */
export interface PlatformGate {
  /** Tam yetkili değilse yanıtı (404, listedeki yöneticiye aşımda 429) yazar ve null döner. */
  eligible(request: FastifyRequest, reply: FastifyReply): Promise<{ userId: string; sessionId: string } | null>;
  meta(request: FastifyRequest): { ip: string | null; userAgent: string | null };
  /** Veritabanı kapısı (platform_forbidden) reddederse 404 yazar ve null döner. */
  call<T>(reply: FastifyReply, run: () => Promise<T>): Promise<T | null>;
  notFound(reply: FastifyReply): FastifyReply;
  allowedOrigin: string;
  /** Listedeki yönetici hesap kimlikleri (K113). Destek bildirimi gönderim anında bu kimliklerin GÜNCEL adresine gider;
   * yetki hiçbir yerde e-postayla verilmez. */
  adminIds: readonly string[];
}

export async function registerPlatform(app: FastifyInstance, options: PlatformOptions): Promise<PlatformGate | null> {
  // Aynı biçim kuralı doğrudan verilen listeye de uygulanır (bozuksa başlamaz).
  parsePlatformAdminIds(options.adminIds.join(','));
  const adminIds = options.adminIds;
  // Panel kapalı: hiçbir rota yok (eksik rota 404'ü, ek başlık yok).
  if (adminIds.length === 0) return null;
  const isAdmin = (id: string) => ACCOUNT_ID.test(id) && adminIds.includes(id);
  const { db, auth, limiter } = options;
  const limits = { ...defaultPlatformLimits, ...options.limits };
  const allowedOrigin = new URL(options.publicWebUrl).origin;
  const journal = await readJournal();
  const version = await apiVersion();

  const notFound = (reply: FastifyReply) => sendError(reply, 404, 'not_found', 'not found');

  /**
   * İsteği tanır: null → 404 (köken uymuyor, oturum yok, listede değil). Sıra: köken ve Sec-Fetch-Site (K45; kardeş alt
   * alan adı "same-site" reddedilir) → oturum → liste → hız sınırı (yalnız listedekine; aşımda 429) → koşulların hepsi.
   */
  async function identify(request: FastifyRequest): Promise<Identified | 'limited' | null> {
    const origin = request.headers.origin;
    if (origin !== undefined && origin !== allowedOrigin) return null;
    const site = request.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') return null;
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) return null;
    const userId = session.user.id;
    if (!isAdmin(userId)) return null;
    if (!(await limiter.take('platform:account:m', userId, MINUTE, limits.perAccountPerMinute))) return 'limited';
    if (!(await limiter.take('platform:ip:m', ipBucketKey(request.ip), MINUTE, limits.perIpPerMinute))) return 'limited';
    const twoFactorEnabled = (session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled === true;
    const reasons: PlatformReason[] = [];
    if (session.user.emailVerified !== true) reasons.push('email_not_verified');
    if (!twoFactorEnabled) {
      // 2FA'yı açmak parola ister (K91): yalnız Google ile giren hesap önce parola belirlemeli.
      const pw = await db.execute<{ ok: boolean }>(sql`select exists (select 1 from auth_account where user_id = ${userId} and provider_id = 'credential') as ok`);
      if (pw.rows[0]?.ok !== true) reasons.push('password_required');
      reasons.push('two_factor_disabled');
    }
    const proof = await db.execute<{ ok: boolean }>(sql`select app.platform_session_second_factor(${session.session.id}) as ok`);
    if (proof.rows[0]?.ok !== true) reasons.push('session_not_two_factor');
    return { userId, sessionId: session.session.id, reasons };
  }

  /** Veri rotalarının girişi: tam yetkili değilse 404 (listedeki ama uygun olmayan yönetici dahil). */
  async function eligible(request: FastifyRequest, reply: FastifyReply): Promise<Identified | null> {
    const who = await identify(request);
    if (who === 'limited') {
      sendError(reply, 429, 'rate_limited', 'too many requests');
      return null;
    }
    if (!who || who.reasons.length) {
      notFound(reply);
      return null;
    }
    return who;
  }

  const meta = (request: FastifyRequest) => ({
    ip: isIP(request.ip) ? request.ip : null,
    userAgent: (request.headers['user-agent'] ?? '').slice(0, 500) || null,
  });

  /** Veritabanı kapısı (oturum ikinci kez denetlenir) reddederse de 404; başka hata olduğu gibi. */
  async function call<T>(reply: FastifyReply, run: () => Promise<T>): Promise<T | null> {
    try {
      return await run();
    } catch (error) {
      if (isPlatformForbidden(error)) {
        notFound(reply);
        return null;
      }
      throw error;
    }
  }

  app.get('/v1/platform/access', ROUTE_CONFIG, async (request, reply) => {
    const who = await identify(request);
    if (who === 'limited') return sendError(reply, 429, 'rate_limited', 'too many requests');
    if (!who) return notFound(reply);
    return { eligible: who.reasons.length === 0, reasons: who.reasons };
  });

  app.get('/v1/platform/organizations', ROUTE_CONFIG, async (request, reply) => {
    const who = await eligible(request, reply);
    if (!who) return reply;
    const q = parse(PageQuery, request.query);
    const m = meta(request);
    const r = await call(reply, () => db.execute<{ r: { total: number; items: { id: string; name: string; created_at: string; member_count: number; status: string }[] } }>(
      sql`select app.platform_organizations(${who.sessionId}, ${m.ip}::inet, ${m.userAgent}, ${q.q || null}, ${q.pageSize}, ${(q.page - 1) * q.pageSize}) as r`));
    if (!r) return reply;
    const out = r.rows[0]!.r;
    return {
      total: Number(out.total), page: q.page, pageSize: q.pageSize,
      items: out.items.map((o) => ({ id: o.id, name: o.name, createdAt: new Date(o.created_at).toISOString(), memberCount: Number(o.member_count), status: o.status })),
    };
  });

  app.get('/v1/platform/users', ROUTE_CONFIG, async (request, reply) => {
    const who = await eligible(request, reply);
    if (!who) return reply;
    const q = parse(PageQuery, request.query);
    const m = meta(request);
    const r = await call(reply, () => db.execute<{ r: { total: number; items: { id: string; name: string; email: string; email_verified: boolean; two_factor_enabled: boolean; has_password: boolean; has_google: boolean; created_at: string }[] } }>(
      sql`select app.platform_users(${who.sessionId}, ${m.ip}::inet, ${m.userAgent}, ${q.q || null}, ${q.pageSize}, ${(q.page - 1) * q.pageSize}) as r`));
    if (!r) return reply;
    const out = r.rows[0]!.r;
    return {
      total: Number(out.total), page: q.page, pageSize: q.pageSize,
      items: out.items.map((u) => ({
        id: u.id, name: u.name, email: u.email, emailVerified: u.email_verified === true, twoFactorEnabled: u.two_factor_enabled === true,
        signInMethods: [...(u.has_password ? ['password'] : []), ...(u.has_google ? ['google'] : [])],
        createdAt: new Date(u.created_at).toISOString(),
      })),
    };
  });

  app.get('/v1/platform/health', ROUTE_CONFIG, async (request, reply) => {
    const who = await eligible(request, reply);
    if (!who) return reply;
    if (request.query && Object.keys(request.query as object).length) throw new HttpError(400, 'invalid_request', 'no query parameters');
    const m = meta(request);
    const r = await call(reply, () => db.execute<{ r: { migrations_applied: number; latest_migration_at: number | null } }>(
      sql`select app.platform_health(${who.sessionId}, ${m.ip}::inet, ${m.userAgent}) as r`));
    if (!r) return reply;
    const h = r.rows[0]!.r;
    const applied = Number(h.migrations_applied);
    const latest = h.latest_migration_at === null ? null : journal.byWhen.get(Number(h.latest_migration_at)) ?? null;
    // ClamAV: gerçek PING (yalnız clamd'li kurulumda); başka tarayıcıda "yapılandırılmamış".
    const clamav = options.scanner.ping ? ((await options.scanner.ping()) ? 'ok' : 'unreachable') : 'not_configured';
    return {
      api: 'ok',
      // Bu yanıt veritabanındaki fonksiyondan geldiği için veritabanına ulaşıldı.
      database: 'ok',
      migrations: { applied, expected: journal.count, latest, upToDate: applied === journal.count && latest === journal.latest },
      clamav,
      mail: { configured: options.mailConfigured },
      release: { version, commit: options.commit },
    };
  });

  return { eligible, meta, call, notFound, allowedOrigin, adminIds };
}
