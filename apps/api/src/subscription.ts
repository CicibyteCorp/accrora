// Organizasyon aboneliği uçları (DECISIONS K210–K215).
//  * Kiracı: GET /v1/organizations/:id/subscription — plan, durum, deneme, haklar, kullanım ve zorlamanın açık olup
//    olmadığı. Yalnız sahip ve yönetici (`subscription.read`). Yazma ucu YOK: organizasyon sahibi planı değiştiremez.
//  * Platform yöneticisi: GET/POST /v1/platform/organizations/:organizationId/subscription — K110–K113 kapısı (listedeki
//    hesap, doğrulanmış e-posta, 2FA, bu oturumda ikinci adım; başka herkese eksik rota 404'ü), yazmada tam web kökeni
//    (gövdeden önce). Veri ve değişiklik dar SECURITY DEFINER işlevlerden (0037); platform denetim kaydı aynı işlemde.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { isPlanId, planOf, planSettings, subscriptionStatuses } from '@accrora/core';
import type { Db } from './db/client.ts';
import { subscriptionView } from './entitlements.ts';
import { HttpError, notFound, parse } from './http.ts';
import type { PlatformGate } from './platform.ts';
import type { InTenant } from './routes/ledger.ts';

export function registerSubscription(app: FastifyInstance, options: { inTenant: InTenant; enforced: boolean }): void {
  app.get('/v1/organizations/:id/subscription', async (request) =>
    options.inTenant(request, 'subscription.read', (tx, ctx) => subscriptionView(tx, ctx.tenantId, options.enforced)));
}

const ROUTE = { config: { rateLimit: false } } as const;
const uuid = z.uuid();

const SetSubscriptionBody = z.strictObject({
  planId: z.string().refine(isPlanId, { message: 'unknown plan' }),
  status: z.enum(subscriptionStatuses),
  trialDays: z.number().int().min(1).max(365).optional(),
}).refine((b) => b.trialDays === undefined || b.status === 'trialing', { message: 'trialDays is only for a trial', path: ['trialDays'] });

type Row = { id: string; name: string; plan_id: string | null; status: string | null; trial_started_at: string | null; trial_ends_at: string | null; updated_at: string | null };

function view(r: Row) {
  const plan = planOf(r.plan_id ?? planSettings.defaultPlan);
  return {
    organizationId: r.id, name: r.name,
    // Satırı olmayan organizasyon legacy sayılır (stored: false).
    plan: { id: plan.id, name: plan.name, stored: r.plan_id !== null },
    status: r.status ?? 'active',
    trial: r.trial_started_at && r.trial_ends_at ? { startedAt: new Date(r.trial_started_at).toISOString(), endsAt: new Date(r.trial_ends_at).toISOString() } : null,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
  };
}

export function registerPlatformSubscription(app: FastifyInstance, options: { db: Db; gate: PlatformGate | null }): void {
  const { db, gate } = options;
  // Panel kapalı (yönetici listesi boş): rota yok, eksik rota 404'ü.
  if (!gate) return;

  const organizationParam = (request: FastifyRequest): string => {
    const id = (request.params as Record<string, string | undefined>).organizationId;
    if (!uuid.safeParse(id).success) throw notFound();
    return id!;
  };

  /** Yazma kapısı gövde okunmadan (support.ts adminWrite ile aynı kural): Origin tam web kökeni, sonra K110 koşulları. */
  const adminWrite = async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.headers.origin !== gate.allowedOrigin) return gate.notFound(reply);
    // Genel kanca (app.ts) bu işaret olmadan hiçbir /v1/platform yazma isteğini işleyiciye bırakmaz.
    request.platformOriginChecked = true;
    const who = await gate.eligible(request, reply);
    if (!who) return reply;
    request.platformAdmin = who;
    const type = String(request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'application/json') throw new HttpError(415, 'unsupported_media_type', 'send JSON');
  };

  app.get('/v1/platform/organizations/:organizationId/subscription', ROUTE, async (request, reply) => {
    const who = await gate.eligible(request, reply);
    if (!who) return reply;
    const id = organizationParam(request);
    const m = gate.meta(request);
    const r = await gate.call(reply, () => db.execute<{ r: Row | null }>(sql`select app.platform_subscription_get(${who.sessionId}, ${m.ip}::inet, ${m.userAgent}, ${id}::uuid) as r`));
    if (!r) return reply;
    const row = r.rows[0]?.r;
    if (!row) throw notFound();
    return view(row);
  });

  app.post('/v1/platform/organizations/:organizationId/subscription', { ...ROUTE, onRequest: adminWrite }, async (request, reply) => {
    const who = request.platformAdmin;
    if (!who) throw notFound();
    const id = organizationParam(request);
    const b = parse(SetSubscriptionBody, request.body);
    // Deneme süresi verilmezse yapılandırmadaki tek sayı (K211).
    const days = b.status === 'trialing' ? b.trialDays ?? planSettings.trialDays : null;
    const m = gate.meta(request);
    const r = await gate.call(reply, () => db.execute<{ r: Row | null }>(sql`select app.platform_subscription_set(${who.sessionId}, ${m.ip}::inet, ${m.userAgent},
      ${id}::uuid, ${b.planId}, ${b.status}, ${days}::integer) as r`));
    if (!r) return reply;
    const row = r.rows[0]?.r;
    if (!row) throw notFound();
    return view(row);
  });
}
