// M6 plan yapılandırması (K210): Stripe eşlemesi (test modu, USD; yalnız ürün kimliği ve lookup_key — anahtar veya sır
// yok) ve sent cinsinden tutarların kurucunun verdiği değerlerle birebir aynı olması.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertValidPlans, plans } from '../src/plans.ts';

const STRIPE_PRICES: Readonly<Record<string, bigint>> = {
  accrora_pro_monthly: 1200n,
  accrora_pro_yearly: 12000n,
  accrora_business_monthly: 2900n,
  accrora_business_yearly: 29000n,
};

test('every Stripe lookup_key maps to the same amount in cents as the plan configuration', () => {
  const seen: Record<string, bigint> = {};
  for (const p of Object.values(plans)) {
    if (!p.stripe) continue;
    assert.ok(p.price, p.id);
    assert.equal(p.price.currency, 'USD', p.id);
    seen[p.stripe.lookupKeys.monthly] = p.price.monthlyMinor;
    seen[p.stripe.lookupKeys.yearly] = p.price.yearlyMinor;
  }
  assert.deepEqual(seen, STRIPE_PRICES);
});

test('Stripe product ids: accrora_pro and accrora_business; Starter and legacy have no Stripe counterpart', () => {
  assert.equal(plans.pro.stripe?.productId, 'accrora_pro');
  assert.equal(plans.business.stripe?.productId, 'accrora_business');
  assert.equal(plans.starter.stripe, null);
  assert.equal(plans.legacy.stripe, null);
});

test('the configuration holds no Stripe key or secret', () => {
  const text = JSON.stringify(plans, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  assert.doesNotMatch(text, /\b(sk|pk|rk)_(test|live)_|whsec_/);
  assertValidPlans();
});
