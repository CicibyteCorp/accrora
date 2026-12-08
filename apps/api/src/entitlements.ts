// Plan hakları (DECISIONS K210–K215): denetimin TEK yeri. Plan, haklar ve deneme süresi yapılandırmadan
// (@accrora/core plans.ts); organizasyonun planı ve abonelik durumu app.organization_subscription'dan (0037).
//
// Her kiracı isteği inTenant'tan geçer; inTenant rol denetiminden SONRA bu dosyadaki bekçiyi kurar (rol reddi 403 önce
// gelir). Özellik ya rotanın izninden (featureForRequest) ya da rotanın kendi isteğe bağlı çağrısından
// (ctx.plan.requireFeature / requireCapacity) denetlenir; karar ve hata yalnız burada.
//
// Zorlama ACCRORA_ENTITLEMENTS_ENFORCE ile, VARSAYILAN KAPALI. Kapalıyken bekçi yalnız ölçer: aşımı günlüğe bilgi olarak
// yazar (kiracı kimliği ve hak adı; kişisel veya mali veri yok) ve isteği geçirir. Açıkken aşım 402 Payment Required:
// `plan_limit_reached` (sayısal sınır) veya `plan_feature_unavailable` (özellik). 403 rol reddine ayrılmıştır;
// 402 "bu rolde yapamazsın" değil "bu planda yapılamaz, plan değişmeli" der (istemci farklı yönlendirir).
//
// Satırı olmayan veya planı yapılandırmada bulunmayan organizasyon `legacy` (sınırsız) sayılır: erişim kısıtlanmaz.
// Deneme süresinin bitmesi bu dalda hiçbir şeyi değiştirmez (kurucu kararı bekliyor): yalnız gösterilir.
import { sql } from 'drizzle-orm';
import {
  planLimits,
  planOf,
  planSettings,
  type PlanDefinition,
  type PlanFeature,
  type PlanLimit,
  type SubscriptionStatus,
} from '@accrora/core';
import type { Tx } from './db/client.ts';
import { HttpError } from './http.ts';
import type { Permission } from './permissions.ts';

/** `1`/`true` → açık; tanımsız, boş, `0`, `false` → kapalı; başka her değer sunucuyu durdurur (yanlış yazım sessizce açmasın). */
export function parseEntitlementsEnforce(value: string | undefined): boolean {
  if (value === undefined || value === '' || value === '0' || value === 'false') return false;
  if (value === '1' || value === 'true') return true;
  throw new Error('ACCRORA_ENTITLEMENTS_ENFORCE must be 1, true, 0, false or empty');
}

export interface SubscriptionState {
  plan: PlanDefinition;
  status: SubscriptionStatus;
  trialStartedAt: Date | null;
  trialEndsAt: Date | null;
}

const asDate = (v: Date | string | null) => (v === null ? null : v instanceof Date ? v : new Date(v));

/** Organizasyonun aboneliği (kiracı bağlamındaki işlemde, RLS: üye). Satır yoksa legacy/active. */
export async function subscriptionOf(tx: Tx, tenantId: string): Promise<SubscriptionState> {
  const r = await tx.execute<{ plan_id: string; status: SubscriptionStatus; trial_started_at: Date | string | null; trial_ends_at: Date | string | null }>(sql`
    select plan_id, status, trial_started_at, trial_ends_at from app.organization_subscription where tenant_id = ${tenantId}::uuid`);
  const row = r.rows[0];
  if (!row) return { plan: planOf(planSettings.defaultPlan), status: 'active', trialStartedAt: null, trialEndsAt: null };
  return { plan: planOf(row.plan_id), status: row.status, trialStartedAt: asDate(row.trial_started_at), trialEndsAt: asDate(row.trial_ends_at) };
}

