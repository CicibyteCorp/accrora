// /v1 uç noktaları: organizasyon, üyelik, davet, denetim kaydı.
// Her kiracı uç noktası `inTenant` üzerinden geçer: oturum → kiracı kimliği doğrulama →
// üyelik ve rol denetimi → RLS bağlamında işlem. Üye olmayana kaynak varlığı sızdırılmaz (404).
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { fromNodeHeaders } from 'better-auth/node';
import {
  AcceptInvitationBody,
  ChangeRoleBody,
  TransferOwnershipBody,
  PreviewInvitationBody,
  CreateInvitationBody,
  CreateOrganizationBody,
  SetAccountTypeBody,
  UpdateOrganizationBody,
  UpdateOrganizationSettingsBody,
  type InvitableRole,
  type Role,
} from '@accrora/api-client/contract';
import { isLocale } from '@accrora/i18n';
import { planSettings, type CountryPack } from '@accrora/core';
import type { Auth } from '../auth.ts';
import { audit } from '../audit.ts';
import { setTenant, withContext, type Db, type Tx } from '../db/client.ts';
import { auditLog, authUser, invitation, membership, organization } from '../db/schema.ts';
import { registerLogo } from './logo.ts';
import { registerOverview } from './overview.ts';
import { HttpError, notFound, parse } from '../http.ts';
import type { Mail } from '../mail.ts';
import { invitationMail, ownershipMail } from '../mail-content.ts';
import { reauthenticate } from '../reauth.ts';
import type { MailService, Reservation } from '../mail-service.ts';
import { can, canChangeRole, type Permission } from '../permissions.ts';
import { registerLedger } from './ledger.ts';
import { registerBookkeeping } from './bookkeeping.ts';
import { registerReports } from './reports.ts';
import { registerInvoicing } from './invoicing.ts';
import { registerTax } from './tax.ts';
import { registerCountryPack } from './country-pack.ts';
import { registerBank } from './bank.ts';
import { sha256, type AttachmentStore, type QuarantineStore } from '../storage.ts';
import { detectFileType } from '../files.ts';
import { InviteCookie } from '../invite-cookie.ts';
import type { MalwareScanner } from '../malware.ts';
import type { RateLimiter } from '../rate-limit.ts';
import type { PlatformGate } from '../platform.ts';
import { registerSupport, type SupportLimits } from '../support.ts';
import { registerExport, type ExportLimits } from '../export.ts';
import { registerImport, type ImportLimits } from '../import.ts';
import { registerDirectory, type DirectoryLimits } from '../directory.ts';
import { featureForRequest, PlanGuard } from '../entitlements.ts';
import { registerSubscription } from '../subscription.ts';

export interface V1Options {
  db: Db;
  store: AttachmentStore;
  quarantine: QuarantineStore;
  scanner: MalwareScanner;
  auth: Auth;
  mail: MailService;
  publicWebUrl: string;
  limiter: RateLimiter;
  /** Bekleyen davet çerezinin anahtarı için kimlik sırrı (K151). */
  authSecret: string;
  /** Destek ve geri bildirim (K116–K120); kuyruk platform panelinin kapısıyla (yoksa kuyruk rotaları yok). */
  support: { gate: PlatformGate | null; release: string | null; limits?: Partial<SupportLimits> };
  /** Veri dışa aktarma sınırları (K123; varsayılan export.ts defaultExportLimits). */
  exportLimits?: Partial<ExportLimits>;
  /** İçe aktarma sınırları (K134; varsayılan import.ts defaultImportLimits). */
  importLimits?: Partial<ImportLimits>;
  /** Rehber hız sınırları (K161; varsayılan directory.ts defaultDirectoryLimits). */
  directoryLimits?: Partial<DirectoryLimits>;
  /** Dışa aktarma anlık görüntüleri için ayrı küçük havuz. */
  exportDb: Db;
  /** Ülke paketleri (K187; app.ts açılışta doğrular). */
  countryPacks: Readonly<Record<string, CountryPack>>;
  /** Plan hakları zorlanıyor mu (K212; varsayılan kapalı: yalnız ölçülür). */
  entitlementsEnforce: boolean;
}

interface SessionUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    accroraUser?: SessionUser;
    /** Bu isteğin oturum kimliği (oturum listesinde "bu cihaz"). */
    accroraSessionId?: string;
  }
}

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const uuid = z.uuid();
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const INVITATION_PREVIEW = '/v1/invitations/preview';
const INVITATION_PREVIEW_LOGO = '/v1/invitations/preview/logo';
const INVITATION_HOLD = '/v1/invitations/hold';

function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

export function user(request: FastifyRequest): SessionUser {
  if (!request.accroraUser) throw new HttpError(401, 'unauthenticated', 'sign in required');
  return request.accroraUser;
}

function param(request: FastifyRequest, name: string): string | undefined {
  return (request.params as Record<string, string | undefined>)[name];
}

function invitationStatus(row: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date }) {
  if (row.acceptedAt) return 'accepted' as const;
  if (row.revokedAt) return 'revoked' as const;
  if (row.expiresAt.getTime() <= Date.now()) return 'expired' as const;
  return 'pending' as const;
}

const ADDRESS_FIELDS = ['line1', 'line2', 'city', 'region', 'postalCode'] as const;
type AddressValue = Record<(typeof ADDRESS_FIELDS)[number], string | null>;
const EMPTY_ADDRESS: AddressValue = { line1: null, line2: null, city: null, region: null, postalCode: null };

