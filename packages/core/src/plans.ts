// M6 planlar ve haklar (DECISIONS K209–K214). Plan adları, fiyatlar, deneme süresi ve haklar YALNIZ burada, tipli
// yapılandırma olarak durur; veritabanına fiyat yazılmaz (yalnız organizasyonun plan kimliği ve abonelik durumu).
// Değerler kurucu kararıdır (2026-12-08). Sitede ve pazarlama sayfalarında yayımlanmaz; uygulama içinde de fiyat
// gösterilmez (yalnız plan adı, haklar ve kullanım). Stripe eşlemesi ürün kimliği + lookup_key (sır değildir).
//
// Para en küçük birimde bigint (sent). Sınır `null` = sınırsız. Dışa aktarma bir hak DEĞİLDİR: her planda ve her
// abonelik durumunda açıktır (PROJECT.md §16), bu yüzden listede yer almaz.

/** Açılıp kapanan özellikler. Açıkça listelenmeyen modüller (vergi, ülke paketi, içe aktarma, destek…) her planda açıktır. */
export const planFeatures = ['bankReconciliation', 'multiCurrency', 'approvals'] as const;
export type PlanFeature = (typeof planFeatures)[number];

/** Sayısal sınırlar. `members`: üyeler + bekleyen davetler; `salesInvoicesPerMonth`: organizasyonun saat diliminde takvim ayı. */
export const planLimits = ['members', 'salesInvoicesPerMonth'] as const;
export type PlanLimit = (typeof planLimits)[number];

/** Abonelik durumu (Stripe'ın adlarıyla; Stripe kodu yok). */
export const subscriptionStatuses = ['trialing', 'active', 'past_due', 'canceled'] as const;
export type SubscriptionStatus = (typeof subscriptionStatuses)[number];

export interface PlanPrice {
  currency: 'USD';
  /** Aylık fiyat, en küçük birimde (sent). */
  monthlyMinor: bigint;
  /** Yıllık fiyat, en küçük birimde (sent). */
  yearlyMinor: bigint;
}

export interface PlanDefinition {
  id: string;
  /** Ürün adı (çevrilmez). */
  name: string;
  /** Satışta mı: `legacy` satılmaz, yalnız eski organizasyonların sınırsız erişimidir. */
  offered: boolean;
  /** null: fiyatı yok (legacy). */
  price: PlanPrice | null;
  /**
   * Stripe eşlemesi (sonraki Stripe dalı okur; burada Stripe kodu, anahtarı veya sırrı yok). Fiyat kimliği yerine
   * `lookup_key` kullanılır (test modunda USD). null: Stripe karşılığı yok (Starter, legacy).
   */
  stripe: { productId: string; lookupKeys: { monthly: string; yearly: string } } | null;
  /** Bu planda deneme var mı (süre `trialDays`). */
  trial: boolean;
  features: Readonly<Record<PlanFeature, boolean>>;
  limits: Readonly<Record<PlanLimit, number | null>>;
}

const all = (on: boolean): Record<PlanFeature, boolean> => ({ bankReconciliation: on, multiCurrency: on, approvals: on });

const usd = (monthlyMinor: bigint, yearlyMinor: bigint): PlanPrice => ({ currency: 'USD', monthlyMinor, yearlyMinor });

