// Şirket logosu (K150). Yükleme: oturum, üyelik ve rol (organization.update: sahip/yönetici) ve içerik türü gövde
// okunmadan önce; gövde ClamAV'dan geçer (K74, zararlı → karantina + 422, tarayıcı yok → 503); tür içerikten (PNG, JPEG,
// WebP; SVG/PDF/HTML yok), en çok 1 MiB. Sunma: yalnız üyeler (organization.read + RLS), özet ve tür yeniden doğrulanır,
// sabit Content-Type, nosniff, sandbox CSP, no-store. Kaldırma yumuşaktır: kayıt ve dosya kalır (silme veri silme kararıdır).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { fromNodeHeaders } from 'better-auth/node';
import type { Role } from '@accrora/api-client/contract';
import { audit } from '../audit.ts';
import type { Auth } from '../auth.ts';
import { withContext, type Db, type Tx } from '../db/client.ts';
import { logoContentTypes, MAX_LOGO_BYTES, organizationLogo } from '../db/schema.ts';
import { detectFileType } from '../files.ts';
import { HttpError, notFound } from '../http.ts';
import type { MalwareScanner } from '../malware.ts';
import { can } from '../permissions.ts';
import { sha256, type AttachmentStore, type QuarantineStore } from '../storage.ts';
import type { InTenant } from './ledger.ts';
import { scanUpload } from './uploads.ts';

export const LOGO_ROUTE = '/v1/organizations/:id/logo';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type LogoType = (typeof logoContentTypes)[number];
const isLogoType = (t: string | null): t is LogoType => t !== null && (logoContentTypes as readonly string[]).includes(t);

export interface LogoOptions {
  db: Db;
  auth: Auth;
  inTenant: InTenant;
  store: AttachmentStore;
  quarantine: QuarantineStore;
  scanner: MalwareScanner;
  meta: (request: FastifyRequest) => { ipAddress: string; userAgent: string | null };
}

/** Görünür logonun kimliği; yoksa null. */
export async function activeLogo(tx: Tx, tenantId: string) {
  const [row] = await tx.select().from(organizationLogo)
    .where(and(eq(organizationLogo.tenantId, tenantId), isNull(organizationLogo.removedAt)));
  return row ?? null;
}

