'use client';
import { useState } from 'react';
import { t, type Locale } from '@accrora/i18n';
import { authPost } from '../lib/api.ts';
import { SpamNote } from './spam-note.tsx';

/** Doğrulama e-postasını yeniden gönderir; sonuç, adresin durumundan bağımsız aynı iletidir. */
export function ResendVerification({ locale, email }: { locale: Locale; email: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'limited' | 'error'>('idle');

  async function onClick() {
    setState('busy');
    const result = await authPost('/send-verification-email', { email, callbackURL: `/${locale}/sign-in?verified=1` });
    setState(result.ok ? 'sent' : result.status === 429 ? 'limited' : 'error');
  }

  return (
    <div className="stack">
      <button className="button" type="button" onClick={() => void onClick()} disabled={state === 'busy' || !email}>
        {t(locale, 'auth.resend.submit')}
      </button>
      {state === 'sent' && <p role="status">{t(locale, 'auth.resend.sent')}</p>}
      {state === 'sent' && <SpamNote locale={locale} />}
      {state === 'limited' && <p className="error" role="alert">{t(locale, 'auth.error.rateLimited')}</p>}
      {state === 'error' && <p className="error" role="alert">{t(locale, 'error.generic')}</p>}
    </div>
  );
}
