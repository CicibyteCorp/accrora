'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiError, type Organization } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../lib/api.ts';
import { AppIcon } from './app/icons.tsx';
import { EmptyState, PageHead } from './app/ui.tsx';

export function Organizations({ locale }: { locale: Locale }) {
  const router = useRouter();
  const [orgs, setOrgs] = useState<Organization[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listOrganizations().then(setOrgs, (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) router.replace(`/${locale}/sign-in?next=/${locale}/organizations`);
      else setError(t(locale, 'error.generic'));
    });
  }, [locale, router]);

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const legalName = String(form.get('legalName') ?? '').trim();
    try {
      const org = await api.createOrganization({
        displayName: String(form.get('displayName')),
        ...(legalName ? { legalName } : {}),
        baseCurrency: String(form.get('baseCurrency')),
        locale,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      });
      router.push(`/${locale}/organizations/${org.id}`);
    } catch {
      setError(t(locale, 'error.generic'));
    }
  }

  if (!orgs && !error) return <p>{t(locale, 'common.loading')}</p>;
  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'org.list.title')} />
      {error && <p className="error" role="alert">{error}</p>}
      {orgs && orgs.length === 0 && <EmptyState icon="orgs" text={t(locale, 'org.list.empty')} />}
      {orgs && orgs.length > 0 && (
        <ul className="za-orgs">
          {orgs.map((o) => (
            <li key={o.id} className="za-org">
              <span className="za-org-ic"><AppIcon name="orgs" /></span>
              <Link href={`/${locale}/organizations/${o.id}`}>{o.displayName}</Link>{' '}
              <span className="muted"><span className="za-badge za-badge-s">{t(locale, `role.${o.role}`)}</span> {o.baseCurrency}</span>
            </li>
          ))}
        </ul>
      )}
      <form className="stack card" onSubmit={onCreate}>
        <h2>{t(locale, 'org.create.title')}</h2>
        <label>
          {t(locale, 'org.create.displayName')}
          <input name="displayName" required maxLength={200} />
        </label>
        <label>
          {t(locale, 'org.create.legalName')}
          <input name="legalName" maxLength={300} />
        </label>
        <label>
          {t(locale, 'org.create.baseCurrency')}
          <select name="baseCurrency" defaultValue={locale === 'tr' ? 'TRY' : 'USD'}>
            {['TRY', 'USD', 'EUR', 'GBP'].map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <p className="muted">{t(locale, 'org.create.settingsWarning')}</p>
        <button className="button primary" type="submit">{t(locale, 'org.create.submit')}</button>
      </form>
    </div>
  );
}