export function registerLogo(app: FastifyInstance, options: LogoOptions): void {
  const { db, inTenant, store, quarantine, scanner, meta } = options;

  const tenantOf = (request: FastifyRequest): string => {
    const id = (request.params as Record<string, string | undefined>).id;
    if (!id || !UUID.test(id)) throw notFound();
    return id;
  };

  // Gövde okunmadan önce: oturum, üyelik, rol, içerik türü ve bildirilen boyut (yetkisiz istek 1 MiB'ı belleğe aldıramaz).
  const beforeBody = async (request: FastifyRequest) => {
    const session = await options.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) throw new HttpError(401, 'unauthenticated', 'sign in required');
    const tenantId = tenantOf(request);
    await withContext(db, { userId: session.user.id, tenantId }, async (tx) => {
      const r = await tx.execute<{ role: Role | null }>(sql`select app.member_role(${tenantId}::uuid) as role`);
      const role = r.rows[0]?.role;
      if (!role) throw notFound();
      if (!can(role, 'organization.update')) throw new HttpError(403, 'forbidden', 'not allowed for your role');
    });
    const type = String(request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'application/octet-stream') throw new HttpError(415, 'unsupported_media_type', 'send the file as application/octet-stream');
    if (Number(request.headers['content-length'] ?? 0) > MAX_LOGO_BYTES) throw new HttpError(413, 'file_too_large', 'the logo is larger than 1 MiB');
  };

  const accepts = (body: Buffer) => body.length <= MAX_LOGO_BYTES && isLogoType(detectFileType(body));

  app.post(LOGO_ROUTE, { onRequest: beforeBody }, async (request, reply) => {
    await scanUpload(request, scanner, async (body, signature) => {
      await inTenant(request, 'organization.update', async (tx, ctx) => {
        const { key, sha256: digest } = await quarantine.put(ctx.tenantId, body);
        await audit(tx, {
          tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'attachment.quarantined', targetType: 'organization_logo', targetId: ctx.tenantId,
          metadata: { sha256: digest, size: body.length, signature, quarantineKey: key }, ...meta(request),
        });
      });
    }, 'organization_logo', accepts);
    const created = await inTenant(request, 'organization.update', async (tx, ctx) => {
      const body = request.body;
      if (!Buffer.isBuffer(body)) throw new HttpError(415, 'unsupported_file_type', 'send the file as application/octet-stream');
      if (body.length === 0) throw new HttpError(400, 'empty_file', 'the file is empty');
      if (body.length > MAX_LOGO_BYTES) throw new HttpError(413, 'file_too_large', 'the logo is larger than 1 MiB');
      const type = detectFileType(body);
      if (!isLogoType(type)) throw new HttpError(415, 'unsupported_file_type', 'only PNG, JPEG and WebP logos are accepted');
      // Aynı kiracıda eşzamanlı iki yükleme tek tek geçer (tek görünür logo).
      await tx.execute(sql`select id from organization where id = ${ctx.tenantId}::uuid for update`);
      const previous = await activeLogo(tx, ctx.tenantId);
      const { key, sha256: digest } = await store.put(ctx.tenantId, body);
      try {
        if (previous) {
          await tx.update(organizationLogo).set({ removedAt: new Date(), removedBy: ctx.userId })
            .where(and(eq(organizationLogo.tenantId, ctx.tenantId), eq(organizationLogo.id, previous.id)));
        }
        const [row] = await tx.insert(organizationLogo).values({
          tenantId: ctx.tenantId, storageKey: key, contentType: type, sizeBytes: body.length, sha256: digest, createdBy: ctx.userId,
        }).returning();
        await audit(tx, {
          tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'organization.logo_changed', targetType: 'organization', targetId: ctx.tenantId,
          metadata: { logoId: row!.id, contentType: type, size: body.length, replaced: previous?.id ?? null }, ...meta(request),
        });
        return { id: row!.id, contentType: type, size: body.length, createdAt: row!.createdAt.toISOString() };
      } catch (error) {
        // Bu istekte yazılıp kaydedilemeyen dosya yetim kalmasın (kaydı olmayan dosya).
        await store.discard(key);
        throw error;
      }
    });
    return reply.status(201).send(created);
  });

  app.delete(LOGO_ROUTE, async (request) =>
    inTenant(request, 'organization.update', async (tx, ctx) => {
      const current = await activeLogo(tx, ctx.tenantId);
      if (!current) throw notFound();
      await tx.update(organizationLogo).set({ removedAt: new Date(), removedBy: ctx.userId })
        .where(and(eq(organizationLogo.tenantId, ctx.tenantId), eq(organizationLogo.id, current.id)));
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'organization.logo_removed', targetType: 'organization', targetId: ctx.tenantId,
        metadata: { logoId: current.id }, ...meta(request),
      });
      return { ok: true as const };
    }));

  app.get(LOGO_ROUTE, async (request, reply) => {
    const logo = await inTenant(request, 'organization.read', async (tx, ctx) => {
      const row = await activeLogo(tx, ctx.tenantId);
      if (!row) throw notFound();
      return row;
    });
    let data: Buffer;
    try {
      data = await store.get(logo.storageKey);
    } catch {
      throw new HttpError(409, 'logo_integrity', 'the stored logo is missing');
    }
    if (sha256(data) !== logo.sha256 || detectFileType(data) !== logo.contentType) {
      throw new HttpError(409, 'logo_integrity', 'the stored logo does not match its record');
    }
    return reply
      .header('content-type', logo.contentType)
      .header('content-disposition', 'inline; filename="logo"')
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'private, no-store')
      .header('cross-origin-resource-policy', 'same-origin')
      .send(data);
  });
}
