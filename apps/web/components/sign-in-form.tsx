'use client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { t, type Locale } from '@accrora/i18n';
import { authPost } from '../lib/api.ts';
import { googleErrorKey } from '../lib/google-errors.ts';
import { GoogleButton } from './google-button.tsx';
import { ResendVerification } from './resend-verification.tsx';

function safeNext(value: string | null, locale: Locale): string {
  // Yalnız site içi yol: açık yönlendirmeyi önler.
  return value && value.startsWith(`/${locale}/`) && !value.startsWith('//') ? value : `/${locale}/organizations`;
}

export function SignInForm({ locale, google = false }: { locale: Locale; google?: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  // Google ile girişte 2FA'lı kullanıcı API'den doğrudan kod adımına gelir (?twoFactor=1, K89).
  const viaGoogle2fa = params.get('twoFactor') === '1';
  const [mfa, setMfa] = useState(viaGoogle2fa);
  // Google geri dönüşünün hata kodu (?error=…): yalnız bilinen dört durum, gerisi genel ileti; kod yazdırılmaz.
  const googleError = params.get('google') === 'error' ? googleErrorKey(params.get('error')) ?? 'auth.google.error.generic' : null;
  const [error, setError] = useState<string | null>(googleError ? t(locale, googleError) : null);
  const [busy, setBusy] = useState(false);
  const [unverified, setUnverified] = useState<string | null>(null);
  const next = safeNext(params.get('next'), locale);

  function fail(status: number) {
    if (status === 403) setError(t(locale, 'auth.error.unverified'));
    else if (status === 429) setError(t(locale, 'auth.error.rateLimited'));
    else if (status === 401 || status === 400) setError(t(locale, 'auth.error.invalid'));
    else setError(t(locale, 'error.generic'));
  }

  async function onSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email'));
    setUnverified(null);
    const result = await authPost('/sign-in/email', { email, password: String(form.get('password')) });
    setBusy(false);
    if (!result.ok) {
      if (result.status === 403) setUnverified(email);
      return fail(result.status);
    }
    if (result.data?.twoFactorRedirect) return setMfa(true);
    router.push(next);
    router.refresh();
  }

  async function onTotp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const result = await authPost('/two-factor/verify-totp', { code: String(form.get('code')) });
    setBusy(false);
    if (!result.ok) return fail(result.status === 401 ? 401 : result.status);
    router.push(next);
    router.refresh();
  }

  return (
    <div className="stack">
      {params.get('verified') && <p role="status">{t(locale, 'auth.verified')}</p>}
      {mfa ? (
        <form className="stack card" onSubmit={onTotp}>
          <h2>{t(locale, 'auth.mfa.title')}</h2>
          {viaGoogle2fa && <p role="status">{t(locale, 'auth.google.twoFactor')}</p>}
          <label>
            {t(locale, 'auth.mfa.code')}
            <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="button primary" type="submit" disabled={busy}>{t(locale, 'auth.mfa.submit')}</button>
        </form>
      ) : (
        <form className="stack card" onSubmit={onSignIn}>
          {google && (
            <>
              <GoogleButton locale={locale} next={next} onError={(key) => setError(t(locale, key))} />
              <p className="or-divider" aria-hidden="true">{t(locale, 'auth.google.or')}</p>
            </>
          )}
          <label>
            {t(locale, 'auth.email')}
            <input name="email" type="email" autoComplete="email" required />
          </label>
          <label>
            {t(locale, 'auth.password')}
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          {unverified && <ResendVerification locale={locale} email={unverified} />}
          <button className="button primary" type="submit" disabled={busy}>{t(locale, 'auth.submitSignIn')}</button>
          <Link href={`/${locale}/forgot-password`}>{t(locale, 'auth.forgot.link')}</Link>
          <Link href={params.get('next') ? `/${locale}/sign-up?next=${encodeURIComponent(next)}` : `/${locale}/sign-up`}>{t(locale, 'auth.noAccount')}</Link>
        </form>
      )}
    </div>
  );
}
