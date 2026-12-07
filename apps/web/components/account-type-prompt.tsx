'use client';
// İlk açılışta kullanıcı türü (K156): türü olmayan kullanıcıya (ör. Google ile kayıt) organizasyonlar sayfasında bir kez sorulur.
import { useEffect, useState, type FormEvent } from 'react';
import { t, type Locale } from '@accrora/i18n';
import type { UserType } from '@accrora/api-client';
import { api } from '../lib/api.ts';
import { AccountTypeChoice } from './account-type-choice.tsx';

export function AccountTypePrompt({ locale }: { locale: Locale }) {
  const [needed, setNeeded] = useState(false);
  const [value, setValue] = useState<UserType | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.me().then((m) => setNeeded(m.user.accountType === null), () => setNeeded(false));
  }, []);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!value) return;
    try {
      await api.setAccountType(value);
      setNeeded(false);
    } catch {
      setError(t(locale, 'error.generic'));
    }
  }
  if (!needed) return null;
  return (
    <form className="stack card" onSubmit={onSubmit} data-account-type-prompt>
      <h2>{t(locale, 'accountType.onboardingTitle')}</h2>
      <AccountTypeChoice locale={locale} value={value} onChange={setValue} />
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button primary" type="submit" disabled={!value}>{t(locale, 'accountType.save')}</button>
    </form>
  );
}
