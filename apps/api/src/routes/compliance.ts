// Şirket profili ve uyum takvimi (K211, A51–A54). Takvim öğeleri kurallardan hesaplanır (@accrora/core compliance) ve
// saklanmaz; burada profil, kullanıcı öğeleri ve öğe durumu okunur/yazılır. Durum yalnız takvimde gerçekten bulunan bir
// öğeye yazılabilir. Takvim beyan hazırlamaz, göndermez (PROJECT.md §2).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import {
  complianceSchedule,
  complianceSupport,
  findSubdivision,
  isComplianceItemKey,
  isCountryCode,
  localDate,
  normalizeTaxId,
  recurringDates,
  subdivisionsOf,
  type ComplianceProfile,
  type EntityType,
  type Recurrence,
} from '@accrora/core';
import {
  ComplianceWindowQuery,
  CreateCustomComplianceBody,
  SetComplianceStatusBody,
  UpdateCompanyProfileBody,
  UpdateCustomComplianceBody,
  type CompanyProfile,
  type ComplianceItemView,
  type Role,
} from '@accrora/api-client/contract';
import { audit } from '../audit.ts';
import type { Tx } from '../db/client.ts';
import { companyProfile, complianceCustomItem, complianceStatus, ledgerSettings, organization } from '../db/schema.ts';
import { HttpError, notFound, parse } from '../http.ts';
import type { Permission } from '../permissions.ts';

type InTenant = <T>(
  request: FastifyRequest,
  permission: Permission,
  fn: (tx: Tx, ctx: { userId: string; tenantId: string; role: Role }) => Promise<T>,
) => Promise<T>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_WINDOW_DAYS = 3700;
const dayMs = 86_400_000;
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10);

const EMPTY: CompanyProfile = {
  entityType: null, formationJurisdiction: null, formationDate: null, registrationNumber: null, taxId: null, foreignOwned: false,
  registeredAgentName: null, registeredAgentAddress: null, registeredAgentRenewalDate: null,
};
const PROFILE_FIELDS = Object.keys(EMPTY) as (keyof CompanyProfile)[];

