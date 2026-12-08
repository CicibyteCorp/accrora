'use client';
// M6 planlar ve haklar (K210–K215): ayarlardaki "Plan ve kullanım" kartı. Yalnız sahip ve yönetici görür (API öteki
// rollere 403 verir; kart o zaman hiç görünmez). Fiyat gösterilmez. Zorlama kapalıysa bunu açıkça söyler.
import { useEffect, useState } from 'react';
import type { OrganizationSubscription } from '@accrora/api-client';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';

const LIMITS = ['members', 'salesInvoicesPerMonth'] as const;
const FEATURES = ['bankReconciliation', 'multiCurrency', 'approvals'] as const;

export function PlanUsageCard({ locale, id }: { locale: Locale; id: string }) {
  const [s, setS] = useState<OrganizationSubscription | null>(null);
  useEffect(() => { api.subscription(id).then(setS, () => setS(null)); }, [id]);
  if (!s) return null;

  const date = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));
  return (
    <section className="card stack" aria-labelledby="plan-title" data-testid="plan-card">
      <h2 id="plan-title">{t(locale, 'plan.title')}</h2>
      <p>
        {t(locale, 'plan.current')}: <strong data-testid="plan-name">{s.plan.name}</strong>{' '}
        <span className="badge" data-testid="plan-status">{t(locale, `plan.status.${s.status}` as MessageKey)}</span>
      </p>
      {s.plan.legacy && <p className="muted">{t(locale, 'plan.legacy')}</p>}
      {s.trial && (
        <p data-testid="plan-trial">
          {s.trial.expired
            ? t(locale, 'plan.trial.expired', { date: date(s.trial.endsAt) })
            : t(locale, 'plan.trial.daysLeft', { days: s.trial.daysLeft, date: date(s.trial.endsAt) })}
        </p>
      )}
      <p className="muted" data-testid="plan-enforcement">{t(locale, s.enforced ? 'plan.enforcementOn' : 'plan.enforcementOff')}</p>
      <h3>{t(locale, 'plan.usage')}</h3>
      <ul className="stack">
        {LIMITS.map((key) => {
          const u = s.limits[key];
          const over = s.over.includes(key);
          return (
            <li key={key} data-testid={`plan-usage-${key}`}>
              {t(locale, `plan.usage.${key}` as MessageKey)}:{' '}
              <span className="num">{u.used} / {u.limit === null ? t(locale, 'plan.unlimited') : u.limit}</span>
              {over && <> <span className="badge">{t(locale, 'plan.over')}</span></>}
            </li>
          );
        })}
      </ul>
      <h3>{t(locale, 'plan.features')}</h3>
      <ul className="stack">
        {FEATURES.map((key) => (
          <li key={key} data-testid={`plan-feature-${key}`}>
            {t(locale, `plan.feature.${key}` as MessageKey)}: {t(locale, s.features[key] ? 'plan.feature.included' : 'plan.feature.notIncluded')}
          </li>
        ))}
      </ul>
      <p className="muted">{t(locale, 'plan.exportAlways')} {t(locale, 'plan.changeNote')}</p>
    </section>
  );
}
