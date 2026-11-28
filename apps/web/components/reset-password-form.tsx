'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { t, type Locale } from '@accrora/i18n';
import { authPost } from '../lib/api.ts';

const MIN_PASSWORD = 12;

/**
 * Yeni parola: belirteç bağlantının parçasında (#token=…) gelir, sunucuya ve günlüklere hiç gitmez;
 * okunduktan sonra adres çubuğundan silinir. Başarıda tüm oturumlar kapanmıştır (API).
 */
export function ResetPasswordForm({ locale }: { locale: Locale }) {
  // undefined: henüz okunmadı; null: bağlantıda belirteç yok.
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get('token');
    // Etki iki kez çalışsa da (geliştirme kipi) ilk okunan belirteç korunur.
    setToken((previous) => value ?? previous ?? null);
    if (value) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get('newPassword'));
    if (newPassword.length < MIN_PASSWORD) return setError(t(locale, 'auth.reset.tooShort'));
    if (newPassword !== String(form.get('confirmPassword'))) return setError(t(locale, 'auth.reset.mismatch'));
    if (!token) return setError(t(locale, 'auth.reset.invalid'));
    setBusy(true);
    const result = await authPost('/reset-password', { token, newPassword });
    setBusy(false);
    if (result.ok) return setDone(true);
    if (result.status === 429) setError(t(locale, 'auth.error.rateLimited'));
    else if (result.status === 400) setError(t(locale, 'auth.reset.invalid'));
    else setError(t(locale, 'error.generic'));
  }

  if (done) {
    return (
      <div className="stack">
        <p role="status">{t(locale, 'auth.reset.done')}</p>
        <Link className="button primary" href={`/${locale}/sign-in`}>{t(locale, 'nav.signIn')}</Link>
      </div>
    );
  }
  return (
    <form className="stack card" onSubmit={onSubmit}>
      <label>
        {t(locale, 'auth.reset.newPassword')}
        <input name="newPassword" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} maxLength={256} />
      </label>
      <label>
        {t(locale, 'auth.reset.confirmPassword')}
        <input name="confirmPassword" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} maxLength={256} />
      </label>
      {(error ?? (token === null ? t(locale, 'auth.reset.invalid') : null)) && (
        <p className="error" role="alert">{error ?? t(locale, 'auth.reset.invalid')}</p>
      )}
      <button className="button primary" type="submit" disabled={busy || !token}>{t(locale, 'auth.reset.submit')}</button>
      <Link href={`/${locale}/forgot-password`}>{t(locale, 'auth.forgot.link')}</Link>
    </form>
  );
}