export function registerCompliance(app: FastifyInstance, options: {
  inTenant: InTenant;
  meta: (request: FastifyRequest) => { ipAddress: string; userAgent: string | null };
}) {
  const { inTenant, meta } = options;
  const base = '/v1/organizations/:id';

  async function profileOf(tx: Tx, tenantId: string): Promise<CompanyProfile> {
    const [p] = await tx.select().from(companyProfile).where(eq(companyProfile.tenantId, tenantId));
    if (!p) return { ...EMPTY };
    return {
      entityType: p.entityType as EntityType | null, formationJurisdiction: p.formationJurisdiction, formationDate: p.formationDate,
      registrationNumber: p.registrationNumber, taxId: p.taxId, foreignOwned: p.foreignOwned, registeredAgentName: p.registeredAgentName,
      registeredAgentAddress: p.registeredAgentAddress, registeredAgentRenewalDate: p.registeredAgentRenewalDate,
    };
  }

  async function orgOf(tx: Tx, tenantId: string) {
    const [o] = await tx.select({ country: organization.country, timezone: organization.timezone }).from(organization).where(eq(organization.id, tenantId));
    if (!o) throw notFound();
    const [s] = await tx.select({ month: ledgerSettings.fiscalYearStartMonth }).from(ledgerSettings).where(eq(ledgerSettings.tenantId, tenantId));
    return { country: o.country, timezone: o.timezone, fiscalYearStartMonth: s?.month ?? 1 };
  }

  function rulesInput(org: { country: string | null; fiscalYearStartMonth: number }, p: CompanyProfile): ComplianceProfile {
    return {
      country: org.country, entityType: p.entityType, formationJurisdiction: p.formationJurisdiction, formationDate: p.formationDate,
      foreignOwned: p.foreignOwned, registeredAgentRenewalDate: p.registeredAgentRenewalDate, fiscalYearStartMonth: org.fiscalYearStartMonth,
    };
  }

  // ---------------------------------------------------------------- profil
  app.get(`${base}/company-profile`, async (request) =>
    inTenant(request, 'organization.read', (tx, ctx) => profileOf(tx, ctx.tenantId)));

  app.put(`${base}/company-profile`, async (request) =>
    inTenant(request, 'organization.update', async (tx, ctx) => {
      const body = parse(UpdateCompanyProfileBody, request.body);
      const org = await orgOf(tx, ctx.tenantId);
      if (body.formationJurisdiction) {
        const [country, region] = body.formationJurisdiction.split('-') as [string, string | undefined];
        if (!isCountryCode(country) || (org.country && country !== org.country)) {
          throw new HttpError(400, 'invalid_request', 'formationJurisdiction: must be in the company country');
        }
        if (region && (subdivisionsOf(country).length === 0 || findSubdivision(country, region)?.code !== region)) {
          throw new HttpError(400, 'invalid_request', 'formationJurisdiction: unknown state or province');
        }
      }
      const patch: Partial<CompanyProfile> = { ...body } as Partial<CompanyProfile>;
      if (body.taxId) {
        const normalized = normalizeTaxId(org.country, body.taxId);
        if (!normalized) throw new HttpError(400, 'invalid_request', org.country === 'US' ? 'taxId: EIN must be NN-NNNNNNN' : 'taxId: invalid');
        patch.taxId = normalized;
      }
      const before = await profileOf(tx, ctx.tenantId);
      const next = { ...before, ...patch };
      const fields = PROFILE_FIELDS.filter((f) => next[f] !== before[f]);
      if (fields.length > 0) {
        await tx.insert(companyProfile).values({ tenantId: ctx.tenantId, ...next, updatedAt: new Date() })
          .onConflictDoUpdate({ target: companyProfile.tenantId, set: { ...next, updatedAt: new Date() } });
        // K147 gibi: denetim kaydına değer değil, değişen alanların adları.
        await audit(tx, {
          tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'company_profile.updated',
          targetType: 'organization', targetId: ctx.tenantId, metadata: { fields }, ...meta(request),
        });
      }
      return profileOf(tx, ctx.tenantId);
    }));

  // ---------------------------------------------------------------- takvim
  async function customItems(tx: Tx, tenantId: string, includeArchived = false) {
    return tx.select().from(complianceCustomItem).where(and(
      eq(complianceCustomItem.tenantId, tenantId),
      includeArchived ? undefined : isNull(complianceCustomItem.archivedAt),
    ));
  }

  /** Pencere içindeki öğeler (kural + kullanıcı), durumsuz. */
  async function itemsIn(tx: Tx, tenantId: string, from: string, to: string) {
    const org = await orgOf(tx, tenantId);
    const profile = await profileOf(tx, tenantId);
    const input = rulesInput(org, profile);
    const rules = complianceSchedule(input, { from, to }).map((i) => ({
      key: i.key, ruleId: i.ruleId, source: 'rule' as const, customId: null, period: i.period, dueDate: i.dueDate,
      extendedDueDate: i.extendedDueDate, kind: i.kind as ComplianceItemView['kind'], title: { ...i.title }, note: { ...i.note }, sourceUrl: i.sourceUrl,
    }));
    const custom = (await customItems(tx, tenantId)).flatMap((c) => recurringDates(c.dueDate, c.recurrence as Recurrence, from, to).map((d) => ({
      key: `custom.${c.id}:${d}`, ruleId: 'custom', source: 'custom' as const, customId: c.id, period: d, dueDate: d, extendedDueDate: null,
      kind: 'custom' as const, title: { tr: c.title, en: c.title }, note: { tr: c.note ?? '', en: c.note ?? '' }, sourceUrl: null,
    })));
    const items = [...rules, ...custom].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key));
    return { org, input, items };
  }

  app.get(`${base}/compliance`, async (request) =>
    inTenant(request, 'organization.read', async (tx, ctx) => {
      const q = parse(ComplianceWindowQuery, request.query ?? {});
      const org = await orgOf(tx, ctx.tenantId);
      const today = localDate(org.timezone);
      const from = q.from ?? shift(today, -90);
      const to = q.to ?? shift(today, 455);
      if (to < from || (Date.parse(to) - Date.parse(from)) / dayMs > MAX_WINDOW_DAYS) {
        throw new HttpError(400, 'invalid_request', 'window: to must follow from, at most ten years');
      }
      const { input, items } = await itemsIn(tx, ctx.tenantId, from, to);
      const statuses = new Map((await tx.select().from(complianceStatus).where(eq(complianceStatus.tenantId, ctx.tenantId))).map((s) => [s.itemKey, s]));
      return {
        today, from, to,
        support: complianceSupport(input),
        items: items.map((i): ComplianceItemView => {
          const s = statuses.get(i.key);
          const status = (s?.status ?? 'open') as ComplianceItemView['status'];
          return { ...i, status, overdue: status === 'open' && i.dueDate < today, completedOn: s?.completedOn ?? null, statusNote: s?.note ?? null };
        }),
      };
    }));

  app.put(`${base}/compliance/status`, async (request) =>
    inTenant(request, 'compliance.manage', async (tx, ctx) => {
      const body = parse(SetComplianceStatusBody, request.body);
      if (!isComplianceItemKey(body.key)) throw new HttpError(400, 'invalid_request', 'key: invalid');
      const date = body.key.slice(-10);
      // Anahtar takvimde gerçekten bulunmalı: tarihin çevresi hesaplanır (beyanlarda dönem vergi yılı sonu, son tarih sonrası).
      const custom = /^custom\.([0-9a-f-]{36}):/.exec(body.key)?.[1];
      let exists = false;
      if (custom) {
        if (!UUID.test(custom)) throw notFound();
        const [c] = await tx.select().from(complianceCustomItem).where(and(eq(complianceCustomItem.tenantId, ctx.tenantId), eq(complianceCustomItem.id, custom), isNull(complianceCustomItem.archivedAt)));
        exists = !!c && recurringDates(c.dueDate, c.recurrence as Recurrence, date, date).length === 1;
      } else {
        const { items } = await itemsIn(tx, ctx.tenantId, shift(date, -1), shift(date, 400));
        exists = items.some((i) => i.key === body.key && i.source === 'rule');
      }
      if (!exists) throw notFound();
      const values = {
        status: body.status,
        completedOn: body.status === 'done' ? body.completedOn! : null,
        note: body.status === 'open' ? null : body.note ?? null,
      };
      await tx.insert(complianceStatus).values({ tenantId: ctx.tenantId, itemKey: body.key, ...values })
        .onConflictDoUpdate({ target: [complianceStatus.tenantId, complianceStatus.itemKey], set: values });
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'compliance.status_changed',
        targetType: 'compliance_item', metadata: { key: body.key, status: body.status, completedOn: values.completedOn }, ...meta(request),
      });
      return { ok: true as const };
    }));

  // ---------------------------------------------------------------- kullanıcı öğeleri
  const view = (c: typeof complianceCustomItem.$inferSelect) =>
    ({ id: c.id, title: c.title, dueDate: c.dueDate, recurrence: c.recurrence as Recurrence, note: c.note });

  async function customOr404(tx: Tx, tenantId: string, request: FastifyRequest) {
    const id = (request.params as Record<string, string | undefined>).itemId;
    if (!id || !UUID.test(id)) throw notFound();
    const [c] = await tx.select().from(complianceCustomItem).where(and(eq(complianceCustomItem.tenantId, tenantId), eq(complianceCustomItem.id, id), isNull(complianceCustomItem.archivedAt)));
    if (!c) throw notFound();
    return c;
  }

  app.post(`${base}/compliance/custom`, async (request, reply) => {
    const created = await inTenant(request, 'compliance.manage', async (tx, ctx) => {
      const body = parse(CreateCustomComplianceBody, request.body);
      const [c] = await tx.insert(complianceCustomItem).values({
        tenantId: ctx.tenantId, title: body.title, dueDate: body.dueDate, recurrence: body.recurrence, note: body.note ?? null,
      }).returning();
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'compliance.item_created',
        targetType: 'compliance_custom_item', targetId: c!.id, metadata: { recurrence: body.recurrence, dueDate: body.dueDate }, ...meta(request),
      });
      return view(c!);
    });
    return reply.status(201).send(created);
  });

  app.patch(`${base}/compliance/custom/:itemId`, async (request) =>
    inTenant(request, 'compliance.manage', async (tx, ctx) => {
      const c = await customOr404(tx, ctx.tenantId, request);
      const body = parse(UpdateCustomComplianceBody, request.body);
      const [u] = await tx.update(complianceCustomItem).set({ ...body, updatedAt: new Date() })
        .where(and(eq(complianceCustomItem.tenantId, ctx.tenantId), eq(complianceCustomItem.id, c.id))).returning();
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'compliance.item_updated',
        targetType: 'compliance_custom_item', targetId: c.id, metadata: { fields: Object.keys(body) }, ...meta(request),
      });
      return view(u!);
    }));

  app.delete(`${base}/compliance/custom/:itemId`, async (request) =>
    inTenant(request, 'compliance.manage', async (tx, ctx) => {
      const c = await customOr404(tx, ctx.tenantId, request);
      await tx.update(complianceCustomItem).set({ archivedAt: new Date() })
        .where(and(eq(complianceCustomItem.tenantId, ctx.tenantId), eq(complianceCustomItem.id, c.id)));
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'compliance.item_archived',
        targetType: 'compliance_custom_item', targetId: c.id, ...meta(request),
      });
      return { ok: true as const };
    }));
}