/** Bu dal öncesinde açılmış her organizasyon: sınırsız, her özellik açık. Erişim kısıtlanmaz. */
const legacy: PlanDefinition = {
  id: 'legacy', name: 'Legacy', offered: false, price: null, stripe: null, trial: false,
  features: Object.freeze(all(true)), limits: Object.freeze({ members: null, salesInvoicesPerMonth: null }),
};
const starter: PlanDefinition = {
  id: 'starter', name: 'Starter', offered: true, price: usd(0n, 0n), stripe: null, trial: false,
  features: Object.freeze(all(false)), limits: Object.freeze({ members: 2, salesInvoicesPerMonth: 20 }),
};
const pro: PlanDefinition = {
  id: 'pro', name: 'Pro', offered: true, price: usd(1200n, 12000n), trial: true,
  stripe: { productId: 'accrora_pro', lookupKeys: { monthly: 'accrora_pro_monthly', yearly: 'accrora_pro_yearly' } },
  features: Object.freeze({ bankReconciliation: true, multiCurrency: true, approvals: false }),
  limits: Object.freeze({ members: 5, salesInvoicesPerMonth: null }),
};
const business: PlanDefinition = {
  id: 'business', name: 'Business', offered: true, price: usd(2900n, 29000n), trial: false,
  stripe: { productId: 'accrora_business', lookupKeys: { monthly: 'accrora_business_monthly', yearly: 'accrora_business_yearly' } },
  features: Object.freeze(all(true)), limits: Object.freeze({ members: 15, salesInvoicesPerMonth: null }),
};

export const plans: Readonly<Record<'legacy' | 'starter' | 'pro' | 'business', PlanDefinition>> =
  Object.freeze({ legacy: Object.freeze(legacy), starter: Object.freeze(starter), pro: Object.freeze(pro), business: Object.freeze(business) });

export type PlanId = keyof typeof plans;
export const planIds = Object.freeze(Object.keys(plans) as PlanId[]);

/** Plan yapılandırmasının geri kalanı: deneme süresi tek sayı, yalnız Pro; yeni organizasyon denemeyle başlar. */
export const planSettings: Readonly<{ trialDays: number; trialPlan: PlanId; defaultPlan: PlanId }> = Object.freeze({
  trialDays: 14,
  trialPlan: 'pro',
  /** Mevcut (bu dal öncesi) ve abonelik satırı olmayan organizasyonların planı: sınırsız. */
  defaultPlan: 'legacy',
});

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && Object.hasOwn(plans, value);
}

/** Bilinmeyen veya eksik plan kimliği erişimi kısıtlamaz: `legacy` (sınırsız) gibi çözülür. */
export function planOf(id: string | null | undefined): PlanDefinition {
  return isPlanId(id) ? plans[id] : plans[planSettings.defaultPlan];
}

/** Yapılandırmanın iç tutarlılığı (açılışta ve testte): bozuksa API başlamaz. */
export function assertValidPlans(): void {
  for (const [key, p] of Object.entries(plans)) {
    if (p.id !== key || !/^[a-z][a-z0-9_]{0,39}$/.test(p.id)) throw new Error(`plan ${key}: bad id`);
    for (const f of planFeatures) if (typeof p.features[f] !== 'boolean') throw new Error(`plan ${key}: feature ${f}`);
    for (const l of planLimits) {
      const v = p.limits[l];
      if (v !== null && !(Number.isSafeInteger(v) && v >= 0)) throw new Error(`plan ${key}: limit ${l}`);
    }
    if (p.price && (p.price.monthlyMinor < 0n || p.price.yearlyMinor < 0n)) throw new Error(`plan ${key}: price`);
    if (p.offered && !p.price) throw new Error(`plan ${key}: an offered plan needs a price`);
    // Ücretli plan Stripe'a bağlı olmalı; ücretsiz ve satılmayan planın Stripe karşılığı yok.
    const paid = p.price !== null && (p.price.monthlyMinor > 0n || p.price.yearlyMinor > 0n);
    if (paid !== (p.stripe !== null)) throw new Error(`plan ${key}: stripe mapping`);
  }
  if (!isPlanId(planSettings.trialPlan) || !plans[planSettings.trialPlan].trial) throw new Error('trial plan');
  if (!Number.isSafeInteger(planSettings.trialDays) || planSettings.trialDays < 1 || planSettings.trialDays > 365) throw new Error('trial days');
  if (!isPlanId(planSettings.defaultPlan)) throw new Error('default plan');
}
