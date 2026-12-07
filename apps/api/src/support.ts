// Destek ve geri bildirim (DECISIONS K116–K120).
//
// Kullanıcı (/v1/support/*, oturum zorunlu): talep aç (tür, başlık, açıklama; isteğe bağlı kural referansı ve
// organizasyon), kendi taleplerini listele/oku, yanıt yaz, okundu işaretle, ek yükle/indir, okunmamış sayısı. Veri
// yalnız 0021'deki SECURITY DEFINER fonksiyonlarından; fonksiyonlar oturumdaki kullanıcıyı kendileri denetler,
// başkasının talebi "support_not_found" → 404. İç notlar kullanıcı fonksiyonlarından hiç dönmez.
//
// Otomatik bağlam yalnız: sayfa yolu (istemciden, sıkı desen), uygulama sürümü (sunucudan), dil, tarayıcı adı
// (istek başlığından). Defter verisi, tutar ve belge içeriği hiçbir zaman eklenmez; istek şeması sıkıdır (bilinmeyen
// alan 400) ve veritabanı CHECK'i bağlamın anahtarlarını sınırlar.
//
// Destek ekibi (/v1/platform/support*): platform panelinin kapısı (K110, K113: kimlik listesi + doğrulanmış e-posta + 2FA'lı oturum,
// başkasına eksik rotayla aynı 404); her erişim veritabanı fonksiyonunun içinde platform denetim kaydına yazılır.
// Yazma rotalarında kapı gövde okunmadan (onRequest) çalışır; Origin zorunludur.
//
// E-posta (K118): yalnız bağlantı. Kullanıcıya açık destek yanıtı ve durum değişikliğinde; yöneticilere yeni talep ve
// kullanıcı yanıtında: alıcılar ACCRORA_PLATFORM_ADMIN_IDS hesap kimliklerinin gönderim anındaki GÜNCEL, doğrulanmış
// adresleri (auth_user, K113); bilinmeyen kimliğe ve boş listede hiç gitmez. Yetki hiçbir yerde e-postayla verilmez. "support" türü kendi alıcı kovası ve havuzuyla (K50).
import { readFile } from 'node:fs/promises';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { fromNodeHeaders } from 'better-auth/node';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { negotiateLocale, type Locale } from '@accrora/i18n';
import {
  isSupportContextPath, isSupportRef, SUPPORT_STATUSES, SUPPORT_TRANSITIONS, SUPPORT_TYPES,
} from '@accrora/core';
import type { Auth } from './auth.ts';
import { withContext, type Db } from './db/client.ts';
import { contentDisposition, detectFileType, MAX_ATTACHMENT_BYTES, safeDisplayName } from './files.ts';
import { HttpError, notFound, parse } from './http.ts';
import { supportAdminMail, supportMail } from './mail-content.ts';
import type { MailService } from './mail-service.ts';
import type { MalwareScanner } from './malware.ts';
import type { PlatformGate } from './platform.ts';
import type { RateLimiter } from './rate-limit.ts';
import { scanUpload } from './routes/uploads.ts';
import { sha256, type AttachmentStore, type QuarantineStore } from './storage.ts';

export { SUPPORT_TRANSITIONS, SUPPORT_STATUSES, SUPPORT_TYPES };

export interface SupportLimits {
  /** Talep açma: kullanıcı başına ve istemci adresi başına (K78 kovası: IPv4 tam, IPv6 /64). */
  ticketsPerUserHour: number;
  ticketsPerUserDay: number;
  ticketsPerIpHour: number;
  ticketsPerIpDay: number;
  /** Yanıt ve ek yükleme: kullanıcı ve istemci adresi başına. */
  repliesPerUserHour: number;
  repliesPerUserDay: number;
  repliesPerIpHour: number;
  repliesPerIpDay: number;
  /** Talep başına ek sayısı ve toplam boyut (veritabanı en çok 10 dosya / 25 MiB'a izin verir; burada yalnız daraltılır). */
  attachmentsPerTicket: number;
  attachmentBytesPerTicket: number;
}