/** Kullanım sayaçları (veritabanı işlevi; RLS'den bağımsız tam sayım, yalnız kendi kiracısında). */
export async function usageOf(tx: Tx, tenantId: string): Promise<Record<PlanLimit, number>> {
  const r = await tx.execute<{ u: { members: number; sales_invoices_month: number } }>(sql`select app.subscription_usage(${tenantId}::uuid) as u`);
  const u = r.rows[0]!.u;
  return { members: Number(u.members), salesInvoicesPerMonth: Number(u.sales_invoices_month) };
}

/** İzinle gelen özellik: banka mutabakatının yazma işleri (okuma her planda açık; eski veri görülebilir). */
export function featureForRequest(permission: Permission, method: string): PlanFeature | null {
  if (permission === 'bank.manage' && method !== 'GET' && method !== 'HEAD') return 'bankReconciliation';
  return null;
}

interface Logger { info(obj: object, msg: string): void }

/** Bir isteğin plan bekçisi: abonelik tembel okunur, aynı işlemde (iç içe havuz yok). */
export class PlanGuard {
  readonly enforced: boolean;
  #tx: Tx;
  #tenantId: string;
  #log: Logger;
  #state: Promise<SubscriptionState> | undefined;

  constructor(tx: Tx, tenantId: string, enforced: boolean, log: Logger) {
    this.#tx = tx;
    this.#tenantId = tenantId;
    this.enforced = enforced;
    this.#log = log;
  }

  state(): Promise<SubscriptionState> {
    this.#state ??= subscriptionOf(this.#tx, this.#tenantId);
    return this.#state;
  }

  async requireFeature(feature: PlanFeature): Promise<void> {
    const { plan } = await this.state();
    if (plan.features[feature]) return;
    this.#deny(new HttpError(402, 'plan_feature_unavailable', `the ${plan.name} plan does not include this feature (${feature}); change the plan to use it`,
      { feature, plan: plan.id }));
  }

  /** `adding` kadar yeni kullanım sınırı aşacaksa reddeder (sınır null = sınırsız, sayılmaz bile). */
  async requireCapacity(limit: PlanLimit, adding = 1): Promise<void> {
    const { plan } = await this.state();
    const max = plan.limits[limit];
    if (max === null) return;
    const used = (await usageOf(this.#tx, this.#tenantId))[limit];
    if (used + adding <= max) return;
    this.#deny(new HttpError(402, 'plan_limit_reached', `the ${plan.name} plan allows at most ${max} (${limit}); change the plan to add more`,
      { entitlement: limit, limit: max, used, plan: plan.id }));
  }

  #deny(error: HttpError): void {
    if (this.enforced) throw error;
    // Zorlama kapalı: yalnız ölçüm. Değer yok, yalnız kiracı ve hak adı.
    this.#log.info({ tenantId: this.#tenantId, entitlement: error.details?.entitlement ?? error.details?.feature }, 'entitlement exceeded (not enforced)');
  }
}

const DAY = 86_400_000;

/** Ayarlardaki plan ve kullanım kartının verisi. Fiyat ve Stripe alanı içermez (uygulama içinde yayımlanmaz). */
export async function subscriptionView(tx: Tx, tenantId: string, enforced: boolean, now = Date.now()) {
  const s = await subscriptionOf(tx, tenantId);
  const used = await usageOf(tx, tenantId);
  const trial = s.status === 'trialing' && s.trialStartedAt && s.trialEndsAt
    ? {
      startedAt: s.trialStartedAt.toISOString(), endsAt: s.trialEndsAt.toISOString(),
      daysLeft: Math.max(0, Math.ceil((s.trialEndsAt.getTime() - now) / DAY)), expired: s.trialEndsAt.getTime() <= now,
    }
    : null;
  const limits = Object.fromEntries(planLimits.map((l) => [l, { limit: s.plan.limits[l], used: used[l] }])) as Record<PlanLimit, { limit: number | null; used: number }>;
  return {
    plan: { id: s.plan.id, name: s.plan.name, legacy: s.plan.id === 'legacy' },
    status: s.status,
    trial,
    enforced,
    features: { ...s.plan.features },
    limits,
    over: planLimits.filter((l) => limits[l].limit !== null && limits[l].used > limits[l].limit!),
  };
}
