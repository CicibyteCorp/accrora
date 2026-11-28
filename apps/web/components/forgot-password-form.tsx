'use client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { t, type Locale } from '@accrora/i18n';
import { authPost } from '../lib/api.ts';
import { SpamNote } from './spam-note.tsx';

/** Parola sıfırlama isteği: hesap var olsun ya da olmasın aynı ileti gösterilir. */
export function ForgotPasswordForm({ locale }: { locale: Locale }) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const email = String(new FormData(event.currentTarget).get('email')).trim();
    const result = await authPost('/request-password-reset', { email, redirectTo: `/${locale}/reset-password` });
    setBusy(false);
    if (result.ok) setSentTo(email);
    else setError(t(locale, result.status === 429 ? 'auth.error.rateLimited' : 'error.generic'));
  }

  if (sentTo) {
    return (
      <div className="stack">
        <p role="status">{t(locale, 'auth.forgot.sent', { email: sentTo })}</p>
        <SpamNote locale={locale} />
      </div>
    );
  }
  return (
    <form className="stack card" onSubmit={onSubmit}>
      <label>
        {t(locale, 'auth.email')}
        <input name="email" type="email" autoComplete="email" required maxLength={254} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button primary" type="submit" disabled={busy}>{t(locale, 'auth.forgot.submit')}</button>
      <Link href={`/${locale}/sign-in`}>{t(locale, 'auth.haveAccount')}</Link>
    </form>
  );
}