export const defaultSupportLimits: Readonly<SupportLimits> = Object.freeze({
  ticketsPerUserHour: 10,
  ticketsPerUserDay: 30,
  ticketsPerIpHour: 20,
  ticketsPerIpDay: 60,
  repliesPerUserHour: 60,
  repliesPerUserDay: 300,
  repliesPerIpHour: 120,
  repliesPerIpDay: 600,
  attachmentsPerTicket: 10,
  attachmentBytesPerTicket: 25 * 1024 * 1024,
});

const HOUR = 3600;
const DAY = 86400;
const uuid = z.uuid();
/** Başlıkta hiç, açıklamada satır sonu ve sekme dışında denetim karakteri yok (NUL dahil). */
const TITLE_UNSAFE = /[\u0000-\u001f\u007f-\u009f]/;
const BODY_UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const title = z.string().trim().min(1).max(200).refine((v) => !TITLE_UNSAFE.test(v), 'control characters are not allowed');
const body = z.string().trim().min(1).max(10_000).refine((v) => !BODY_UNSAFE.test(v), 'control characters are not allowed');

const CreateTicketBody = z.object({
  type: z.enum(SUPPORT_TYPES),
  title,
  description: body,
  path: z.string().refine(isSupportContextPath, 'invalid path').optional(),
  locale: z.enum(['tr', 'en']).optional(),
  organizationId: z.uuid().optional(),
  ref: z.string().refine(isSupportRef, 'invalid reference').optional(),
}).strict().refine((b) => b.ref === undefined || b.type === 'correction', { message: 'a rule reference needs type correction', path: ['ref'] });

const ReplyBody = z.object({ body }).strict();
const AdminReplyBody = z.object({ body, internal: z.boolean(), status: z.enum(SUPPORT_STATUSES).optional() }).strict();
const AdminStatusBody = z.object({ status: z.enum(SUPPORT_STATUSES) }).strict();
const QueueQuery = z.object({
  type: z.enum(SUPPORT_TYPES).optional(),
  status: z.enum(SUPPORT_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(25),
}).strict();

export interface SupportOptions {
  db: Db;
  auth: Auth;
  mail: MailService;
  limiter: RateLimiter;
  publicWebUrl: string;
  store: AttachmentStore;
  quarantine: QuarantineStore;
  scanner: MalwareScanner;
  /** Yayın etiketi (imaj etiketi); uygulama sürümüne eklenir. */
  release: string | null;
  limits?: Partial<SupportLimits>;
}

type Json = Record<string, unknown>;

const iso = (v: unknown) => new Date(String(v)).toISOString();

function summary(r: Json) {
  return {
    id: String(r.id), number: Number(r.number), type: String(r.type), title: String(r.title), status: String(r.status),
    ref: (r.ref as string | null) ?? null, organizationId: (r.organization_id as string | null) ?? null,
    createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), unread: r.unread === true,
  };
}

const attachmentView = (a: Json) => ({ id: String(a.id), name: String(a.name), contentType: String(a.content_type), size: Number(a.size), createdAt: iso(a.created_at) });