/** Sütunlardan adres; hepsi boşsa null (eski organizasyonlar, K147). */
function addressOf(r: { addressLine1: string | null; addressLine2: string | null; addressCity: string | null; addressRegion: string | null; addressPostalCode: string | null }): AddressValue | null {
  const a = { line1: r.addressLine1, line2: r.addressLine2, city: r.addressCity, region: r.addressRegion, postalCode: r.addressPostalCode };
  return ADDRESS_FIELDS.some((f) => a[f] !== null) ? a : null;
}

function addressColumns(a: AddressValue) {
  return { addressLine1: a.line1, addressLine2: a.line2, addressCity: a.city, addressRegion: a.region, addressPostalCode: a.postalCode };
}

export async function registerV1(app: FastifyInstance, options: V1Options): Promise<void> {
  const { db, auth, mail, publicWebUrl } = options;
  const inviteCookie = new InviteCookie(options.authSecret, publicWebUrl.startsWith('https://'));

  // Oturum: /v1/health dışındaki her uç nokta oturum ister. Gövde doğrulamasından önce çalışır.
  // Karar ham adrese değil eşleşen rotaya göre verilir: yüzde kodlu yollar (/%76%31/...) da kapsanır.
  app.addHook('preHandler', async (request) => {
    const route = request.routeOptions.url;
    // Oturumsuz uçlar: sağlık ve hangi giriş yöntemlerinin açık olduğu (Google, K86).
    if (!route?.startsWith('/v1/') || route === '/v1/health' || route === '/v1/auth/providers') return;
    // Muhasebeci/mali müşavir rehberinin herkese açık listesi (K159) de oturumsuzdur.
    if (route === '/v1/directory') return;
    // Davet önizlemesi (K151) oturumsuz da çalışır; oturum varsa kendisi okur.
    if (route === INVITATION_PREVIEW || route === INVITATION_PREVIEW_LOGO || route === INVITATION_HOLD) return;
    // Platform paneli kendi kapısını uygular (src/platform.ts): oturumsuz istek de 401 değil, eksik rota gibi 404 (K110).
    if (route.startsWith('/v1/platform/')) return;
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) throw new HttpError(401, 'unauthenticated', 'sign in required');
    request.accroraUser = {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      emailVerified: session.user.emailVerified,
      twoFactorEnabled: (session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled === true,
    };
    request.accroraSessionId = session.session.id;
  });

  const meta = (request: FastifyRequest) => ({
    ipAddress: request.ip,
    userAgent: request.headers['user-agent'] ?? null,
  });

  /**
   * Kiracı uç noktalarının tek girişi. Rol denetiminden (403) SONRA plan bekçisi kurulur (K212): izne bağlı özellik
   * burada, sayısal sınır ve isteğe bağlı özellik rotada `ctx.plan` ile; karar entitlements.ts'te.
   */
  async function inTenant<T>(
    request: FastifyRequest,
    permission: Permission,
    fn: (tx: Tx, ctx: { userId: string; tenantId: string; role: Role; plan: PlanGuard }) => Promise<T>,
  ): Promise<T> {
    const me = user(request);
    const tenantId = param(request, 'id');
    if (!uuid.safeParse(tenantId).success) throw notFound();
    return withContext(db, { userId: me.id, tenantId: tenantId! }, async (tx) => {
      const r = await tx.execute<{ role: Role | null }>(sql`select app.member_role(${tenantId}::uuid) as role`);
      const role = r.rows[0]?.role;
      if (!role) throw notFound();
      if (!can(role, permission)) throw new HttpError(403, 'forbidden', 'not allowed for your role');
      const plan = new PlanGuard(tx, tenantId!, options.entitlementsEnforce, request.log);
      const feature = featureForRequest(permission, request.method);
      if (feature) await plan.requireFeature(feature);
      return fn(tx, { userId: me.id, tenantId: tenantId!, role, plan });
    });
  }

  async function organizationsOf(tx: Tx, userId: string, tenantId?: string) {
    const rows = await tx
      .select({
        id: organization.id,
        displayName: organization.displayName,
        legalName: organization.legalName,
        baseCurrency: organization.baseCurrency,
        locale: organization.locale,
        timezone: organization.timezone,
        country: organization.country,
        countryPackId: organization.countryPackId,
        countryPackVersion: organization.countryPackVersion,
        addressLine1: organization.addressLine1,
        addressLine2: organization.addressLine2,
        addressCity: organization.addressCity,
        addressRegion: organization.addressRegion,
        addressPostalCode: organization.addressPostalCode,
        // Görünür logonun kimliği (K150): web görüntü adresine sürüm olarak ekler; yoksa null.
        logoId: sql<string | null>`(select l.id::text from organization_logo l where l.tenant_id = ${organization.id} and l.removed_at is null)`,
        role: membership.role,
      })
      .from(organization)
      .innerJoin(membership, and(eq(membership.tenantId, organization.id), eq(membership.userId, userId)))
      .where(tenantId ? eq(organization.id, tenantId) : undefined)
      .orderBy(organization.createdAt);
    return rows.map(({ addressLine1, addressLine2, addressCity, addressRegion, addressPostalCode, ...r }) => ({
      ...r,
      address: addressOf({ addressLine1, addressLine2, addressCity, addressRegion, addressPostalCode }),
      role: r.role as Role,
    }));
  }

  // ---------------------------------------------------------------- kullanıcı
  app.get('/v1/me', async (request) => {
    const me = user(request);
    const [type] = await db.select({ accountType: authUser.accountType }).from(authUser).where(eq(authUser.id, me.id));
    const organizations = await withContext(db, { userId: me.id }, (tx) => organizationsOf(tx, me.id));
    return { user: { ...me, accountType: type?.accountType ?? null }, organizations };
  });

  // Kullanıcı türü (K156): yalnız görünüm ve gezinti; hiçbir yetki kararı bu değeri okumaz (permissions.ts, RLS).
  app.put('/v1/me/account-type', async (request) => {
    const me = user(request);
    const { accountType } = parse(SetAccountTypeBody, request.body);
    await db.update(authUser).set({ accountType, updatedAt: new Date() }).where(eq(authUser.id, me.id));
    return { accountType };
  });

  // Müşteri paneli (K157): yalnız üyelik + RLS'nin zaten gösterdiği veri. Her organizasyon için kiracı bağlamı aynı işlemde
  // değiştirilir (setTenant); sayılar ledger_reader politikasından geçer. Onay sayısı yalnız onaylayabilen role (ledger.approve)
  // ve dört göz kuralıyla (kullanıcının katkıda bulunmadığı onay bekleyen kayıtlar); aksi null. Son etkinlik: görülebilen
  // yevmiye kayıtlarının en son değişikliği (belgeler ve faturalar yevmiye kaydı üretir).
  app.get('/v1/me/clients', async (request) => {
    const me = user(request);
    const items = await withContext(db, { userId: me.id }, async (tx) => {
      const orgs = await organizationsOf(tx, me.id);
      const out = [];
      for (const o of orgs.slice(0, 500)) {
        await setTenant(tx, o.id);
        const r = await tx.execute<{ role: Role | null; pending: number; last: Date | string | null }>(sql`
          select app.member_role(${o.id}::uuid) as role,
                 (select count(*)::int from journal_entry where tenant_id = ${o.id}::uuid and status = 'pending_approval'
                     and not (${me.id} = any(contributors))) as pending,
                 (select max(updated_at) from journal_entry where tenant_id = ${o.id}::uuid) as last`);
        const row = r.rows[0];
        if (!row?.role) continue;
        out.push({
          id: o.id, displayName: o.displayName, country: o.country, baseCurrency: o.baseCurrency, logoId: o.logoId, role: row.role,
          pendingApprovals: can(row.role, 'ledger.approve') ? Number(row.pending) : null,
          lastActivityAt: row.last ? iso(row.last) : null,
        });
      }
      return out;
    });
    return { items };
  });

  // ---------------------------------------------------------------- oturumlar (K75)
  // Liste belirteç içermez; iptal oturum kimliğiyle ve yalnız kullanıcının kendi oturumunda.
  app.get('/v1/me/sessions', async (request) => {
    const me = user(request);
    const rows = await db.execute<{ id: string; created_at: Date; updated_at: Date; expires_at: Date; ip_address: string | null; user_agent: string | null }>(sql`
      select id, created_at, updated_at, expires_at, ip_address, user_agent from auth_session
       where user_id = ${me.id} and expires_at > now() order by created_at desc`);
    return {
      sessions: rows.rows.map((r) => ({
        id: r.id,
        createdAt: iso(r.created_at),
        lastActiveAt: iso(r.updated_at),
        expiresAt: iso(r.expires_at),
        ipAddress: r.ip_address,
        userAgent: r.user_agent ? r.user_agent.slice(0, 300) : null,
        current: r.id === request.accroraSessionId,
      })),
    };
  });

  app.delete('/v1/me/sessions/:sessionId', async (request) => {
    const me = user(request);
    const sessionId = param(request, 'sessionId');
    if (!sessionId || sessionId.length > 200) throw notFound();
    const r = await db.execute<{ token: string }>(sql`select token from auth_session where id = ${sessionId} and user_id = ${me.id}`);
    const token = r.rows[0]?.token;
    if (!token) throw notFound();
    await auth.api.revokeSession({ body: { token }, headers: fromNodeHeaders(request.headers) });
    await audit(db, { tenantId: null, actorUserId: me.id, action: 'auth.session_revoked', targetType: 'session', targetId: sessionId, ...meta(request) });
    return { ok: true as const, current: sessionId === request.accroraSessionId };
  });

  app.post('/v1/me/sessions/revoke-others', async (request) => {
    const me = user(request);
    const others = await db.execute<{ id: string }>(sql`select id from auth_session where user_id = ${me.id} and id <> ${request.accroraSessionId ?? ''}`);
    await auth.api.revokeOtherSessions({ headers: fromNodeHeaders(request.headers) });
    await audit(db, { tenantId: null, actorUserId: me.id, action: 'auth.sessions_revoked', targetType: 'user', targetId: me.id, metadata: { count: others.rows.length }, ...meta(request) });
    return { ok: true as const, revoked: others.rows.length };
  });

  app.get('/v1/organizations', async (request) => {
    const me = user(request);
    return withContext(db, { userId: me.id }, (tx) => organizationsOf(tx, me.id));
  });

  app.post('/v1/organizations', async (request, reply) => {
    const me = user(request);
    const body = parse(CreateOrganizationBody, request.body);
    if (!me.emailVerified) throw new HttpError(403, 'email_not_verified', 'verify your email first');
    const created = await withContext(db, { userId: me.id }, async (tx) => {
      const r = await tx.execute<{ id: string }>(sql`select app.create_organization(
        ${body.displayName}, ${body.legalName ?? null}, ${body.baseCurrency}, ${body.locale}, ${body.timezone}, ${body.country ?? null}) as id`);
      const id = r.rows[0]!.id;
      await setTenant(tx, id);
      // Yeni organizasyon denemeyle başlar (K210): plan ve gün yapılandırmadan; aynı işlemde, satır yokken bir kez.
      await tx.execute(sql`select app.subscription_start_trial(${id}::uuid, ${planSettings.trialPlan}, ${planSettings.trialDays}::integer)`);
      if (body.address) {
        await tx.update(organization).set(addressColumns(body.address)).where(eq(organization.id, id));
      }
      await audit(tx, {
        tenantId: id, actorUserId: me.id, action: 'organization.created',
        targetType: 'organization', targetId: id,
        metadata: {
          baseCurrency: body.baseCurrency, locale: body.locale, timezone: body.timezone, country: body.country ?? null,
          addressFields: body.address ? ADDRESS_FIELDS.filter((f) => body.address![f] !== null) : [],
        },
        ...meta(request),
      });
      return (await organizationsOf(tx, me.id, id))[0]!;
    });
    return reply.status(201).send(created);
  });

  // ---------------------------------------------------------------- organizasyon
  app.get('/v1/organizations/:id', async (request) =>
    inTenant(request, 'organization.read', async (tx, ctx) => (await organizationsOf(tx, ctx.userId, ctx.tenantId))[0]!));

  app.patch('/v1/organizations/:id', async (request) =>
    inTenant(request, 'organization.update', async (tx, ctx) => {
      const body = parse(UpdateOrganizationBody, request.body);
      const changes: { displayName?: string; legalName?: string | null; updatedAt: Date } = { updatedAt: new Date() };
      if (body.displayName !== undefined) changes.displayName = body.displayName;
      if (body.legalName !== undefined) changes.legalName = body.legalName;
      await tx.update(organization).set(changes).where(eq(organization.id, ctx.tenantId));
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'organization.updated',
        targetType: 'organization', targetId: ctx.tenantId, metadata: { fields: Object.keys(body) }, ...meta(request),
      });
      return (await organizationsOf(tx, ctx.userId, ctx.tenantId))[0]!;
    }));

  // ---------------------------------------------------------------- bölgesel ayarlar (G1, K131)
  /** Ana para birimini kilitleyen kayıt/belge var mı (veritabanı tetikleyicisi app.base_currency_in_use ile aynı soru). */
  async function baseCurrencyLocked(tx: Tx, tenantId: string): Promise<boolean> {
    const r = await tx.execute<{ locked: boolean }>(sql`select app.base_currency_in_use(${tenantId}::uuid) as locked`);
    return r.rows[0]?.locked === true;
  }

  async function settingsOf(tx: Tx, tenantId: string) {
    const [o] = await tx
      .select({
        country: organization.country, baseCurrency: organization.baseCurrency, timezone: organization.timezone,
        locale: organization.locale, countryPackId: organization.countryPackId, countryPackVersion: organization.countryPackVersion,
        addressLine1: organization.addressLine1, addressLine2: organization.addressLine2, addressCity: organization.addressCity,
        addressRegion: organization.addressRegion, addressPostalCode: organization.addressPostalCode,
      })
      .from(organization).where(eq(organization.id, tenantId));
    if (!o) throw notFound();
    const { addressLine1, addressLine2, addressCity, addressRegion, addressPostalCode, ...rest } = o;
    return {
      ...rest,
      baseCurrencyLocked: await baseCurrencyLocked(tx, tenantId),
      address: addressOf({ addressLine1, addressLine2, addressCity, addressRegion, addressPostalCode }),
    };
  }

  app.get('/v1/organizations/:id/settings', async (request) =>
    inTenant(request, 'organization.read', (tx, ctx) => settingsOf(tx, ctx.tenantId)));

  app.patch('/v1/organizations/:id/settings', async (request) =>
    inTenant(request, 'organization.update', async (tx, ctx) => {
      const body = parse(UpdateOrganizationSettingsBody, request.body);
      // Satır kilidi: eşzamanlı iki ayar değişikliği denetim kaydında doğru "önce" değerini görür.
      await tx.execute(sql`select id from organization where id = ${ctx.tenantId}::uuid for update`);
      const before = await settingsOf(tx, ctx.tenantId);
      const changes: Record<string, { from: string | null; to: string | null } | { fields: string[] }> = {};
      for (const key of ['country', 'baseCurrency', 'timezone', 'locale'] as const) {
        const to = body[key];
        if (to !== undefined && to !== before[key]) changes[key] = { from: before[key], to };
      }
      // Adres: denetim kaydına değer değil, yalnız değişen alanların adları yazılır (K147).
      let addressSet: ReturnType<typeof addressColumns> | null = null;
      if (body.address !== undefined) {
        const next = body.address ?? EMPTY_ADDRESS;
        const prev = before.address ?? EMPTY_ADDRESS;
        const fields = ADDRESS_FIELDS.filter((f) => next[f] !== prev[f]);
        if (fields.length > 0) {
          changes.address = { fields };
          addressSet = addressColumns(next);
        }
      }
      if (changes.baseCurrency && before.baseCurrencyLocked) {
        throw new HttpError(409, 'base_currency_locked', 'the base currency cannot change after entries or documents exist');
      }
      if (Object.keys(changes).length > 0) {
        const set: Partial<typeof organization.$inferInsert> = { updatedAt: new Date() };
        if (changes.country) set.country = body.country ?? null;
        if (changes.baseCurrency) set.baseCurrency = body.baseCurrency!;
        if (changes.timezone) set.timezone = body.timezone!;
        if (changes.locale) set.locale = body.locale!;
        if (addressSet) Object.assign(set, addressSet);
        await tx.update(organization).set(set).where(eq(organization.id, ctx.tenantId));
        await audit(tx, {
          tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'organization.settings_changed',
          targetType: 'organization', targetId: ctx.tenantId, metadata: { changes }, ...meta(request),
        });
      }
      return settingsOf(tx, ctx.tenantId);
    }));

  // ---------------------------------------------------------------- üyeler
  app.get('/v1/organizations/:id/members', async (request) =>
    inTenant(request, 'members.read', async (tx, ctx) => {
      const rows = await tx
        .select({ userId: membership.userId, email: authUser.email, name: authUser.name, role: membership.role, joinedAt: membership.createdAt })
        .from(membership)
        .innerJoin(authUser, eq(authUser.id, membership.userId))
        .where(eq(membership.tenantId, ctx.tenantId))
        .orderBy(membership.createdAt);
      return rows.map((r) => ({ ...r, joinedAt: iso(r.joinedAt) }));
    }));

  app.patch('/v1/organizations/:id/members/:userId', async (request) =>
    inTenant(request, 'members.manage', async (tx, ctx) => {
      const target = param(request, 'userId')!;
      const { role } = parse(ChangeRoleBody, request.body);
      const current = await tx
        .select({ role: membership.role })
        .from(membership)
        .where(and(eq(membership.tenantId, ctx.tenantId), eq(membership.userId, target)));
      const from = current[0]?.role as Role | undefined;
      if (!from) throw notFound();
      if (!canChangeRole(ctx.role, from, role)) throw new HttpError(403, 'forbidden', 'only an owner can grant or change ownership');
      // Tek sahip (K171): sahiplik rol değişikliğiyle verilmez; yeniden kimlik doğrulamalı devir ucunu kullanır.
      if (role === 'owner' && from !== 'owner') {
        throw new HttpError(409, 'ownership_transfer_required', 'use the ownership transfer to make someone the owner');
      }
      await tx
        .update(membership)
        .set({ role, updatedAt: new Date() })
        .where(and(eq(membership.tenantId, ctx.tenantId), eq(membership.userId, target)));
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'membership.role_changed',
        targetType: 'user', targetId: target, metadata: { from, to: role }, ...meta(request),
      });
      return { ok: true as const };
    }));

  /**
   * Sahiplik devri (K171): yalnız mevcut sahip; açık onay + yeniden kimlik doğrulama (parola, 2FA açıksa kod; parolasız
   * hesap 403 `password_required`). Hedef, yetki ve tek sahip kuralı veritabanı işlevinde (app.transfer_ownership, 0032)
   * tek işlemde; denetim kaydı aynı işlemde. Bildirim e-postası (yalnız bağlantı, organizasyonun dilinde) kesinleşmeden
   * sonra iki tarafa destek bildirimi havuzundan (K118) gider; gönderilemezse devir geri alınmaz.
   */
  app.post('/v1/organizations/:id/ownership-transfer', async (request, reply) => {
    const me = user(request);
    // Yetki önce (gövdeden ve yeniden kimlik doğrulamadan önce, giriş kovalarına dokunmadan): sahip olmayan 403,
    // üye olmayan 404.
    await inTenant(request, 'members.manage', async (_tx, ctx) => {
      if (ctx.role !== 'owner') throw new HttpError(403, 'forbidden', 'only the owner can transfer ownership');
    });
    const body = parse(TransferOwnershipBody, request.body);
    if (body.targetUserId === me.id) throw new HttpError(400, 'invalid_target', 'choose another member');
    await reauthenticate({ db, auth, limiter: options.limiter, ip: request.ip, user: me, password: body.password, code: body.code });
    const done = await inTenant(request, 'members.manage', async (tx, ctx) => {
      const r = await tx.execute<{ previous: string }>(sql`select app.transfer_ownership(${ctx.tenantId}::uuid, ${body.targetUserId}) as previous`);
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'organization.ownership_transferred',
        targetType: 'user', targetId: body.targetUserId,
        metadata: { from: ctx.userId, to: body.targetUserId, previousRole: r.rows[0]!.previous }, ...meta(request),
      });
      const people = await tx.execute<{ email: string }>(sql`select email from auth_user where id in (${ctx.userId}, ${body.targetUserId})`);
      const org = await tx.select({ locale: organization.locale }).from(organization).where(eq(organization.id, ctx.tenantId));
      return { tenantId: ctx.tenantId, emails: people.rows.map((p) => p.email), locale: org[0]?.locale };
    });
    const l = done.locale === 'tr' || done.locale?.startsWith('tr-') ? 'tr' : 'en';
    for (const to of done.emails) {
      mail.enqueue('support', ownershipMail(l, { to, url: `${publicWebUrl}/${l}/organizations/${done.tenantId}/team` }));
    }
    return reply.header('cache-control', 'no-store').send({ ok: true as const });
  });

  app.delete('/v1/organizations/:id/members/:userId', async (request) =>
    inTenant(request, 'members.manage', async (tx, ctx) => {
      const target = param(request, 'userId')!;
      const current = await tx
        .select({ role: membership.role })
        .from(membership)
        .where(and(eq(membership.tenantId, ctx.tenantId), eq(membership.userId, target)));
      const from = current[0]?.role as Role | undefined;
      if (!from) throw notFound();
      if (from === 'owner' && ctx.role !== 'owner') throw new HttpError(403, 'forbidden', 'only an owner can remove an owner');
      await tx.delete(membership).where(and(eq(membership.tenantId, ctx.tenantId), eq(membership.userId, target)));
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'membership.removed',
        targetType: 'user', targetId: target, metadata: { role: from }, ...meta(request),
      });
      return { ok: true as const };
    }));

  // ---------------------------------------------------------------- davetler
  const invitationColumns = {
    id: invitation.id,
    email: invitation.email,
    role: invitation.role,
    expiresAt: invitation.expiresAt,
    acceptedAt: invitation.acceptedAt,
    revokedAt: invitation.revokedAt,
  };
  const invitationView = (r: { id: string; email: string; role: string; expiresAt: Date; acceptedAt: Date | null; revokedAt: Date | null }) => ({
    id: r.id, email: r.email, role: r.role, expiresAt: iso(r.expiresAt), status: invitationStatus(r),
  });

  app.get('/v1/organizations/:id/invitations', async (request) =>
    inTenant(request, 'invitations.manage', async (tx, ctx) => {
      const rows = await tx.select(invitationColumns).from(invitation)
        .where(eq(invitation.tenantId, ctx.tenantId)).orderBy(desc(invitation.createdAt));
      return rows.map(invitationView);
    }));

  /**
   * Yeni davet: gönderim yeri (sınırlar) davet satırıyla aynı işlemde ayrılır; sınır aşılırsa davet
   * oluşmaz (429). Belirteç yalnız e-postada gider. E-posta işlem kesinleştikten sonra gönderilir;
   * gönderilemezse davet bekleyen olarak kalır, yanıt bunu `emailSent: false` ile bildirir ve
   * "yeniden gönder" yolu açıktır.
   */
  async function issueInvitation(
    tx: Tx,
    request: FastifyRequest,
    ctx: { userId: string; tenantId: string },
    email: string,
    role: InvitableRole,
    replaces?: string,
  ): Promise<{ view: ReturnType<typeof invitationView>; mail: Mail; reservation: Reservation }> {
    const reserved = await mail.reserve(tx, 'invitation', email, { senderUserId: ctx.userId, tenantId: ctx.tenantId });
    if (!reserved.ok) throw new HttpError(429, 'mail_rate_limited', 'too many emails were sent; try again later');
    const token = randomBytes(32).toString('base64url');
    const [row] = await tx.insert(invitation).values({
      tenantId: ctx.tenantId,
      email,
      role,
      tokenHash: hashToken(token),
      invitedBy: ctx.userId,
      expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
    }).returning(invitationColumns);
    await audit(tx, {
      tenantId: ctx.tenantId, actorUserId: ctx.userId, action: replaces ? 'invitation.resent' : 'invitation.created',
      targetType: 'invitation', targetId: row!.id, metadata: { email, role, ...(replaces ? { replaces } : {}) }, ...meta(request),
    });
    const [org] = await tx.select({ name: organization.displayName, locale: organization.locale })
      .from(organization).where(eq(organization.id, ctx.tenantId));
    const locale = isLocale(org?.locale) ? org.locale : 'en';
    const me = user(request);
    // Belirteç parçada (#token=): tarayıcı onu sunucuya, günlüğe ve Referer'a göndermez (K151). Eski ?token= bağlantıları
    // web proxy'sinde 303 ile parçaya taşınır.
    const url = `${publicWebUrl}/${locale}/invitations/accept#token=${token}`;
    return {
      view: invitationView(row!),
      mail: invitationMail(locale, { to: email, inviter: me.name || me.email, org: org!.name, role, url }),
      reservation: reserved.reservation,
    };
  }

  app.post('/v1/organizations/:id/invitations', async (request, reply) => {
    // IP başına (K71); gönderen ve organizasyon sınırları gönderim ayırmasında (K50).
    if (!(await options.limiter.invitation(request.ip))) throw new HttpError(429, 'rate_limited', 'too many requests');
    const issued = await inTenant(request, 'invitations.manage', async (tx, ctx) => {
      const body = parse(CreateInvitationBody, request.body);
      const email = body.email.toLowerCase();
      const existing = await tx
        .select({ userId: membership.userId })
        .from(membership)
        .innerJoin(authUser, eq(authUser.id, membership.userId))
        .where(and(eq(membership.tenantId, ctx.tenantId), sql`lower(${authUser.email}) = ${email}`));
      if (existing.length) throw new HttpError(409, 'already_member', 'this person is already a member');
      // Kullanıcı sınırı (K211): üyeler + bekleyen davetler; zorlama kapalıyken yalnız ölçülür.
      await ctx.plan.requireCapacity('members');

      // Süresi dolmuş bekleyen davet aynı adrese yeni daveti engellemesin: silinmez, iptal edilmiş olarak kapatılır.
      const closed = await tx.update(invitation)
        .set({ revokedAt: new Date() })
        .where(and(
          eq(invitation.tenantId, ctx.tenantId),
          sql`lower(${invitation.email}) = ${email}`,
          sql`${invitation.acceptedAt} is null and ${invitation.revokedAt} is null and ${invitation.expiresAt} <= now()`,
        ))
        .returning({ id: invitation.id });
      for (const c of closed) {
        await audit(tx, {
          tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'invitation.revoked',
          targetType: 'invitation', targetId: c.id, metadata: { reason: 'expired_replaced' }, ...meta(request),
        });
      }
      return issueInvitation(tx, request, ctx, email, body.role);
    });
    // E-posta yalnız işlem kesinleştikten sonra gönderilir.
    const emailSent = await mail.deliver(issued.reservation, issued.mail);
    return reply.status(201).send({ ...issued.view, emailSent });
  });

  // Yeniden gönderme: bekleyen (veya süresi dolmuş) davet iptal edilir, yeni belirteçli bir davet açılır;
  // eski bağlantı geçersizleşir. Aynı gönderim sınırları geçerlidir.
  app.post('/v1/organizations/:id/invitations/:invitationId/resend', async (request, reply) => {
    if (!(await options.limiter.invitation(request.ip))) throw new HttpError(429, 'rate_limited', 'too many requests');
    const issued = await inTenant(request, 'invitations.manage', async (tx, ctx) => {
      const invitationId = param(request, 'invitationId');
      if (!uuid.safeParse(invitationId).success) throw notFound();
      const [current] = await tx.select(invitationColumns).from(invitation)
        .where(and(eq(invitation.id, invitationId!), eq(invitation.tenantId, ctx.tenantId)))
        .for('update');
      if (!current) throw notFound();
      if (current.acceptedAt || current.revokedAt) throw new HttpError(409, 'invitation_not_pending', 'only a pending invitation can be resent');
      await tx.update(invitation).set({ revokedAt: new Date() }).where(eq(invitation.id, current.id));
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'invitation.revoked',
        targetType: 'invitation', targetId: current.id, metadata: { reason: 'resent' }, ...meta(request),
      });
      return issueInvitation(tx, request, ctx, current.email, current.role as InvitableRole, current.id);
    });
    const emailSent = await mail.deliver(issued.reservation, issued.mail);
    return reply.status(201).send({ ...issued.view, emailSent });
  });

  app.delete('/v1/organizations/:id/invitations/:invitationId', async (request) =>
    inTenant(request, 'invitations.manage', async (tx, ctx) => {
      const invitationId = param(request, 'invitationId');
      if (!uuid.safeParse(invitationId).success) throw notFound();
      const updated = await tx.update(invitation)
        .set({ revokedAt: new Date() })
        .where(and(
          eq(invitation.id, invitationId!), eq(invitation.tenantId, ctx.tenantId),
          sql`${invitation.acceptedAt} is null and ${invitation.revokedAt} is null`,
        ))
        .returning({ id: invitation.id });
      if (!updated.length) throw notFound();
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'invitation.revoked',
        targetType: 'invitation', targetId: invitationId!, ...meta(request),
      });
      return { ok: true as const };
    }));

  app.post('/v1/invitations/accept', async (request, reply) => {
    const me = user(request);
    // Belirteç gövdede ya da bekleyen davet çerezinde (K151); köken kuralı (K45) bu uçta da geçerli.
    const body = parse(AcceptInvitationBody, request.body);
    const held = body.token === undefined ? inviteCookie.read(request.headers.cookie) : undefined;
    const token = body.token ?? held;
    if (!token) {
      if (held === null) reply.header('set-cookie', inviteCookie.clear());
      throw new HttpError(400, 'invalid_request', 'no invitation');
    }
    // Kabulde de, adres uyuşmazlığında ya da geçersiz davette de çerez silinir: tek kullanımlık.
    if (inviteCookie.read(request.headers.cookie) !== undefined) reply.header('set-cookie', inviteCookie.clear());
    return withContext(db, { userId: me.id }, async (tx) => {
      const r = await tx.execute<{ tenant_id: string; role: Role }>(
        sql`select * from app.accept_invitation(${hashToken(token)})`,
      );
      const row = r.rows[0]!;
      await setTenant(tx, row.tenant_id);
      await audit(tx, {
        tenantId: row.tenant_id, actorUserId: me.id, action: 'invitation.accepted',
        targetType: 'user', targetId: me.id, metadata: { role: row.role }, ...meta(request),
      });
      return { organizationId: row.tenant_id, role: row.role };
    });
  });

  // ---------------------------------------------------------------- davet önizlemesi (K151)
  // Belirteç yalnız POST gövdesinde (sorgu dizesi reddedilir; günlük ve Referer'a düşmez); köken kuralı (K45) geçerli.
  // Oturumsuz da çalışır: bekleyen ve süresi dolmamış davette şirket adı, davet edenin adı, rol ve logo (e-posta da bunları
  // taşır, K53); diğer durumlarda yalnız durum. Şirket kimliği yalnız o şirketin üyesine.
  async function previewRow(request: FastifyRequest, reply: FastifyReply, fromBodyOnly = false) {
    if (Object.keys((request.query as Record<string, unknown> | undefined) ?? {}).length > 0) {
      throw new HttpError(400, 'invalid_request', 'send the token in the body only');
    }
    // Belirteç gövdede ya da (gövdede yoksa) bekleyen davet çerezinde. İkisi de yoksa hız kovasına dokunmadan 400:
    // liste sayfası her açılışta bekleyen bir davet olup olmadığını böyle sorar.
    const hasBodyToken = typeof (request.body as { token?: unknown } | undefined)?.token !== 'undefined';
    const held = !hasBodyToken && !fromBodyOnly ? inviteCookie.read(request.headers.cookie) : undefined;
    if (!hasBodyToken && held === undefined) throw new HttpError(400, 'invalid_request', 'no invitation');
    // Hız sınırı (IP başına, önizleme ve logo ortak kovada) gövde doğrulamasından ve veritabanı aramasından önce:
    // belirteç tahmini ve şirket/kişi numaralandırması pahalı olur.
    if (!(await options.limiter.invitationPreview(request.ip))) throw new HttpError(429, 'rate_limited', 'too many requests');
    if (held === null) {
      reply.header('set-cookie', inviteCookie.clear());
      throw new HttpError(404, 'invitation_invalid', 'this invitation link is not valid');
    }
    if (held) parse(z.strictObject({}), request.body ?? {});
    const token = held ?? parse(PreviewInvitationBody, request.body).token;
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    const row = await withContext(db, { userId: session?.user.id ?? '' }, async (tx) => {
      const r = await tx.execute<{
        status: 'pending' | 'accepted' | 'revoked' | 'expired'; tenant_id: string; email: string; organization_name: string | null;
        inviter_name: string | null; role: string | null; logo_storage_key: string | null; logo_content_type: string | null; logo_sha256: string | null;
        expires_at: Date | string | null;
      }>(sql`select * from app.invitation_preview(${hashToken(token)})`);
      const found = r.rows[0];
      if (!found) return null;
      let member = false;
      if (session) {
        await setTenant(tx, found.tenant_id);
        const m = await tx.execute<{ role: string | null }>(sql`select app.member_role(${found.tenant_id}::uuid) as role`);
        member = Boolean(m.rows[0]?.role);
      }
      return { ...found, member };
    });
    if (!row) {
      if (held) reply.header('set-cookie', inviteCookie.clear());
      throw new HttpError(404, 'invitation_invalid', 'this invitation link is not valid');
    }
    const emailMatches = Boolean(session && session.user.email.toLowerCase() === row.email);
    // Çerez yalnız bekleyen davet içindir; davet artık bekleyen değilse veya oturumdaki adres davetle uyuşmuyorsa silinir.
    if (held && (row.status !== 'pending' || (session && !emailMatches))) reply.header('set-cookie', inviteCookie.clear());
    return { row, session, token, emailMatches };
  }

  function previewBody(row: Awaited<ReturnType<typeof previewRow>>['row'], session: unknown, emailMatches: boolean) {
    const pending = row.status === 'pending';
    return {
      status: row.status,
      organization: pending ? { name: row.organization_name!, hasLogo: row.logo_storage_key !== null } : null,
      inviterName: pending ? row.inviter_name : null,
      role: pending ? row.role : null,
      expiresAt: pending && row.expires_at ? iso(row.expires_at) : null,
      account: { signedIn: Boolean(session), emailMatches, member: row.member },
      ...(row.member ? { organizationId: row.tenant_id } : {}),
    };
  }

  // İlk ve tek belirteç değişimi (K151): önizlemeyi döner; davet bekleyen ve oturum yoksa ya da adres uyuşuyorsa
  // belirteci şifreli, HttpOnly bekleyen davet çerezine koyar. Sonraki istekler belirteçsizdir.
  app.post(INVITATION_HOLD, async (request, reply) => {
    const { row, session, token, emailMatches } = await previewRow(request, reply, true);
    if (row.status === 'pending' && (!session || emailMatches)) reply.header('set-cookie', inviteCookie.set(token));
    else if (inviteCookie.read(request.headers.cookie) !== undefined) reply.header('set-cookie', inviteCookie.clear());
    return previewBody(row, session, emailMatches);
  });

  app.post(INVITATION_PREVIEW, async (request, reply) => {
    const { row, session, emailMatches } = await previewRow(request, reply);
    return previewBody(row, session, emailMatches);
  });

  app.post(INVITATION_PREVIEW_LOGO, async (request, reply) => {
    const { row } = await previewRow(request, reply);
    if (row.status !== 'pending' || !row.logo_storage_key) throw notFound();
    let data: Buffer;
    try {
      data = await options.store.get(row.logo_storage_key);
    } catch {
      throw notFound();
    }
    if (sha256(data) !== row.logo_sha256 || detectFileType(data) !== row.logo_content_type) throw notFound();
    return reply
      .header('content-type', row.logo_content_type!)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'private, no-store')
      .header('cross-origin-resource-policy', 'same-origin')
      .send(data);
  });

  // ---------------------------------------------------------------- denetim kaydı
  app.get('/v1/organizations/:id/audit', async (request) =>
    inTenant(request, 'audit.read', async (tx, ctx) => {
      const rows = await tx.select().from(auditLog)
        .where(eq(auditLog.tenantId, ctx.tenantId))
        .orderBy(desc(auditLog.id))
        .limit(200);
      return rows.map((r) => ({
        id: r.id.toString(),
        action: r.action,
        actorUserId: r.actorUserId,
        targetType: r.targetType,
        targetId: r.targetId,
        metadata: r.metadata,
        createdAt: iso(r.createdAt),
      }));
    }));

  const ledger = await registerLedger(app, { db, inTenant, meta, user });
  registerLogo(app, { db, auth, inTenant, meta, store: options.store, quarantine: options.quarantine, scanner: options.scanner });
  const uploads = { store: options.store, quarantine: options.quarantine, scanner: options.scanner };
  const bookkeeping = await registerBookkeeping(app, { db, inTenant, meta, user, ledger, ...uploads, auth });
  registerBank(app, { inTenant, meta, ledger, bookkeeping });
  const reports = await registerReports(app, inTenant);
  const invoicing = await registerInvoicing(app, { db, inTenant, meta, user, ledger, ...uploads, auth });
  registerTax(app, { inTenant, meta });
  registerCountryPack(app, { inTenant, meta, packs: options.countryPacks });
  registerSubscription(app, { inTenant, enforced: options.entitlementsEnforce });
  registerOverview(app, { inTenant, settingsView: ledger.settingsView, aging: invoicing.aging, ...reports });
  registerExport(app, {
    db, exportDb: options.exportDb, inTenant, limiter: options.limiter, store: options.store, scanner: options.scanner, meta,
    ...(options.exportLimits ? { limits: options.exportLimits } : {}),
  });
  registerDirectory(app, { db, limiter: options.limiter, ...(options.directoryLimits ? { limits: options.directoryLimits } : {}) });
  registerImport(app, {
    db, auth, inTenant, limiter: options.limiter, scanner: options.scanner, quarantine: options.quarantine, meta,
    ...(options.importLimits ? { limits: options.importLimits } : {}),
  });
  await registerSupport(app, {
    db, auth, mail, limiter: options.limiter, publicWebUrl, store: options.store, quarantine: options.quarantine, scanner: options.scanner,
    release: options.support.release, ...(options.support.limits ? { limits: options.support.limits } : {}),
  }, options.support.gate);
}
