'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { t, type Locale } from '@accrora/i18n';
import { authPost } from '../lib/api.ts';

/**
 * E-posta doğrulama (K114): bağlantı tek başına doğrulamaz. Belirteç bağlantının parçasında (#token=…) gelir,
 * okunduktan sonra adres çubuğundan silinir; doğrulama kayıtta seçilen parolayla POST edilir. Parolayı bilmeyen
 * gerçek sahip "parolanızı mı unuttunuz?" yolunu kullanır (tamamlanan sıfırlama e-postayı doğrular).
 */
export function VerifyEmailForm({ locale }: { locale: Locale }) {
  const router = useRouter();
  // undefined: henüz okunmadı; null: bağlantıda belirteç yok.
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get('token');
    setToken((previous) => value ?? previous ?? null);
    if (value) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const password = String(new FormData(event.currentTarget).get('password'));
    if (!token) return setError(t(locale, 'auth.verify.invalid'));
    setBusy(true);
    const result = await authPost('/verify-email', { token, password });
    setBusy(false);
    if (result.ok) return router.push(`/${locale}/sign-in?verified=1`);
    if (result.status === 401) setError(t(locale, 'auth.verify.wrong'));
    else if (result.status === 429) setError(t(locale, 'auth.error.rateLimited'));
    else if (result.status === 400) setError(t(locale, 'auth.verify.invalid'));
    else setError(t(locale, 'error.generic'));
  }

  const shown = error ?? (token === null ? t(locale, 'auth.verify.invalid') : null);
  return (
    <form className="stack card" onSubmit={onSubmit}>
      <p>{t(locale, 'auth.verify.intro')}</p>
      <label>
        {t(locale, 'auth.password')}
        <input name="password" type="password" autoComplete="current-password" required maxLength={256} />
      </label>
      {shown && <p className="error" role="alert">{shown}</p>}
      <button className="button primary" type="submit" disabled={busy || !token}>{t(locale, 'auth.verify.submit')}</button>
      <p>{t(locale, 'auth.verify.forgotHint')}</p>
      <Link href={`/${locale}/forgot-password`}>{t(locale, 'auth.forgot.link')}</Link>
    </form>
  );
}
