'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiError } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../lib/api.ts';

export function AcceptInvitation({ locale }: { locale: Locale }) {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get('token') ?? '';
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);

  async function onAccept() {
    setError(null);
    try {
      const r = await api.acceptInvitation(token);
      router.push(`/${locale}/organizations/${r.organizationId}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setNeedsSignIn(true);
      else setError(t(locale, 'invite.accept.invalid'));
    }
  }

  const here = `/${locale}/invitations/accept?token=${encodeURIComponent(token)}`;
  return (
    <div className="stack card za-narrow">
      <h1>{t(locale, 'invite.accept.title')}</h1>
      {needsSignIn ? (
        <p>
          {t(locale, 'invite.accept.signInFirst')}{' '}
          <Link href={`/${locale}/sign-in?next=${encodeURIComponent(here)}`}>{t(locale, 'nav.signIn')}</Link>
          {' · '}
          <Link href={`/${locale}/sign-up?next=${encodeURIComponent(here)}`}>{t(locale, 'nav.signUp')}</Link>
        </p>
      ) : (
        <button className="button primary" type="button" onClick={() => void onAccept()} disabled={!token}>
          {t(locale, 'invite.accept.submit')}
        </button>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
