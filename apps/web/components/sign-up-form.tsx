'use client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { t, type Locale } from '@accrora/i18n';
import { authPost } from '../lib/api.ts';
import { optionalNext } from '../lib/redirect.ts';
import { GoogleButton } from './google-button.tsx';
import { ResendVerification } from './resend-verification.tsx';
import { SpamNote } from './spam-note.tsx';
import { AccountTypeChoice } from './account-type-choice.tsx';

export function SignUpForm({ locale, google = false }: { locale: Locale; google?: boolean }) {
  const params = useSearchParams();
  // Davetten gelindiyse Google ile kayıttan sonra davet sayfasına dönülür (yalnız site içi yol).
  const next = optionalNext(params.get('next'), locale);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email'));
    const result = await authPost('/sign-up/email', {
      name: String(form.get('name')),
      email,
      password: String(form.get('password')),
      ...(form.get('accountType') ? { accountType: String(form.get('accountType')) } : {}),
      callbackURL: `/${locale}/sign-in?verified=1`,
    });
    setBusy(false);
    if (result.ok) setSentTo(email);
    else setError(t(locale, result.status === 429 ? 'auth.error.rateLimited' : 'error.generic'));
  }

  if (sentTo) {
    return (
      <div className="stack">
        <p role="status">{t(locale, 'auth.checkEmail', { email: sentTo })}</p>
        <SpamNote locale={locale} />
        <ResendVerification locale={locale} email={sentTo} />
      </div>
    );
  }
  return (
    <form className="stack card" onSubmit={onSubmit}>
      {google && (
        <>
          <GoogleButton locale={locale} {...(next ? { next } : {})} onError={(key) => setError(t(locale, key))} />
          <p className="or-divider" aria-hidden="true">{t(locale, 'auth.google.or')}</p>
        </>
      )}
      <label>
        {t(locale, 'auth.name')}
        <input name="name" autoComplete="name" required maxLength={200} />
      </label>
      <label>
        {t(locale, 'auth.email')}
        <input name="email" type="email" autoComplete="email" required />
      </label>
      <label>
        {t(locale, 'auth.password')}
        <input name="password" type="password" autoComplete="new-password" required minLength={12} />
      </label>
      <AccountTypeChoice locale={locale} required={false} />
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button primary" type="submit" disabled={busy}>
        {t(locale, 'auth.submitSignUp')}
      </button>
      <p className="muted legal-note">
        {t(locale, 'site.signUpLegal')}{' '}
        <Link href={`/${locale}/terms`}>{t(locale, 'footer.terms')}</Link>
        {' · '}
        <Link href={`/${locale}/privacy`}>{t(locale, 'footer.privacy')}</Link>
      </p>
      <Link href={`/${locale}/sign-in`}>{t(locale, 'auth.haveAccount')}</Link>
    </form>
  );
}