async function apiVersion(): Promise<string> {
  try {
    const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** Uygulama sürümü bağlamı: paket sürümü + yayın etiketi; yalnız güvenli karakterler, en çok 64. */
export function appVersionOf(version: string, release: string | null): string {
  const raw = release ? `${version}+${release}` : version;
  return raw.replace(/[^0-9A-Za-z.+_-]/g, '-').slice(0, 64) || '0.0.0';
}

function userAgentOf(request: FastifyRequest): string | undefined {
  const ua = String(request.headers['user-agent'] ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, 500);
  return ua || undefined;
}

function ticketParam(request: FastifyRequest, name = 'ticketId'): string {
  const id = (request.params as Record<string, string | undefined>)[name];
  if (!uuid.safeParse(id).success) throw notFound();
  return id!;
}

function sendFile(reply: FastifyReply, file: { name: string; contentType: string }, data: Buffer) {
  return reply
    .header('content-type', file.contentType)
    .header('content-disposition', contentDisposition(file.name))
    .header('x-content-type-options', 'nosniff')
    .header('content-security-policy', "default-src 'none'; sandbox")
    .header('cache-control', 'private, no-store')
    .header('cross-origin-resource-policy', 'same-origin')
    .send(data);
}

export async function registerSupport(app: FastifyInstance, options: SupportOptions, gate: PlatformGate | null): Promise<void> {
  const { db, auth, mail, limiter, store, quarantine } = options;
  const limits = { ...defaultSupportLimits, ...options.limits };
  const publicWebUrl = options.publicWebUrl.replace(/\/+$/, '');
  const appVersion = appVersionOf(await apiVersion(), options.release);
  // Bildirim alacak yöneticiler: hesap kimlikleri (K113); liste boşsa panel ve kapı yok, yöneticiye e-posta gitmez.
  const adminIds: readonly string[] = gate?.adminIds ?? [];

  const me = (request: FastifyRequest) => {
    if (!request.accroraUser) throw new HttpError(401, 'unauthenticated', 'sign in required');
    return request.accroraUser;
  };
  const asUser = <T>(request: FastifyRequest, fn: (exec: (q: SQL) => Promise<Json>) => Promise<T>) =>
    withContext(db, { userId: me(request).id }, async (tx) => fn(async (q) => {
      const r = await tx.execute<{ r: Json }>(q);
      return r.rows[0]!.r;
    }));

  // Adres gönderim anında kimlikten çözülür (adres değiştiyse yenisine); bilinmeyen kimlik satır döndürmez, hiç gitmez.
  const notifyAdmins = async (ticketId: string) => {
    if (adminIds.length === 0) return;
    try {
      const r = await db.execute<{ email: string }>(sql`select email from auth_user
        where id in (${sql.join(adminIds.map((id) => sql`${id}`), sql`, `)}) and email_verified = true`);
      for (const { email } of r.rows) {
        mail.enqueue('support', supportAdminMail('tr', { to: email, url: `${publicWebUrl}/tr/platform/support/${ticketId}` }));
      }
    } catch (err) {
      app.log.error({ err }, 'support admin notification lookup failed');
    }
  };
  const notifyUser = (ticketId: string, to: unknown, locale: unknown) => {
    if (typeof to !== 'string' || !to) return;
    const l: Locale = locale === 'tr' ? 'tr' : 'en';
    mail.enqueue('support', supportMail(l, { to, url: `${publicWebUrl}/${l}/support/${ticketId}` }));
  };

  async function limitedReply(request: FastifyRequest): Promise<void> {
    const ok = await limiter.takeIp('support-reply', request.ip, limits.repliesPerIpHour, limits.repliesPerIpDay)
      && await limiter.take('support-reply:user:h', me(request).id, HOUR, limits.repliesPerUserHour)
      && await limiter.take('support-reply:user:d', me(request).id, DAY, limits.repliesPerUserDay);
    if (!ok) throw new HttpError(429, 'rate_limited', 'too many requests');
  }

  // ---------------------------------------------------------------- kullanıcı
  app.post('/v1/support/tickets', async (request, reply) => {
    const user = me(request);
    const b = parse(CreateTicketBody, request.body);
    // Önce adres kovası (aşılırsa kullanıcının kotası tüketilmez), sonra kullanıcı.
    const ok = await limiter.takeIp('support-ticket', request.ip, limits.ticketsPerIpHour, limits.ticketsPerIpDay)
      && await limiter.take('support-ticket:user:h', user.id, HOUR, limits.ticketsPerUserHour)
      && await limiter.take('support-ticket:user:d', user.id, DAY, limits.ticketsPerUserDay);
    if (!ok) throw new HttpError(429, 'rate_limited', 'too many requests');
    const ua = userAgentOf(request);
    const context = {
      ...(b.path ? { path: b.path } : {}),
      locale: b.locale ?? negotiateLocale(request.headers['accept-language']),
      appVersion,
      ...(ua ? { userAgent: ua } : {}),
    };
    const r = await asUser(request, (q) => q(sql`select app.support_create_ticket(${b.type}, ${b.title}, ${b.description},
      ${b.organizationId ?? null}::uuid, ${b.ref ?? null}, ${JSON.stringify(context)}::jsonb) as r`));
    const created = summary(r);
    await notifyAdmins(created.id);
    return reply.status(201).send(created);
  });

  app.get('/v1/support/tickets', async (request) => {
    const r = await withContext(db, { userId: me(request).id }, (tx) => tx.execute<{ r: Json[] }>(sql`select app.support_list_tickets() as r`));
    return { items: r.rows[0]!.r.map(summary) };
  });

  app.get('/v1/support/unread', async (request) => {
    const r = await withContext(db, { userId: me(request).id }, (tx) => tx.execute<{ n: number }>(sql`select app.support_unread_count() as n`));
    return { count: Number(r.rows[0]!.n) };
  });

  app.get('/v1/support/tickets/:ticketId', async (request) => {
    const id = ticketParam(request);
    const r = await asUser(request, (q) => q(sql`select app.support_get_ticket(${id}::uuid) as r`));
    const ctx = (r.context ?? {}) as Json;
    return {
      ...summary(r),
      context: Object.fromEntries(['path', 'locale', 'appVersion', 'userAgent'].filter((k) => typeof ctx[k] === 'string').map((k) => [k, ctx[k]])),
      messages: (r.messages as Json[]).map((m) => ({ id: String(m.id), author: m.author === 'support' ? 'support' : 'user', body: String(m.body), createdAt: iso(m.created_at) })),
      attachments: (r.attachments as Json[]).map(attachmentView),
      events: (r.events as Json[]).map((e) => ({ from: String(e.from), to: String(e.to), by: e.by === 'support' ? 'support' : 'user', createdAt: iso(e.created_at) })),
    };
  });

  app.post('/v1/support/tickets/:ticketId/messages', async (request, reply) => {
    const id = ticketParam(request);
    const b = parse(ReplyBody, request.body);
    await limitedReply(request);
    const r = await asUser(request, (q) => q(sql`select app.support_reply(${id}::uuid, ${b.body}) as r`));
    await notifyAdmins(id);
    return reply.status(201).send({ id: String(r.id), status: String(r.status) });
  });

  app.post('/v1/support/tickets/:ticketId/read', async (request) => {
    const id = ticketParam(request);
    await withContext(db, { userId: me(request).id }, (tx) => tx.execute(sql`select app.support_mark_read(${id}::uuid)`));
    return { ok: true as const };
  });

  // Ek yükleme: oturum, içerik türü ve talep (sahibi, kapalı değil) gövde okunmadan önce (K48 düzeni).
  const beforeBody = async (request: FastifyRequest) => {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) throw new HttpError(401, 'unauthenticated', 'sign in required');
    const type = String(request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'application/octet-stream') throw new HttpError(415, 'unsupported_media_type', 'send the file as application/octet-stream');
    const id = ticketParam(request);
    await withContext(db, { userId: session.user.id }, (tx) => tx.execute(sql`select app.support_upload_check(${id}::uuid)`));
  };

  app.post('/v1/support/tickets/:ticketId/attachments', { onRequest: beforeBody }, async (request, reply) => {
    const user = me(request);
    const id = ticketParam(request);
    await limitedReply(request);
    // Depoya yazmadan önce zararlı yazılım taraması (K74): ortak yol.
    await scanUpload(request, options.scanner, async (data, signature) => {
      const { key, sha256: digest } = await quarantine.put(id, data);
      await withContext(db, { userId: user.id }, (tx) => tx.execute(sql`select app.support_record_quarantine(${id}::uuid, ${digest}, ${data.length}, ${signature}, ${key})`));
    }, 'support');
    const data = request.body;
    if (!Buffer.isBuffer(data)) throw new HttpError(415, 'unsupported_file_type', 'send the file as application/octet-stream');
    if (data.length === 0) throw new HttpError(400, 'empty_file', 'the file is empty');
    if (data.length > MAX_ATTACHMENT_BYTES) throw new HttpError(413, 'file_too_large', 'the file is too large');
    const type = detectFileType(data);
    if (!type) throw new HttpError(415, 'unsupported_file_type', 'only PDF, PNG, JPEG and WebP files are accepted');
    let raw = '';
    try {
      raw = decodeURIComponent(String(request.headers['x-file-name'] ?? ''));
    } catch {
      raw = '';
    }
    const name = safeDisplayName(raw, type).replace(/^receipt\./, 'file.');
    const { key, sha256: digest } = await store.put(id, data);
    try {
      const r = await asUser(request, (q) => q(sql`select app.support_add_attachment(${id}::uuid, ${key}, ${name}, ${type}, ${data.length}, ${digest},
        ${limits.attachmentsPerTicket}, ${limits.attachmentBytesPerTicket}) as r`));
      return reply.status(201).send(attachmentView(r));
    } catch (error) {
      // Kaydedilemeyen dosya bu istekte yazıldı; yetim kalmasın.
      await store.discard(key);
      throw error;
    }
  });

  async function serveAttachment(reply: FastifyReply, file: Json) {
    let data: Buffer;
    try {
      data = await store.get(String(file.storage_key));
    } catch {
      throw new HttpError(409, 'attachment_integrity', 'the stored file is missing');
    }
    if (sha256(data) !== file.sha256 || detectFileType(data) !== file.content_type) {
      throw new HttpError(409, 'attachment_integrity', 'the stored file does not match its record');
    }
    return sendFile(reply, { name: String(file.name), contentType: String(file.content_type) }, data);
  }

  app.get('/v1/support/tickets/:ticketId/attachments/:attachmentId', async (request, reply) => {
    const id = ticketParam(request);
    const attachmentId = ticketParam(request, 'attachmentId');
    const file = await asUser(request, (q) => q(sql`select app.support_get_attachment(${id}::uuid, ${attachmentId}::uuid) as r`));
    return serveAttachment(reply, file);
  });

  // ---------------------------------------------------------------- destek ekibi (platform paneli)
  if (!gate) return;
  const ROUTE = { config: { rateLimit: false } } as const;

  /**
   * Yazma rotalarının kapısı gövde okunmadan çalışır: Origin tam web kökeni olmalı (eksikse de 404), sonra K110
   * koşulları; tam yetkili değilse eksik rotayla aynı 404. Yalnız yetkili yöneticiye içerik türü hatası (415) döner.
   */
  const adminWrite = async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.headers.origin !== gate.allowedOrigin) return gate.notFound(reply);
    // Genel kanca (app.ts) bu işaret olmadan hiçbir /v1/platform yazma isteğini işleyiciye bırakmaz (kapalı kalır).
    request.platformOriginChecked = true;
    const who = await gate.eligible(request, reply);
    if (!who) return reply;
    request.platformAdmin = who;
    const type = String(request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'application/json') throw new HttpError(415, 'unsupported_media_type', 'send JSON');
  };
  const adminOf = (request: FastifyRequest) => {
    if (!request.platformAdmin) throw notFound();
    return request.platformAdmin;
  };

  app.get('/v1/platform/support', ROUTE, async (request, reply) => {
    const who = await gate.eligible(request, reply);
    if (!who) return reply;
    const q = parse(QueueQuery, request.query);
    const m = gate.meta(request);
    const r = await gate.call(reply, () => db.execute<{ r: { total: number; items: Json[] } }>(sql`select app.platform_support_list(${who.sessionId},
      ${m.ip}::inet, ${m.userAgent}, ${q.type ?? null}, ${q.status ?? null}, ${q.pageSize}, ${(q.page - 1) * q.pageSize}) as r`));
    if (!r) return reply;
    const out = r.rows[0]!.r;
    return {
      total: Number(out.total), page: q.page, pageSize: q.pageSize,
      items: out.items.map((x) => ({
        id: String(x.id), number: Number(x.number), type: String(x.type), title: String(x.title), status: String(x.status), ref: (x.ref as string | null) ?? null,
        createdAt: iso(x.created_at), updatedAt: iso(x.updated_at), userName: String(x.user_name ?? ''), userEmail: String(x.user_email ?? ''),
        organizationName: (x.organization_name as string | null) ?? null, awaitingSupport: x.awaiting_support === true,
      })),
    };
  });

  app.get('/v1/platform/support/:ticketId', ROUTE, async (request, reply) => {
    const who = await gate.eligible(request, reply);
    if (!who) return reply;
    const id = ticketParam(request);
    const m = gate.meta(request);
    const r = await gate.call(reply, () => db.execute<{ r: Json }>(sql`select app.platform_support_get(${who.sessionId}, ${m.ip}::inet, ${m.userAgent}, ${id}::uuid) as r`));
    if (!r) return reply;
    const t = r.rows[0]!.r;
    const ctx = (t.context ?? {}) as Json;
    const u = t.user as Json;
    const o = t.organization as Json | null;
    return {
      id: String(t.id), number: Number(t.number), type: String(t.type), title: String(t.title), status: String(t.status), ref: (t.ref as string | null) ?? null,
      createdAt: iso(t.created_at), updatedAt: iso(t.updated_at),
      context: Object.fromEntries(['path', 'locale', 'appVersion', 'userAgent'].filter((k) => typeof ctx[k] === 'string').map((k) => [k, ctx[k]])),
      user: { id: String(u.id), name: String(u.name), email: String(u.email) },
      organization: o ? { id: String(o.id), name: String(o.name) } : null,
      transitions: SUPPORT_TRANSITIONS[t.status as keyof typeof SUPPORT_TRANSITIONS] ?? [],
      messages: (t.messages as Json[]).map((x) => ({
        id: String(x.id), author: x.author === 'support' ? 'support' : 'user', internal: x.internal === true, body: String(x.body),
        authorName: String(x.author_name ?? ''), createdAt: iso(x.created_at),
      })),
      attachments: (t.attachments as Json[]).map(attachmentView),
      events: (t.events as Json[]).map((e) => ({
        kind: String(e.kind), from: (e.from as string | null) ?? null, to: (e.to as string | null) ?? null, by: e.by === 'support' ? 'support' : 'user',
        signature: (e.signature as string | null) ?? null, createdAt: iso(e.created_at),
      })),
    };
  });

  app.post('/v1/platform/support/:ticketId/messages', { ...ROUTE, onRequest: adminWrite }, async (request, reply) => {
    const who = adminOf(request);
    const id = ticketParam(request);
    const b = parse(AdminReplyBody, request.body);
    const m = gate.meta(request);
    const r = await gate.call(reply, () => db.execute<{ r: Json }>(sql`select app.platform_support_reply(${who.sessionId}, ${m.ip}::inet, ${m.userAgent},
      ${id}::uuid, ${b.body}, ${b.internal}, ${b.status ?? null}) as r`));
    if (!r) return reply;
    const out = r.rows[0]!.r;
    notifyUser(id, out.notify_email, out.locale);
    return reply.status(201).send({ id: String(out.id), status: String(out.status) });
  });

  app.post('/v1/platform/support/:ticketId/status', { ...ROUTE, onRequest: adminWrite }, async (request, reply) => {
    const who = adminOf(request);
    const id = ticketParam(request);
    const b = parse(AdminStatusBody, request.body);
    const m = gate.meta(request);
    const r = await gate.call(reply, () => db.execute<{ r: Json }>(sql`select app.platform_support_set_status(${who.sessionId}, ${m.ip}::inet, ${m.userAgent},
      ${id}::uuid, ${b.status}) as r`));
    if (!r) return reply;
    const out = r.rows[0]!.r;
    notifyUser(id, out.notify_email, out.locale);
    return { id: String(out.id), status: String(out.status) };
  });

  // ---------------------------------------------------------------- rehber denetimi (K164–K167)
  // Destek talebindeki directory:<kimlik> referansından açılır. Görüntüleme, kilitleme ve kilit açma yalnız dar SECURITY
  // DEFINER fonksiyonundan (0030): oturum yeniden denetlenir, platform denetim kaydı aynı işlemde yazılır. Silme yok.
  const profileParam = (request: FastifyRequest): string => ticketParam(request, 'profileId');
  const LockBody = z.strictObject({
    reason: z.string().trim().min(1).max(500).refine((v) => !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(v), { message: 'control characters' }),
  });
  const lockView = (p: Json) => ({
    id: String(p.id), published: p.published === true,
    locked: p.locked_at ? { at: iso(p.locked_at), reason: String(p.locked_reason ?? ''), byName: (p.locked_by_name as string | null) ?? null } : null,
  });

  app.get('/v1/platform/directory/:profileId', ROUTE, async (request, reply) => {
    const who = await gate.eligible(request, reply);
    if (!who) return reply;
    const id = profileParam(request);
    const m = gate.meta(request);
    const r = await gate.call(reply, () => db.execute<{ r: Json | null }>(sql`select app.platform_directory_get(${who.sessionId}, ${m.ip}::inet, ${m.userAgent}, ${id}::uuid) as r`));
    if (!r) return reply;
    const p = r.rows[0]?.r;
    if (!p) throw notFound();
    const o = p.owner as Json;
    return {
      // Profil sahibince silinmişse (K168) yalnız kilit durumu ve hesap döner; profil verisi yoktur.
      ...lockView(p), deleted: p.deleted === true, kind: (p.kind as string | null) ?? null, displayName: (p.display_name as string | null) ?? null,
      country: (p.country as string | null) ?? null, city: (p.city as string | null) ?? null,
      languages: (p.languages as string[] | null) ?? [], title: (p.title as string | null) ?? null, email: (p.email as string | null) ?? null,
      phone: (p.phone as string | null) ?? null, website: (p.website as string | null) ?? null,
      publishedAt: p.published_at ? iso(p.published_at) : null, updatedAt: p.updated_at ? iso(p.updated_at) : null,
      owner: { id: String(o.id), name: String(o.name), email: String(o.email) },
    };
  });

  for (const [path, lock] of [['lock', true], ['unlock', false]] as const) {
    app.post(`/v1/platform/directory/:profileId/${path}`, { ...ROUTE, onRequest: adminWrite }, async (request, reply) => {
      const who = adminOf(request);
      const id = profileParam(request);
      const b = parse(LockBody, request.body);
      const m = gate.meta(request);
      const r = await gate.call(reply, () => db.execute<{ r: Json | null }>(sql`select app.platform_directory_set_lock(${who.sessionId}, ${m.ip}::inet,
        ${m.userAgent}, ${id}::uuid, ${lock}, ${b.reason}) as r`));
      if (!r) return reply;
      const out = r.rows[0]?.r;
      if (!out) throw notFound();
      if (out.conflict) throw new HttpError(409, lock ? 'directory_profile_already_locked' : 'directory_profile_not_locked', 'state changed');
      return lockView(out);
    });
  }

  app.get('/v1/platform/support/:ticketId/attachments/:attachmentId', ROUTE, async (request, reply) => {
    const who = await gate.eligible(request, reply);
    if (!who) return reply;
    const id = ticketParam(request);
    const attachmentId = ticketParam(request, 'attachmentId');
    const m = gate.meta(request);
    const r = await gate.call(reply, () => db.execute<{ r: Json }>(sql`select app.platform_support_attachment(${who.sessionId}, ${m.ip}::inet, ${m.userAgent},
      ${id}::uuid, ${attachmentId}::uuid) as r`));
    if (!r) return reply;
    return serveAttachment(reply, r.rows[0]!.r);
  });
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Destek kuyruğu yazma rotalarında kapıyı (onRequest) geçmiş yönetici. */
    platformAdmin?: { userId: string; sessionId: string };
    /** Platform yazma rotasının kendi köken denetimi (Origin tam web kökeni) bu istekte çalıştı. */
    platformOriginChecked?: boolean;
  }
}
