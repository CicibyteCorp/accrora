'use client';
import { useState } from 'react';
import { t, type Locale } from '@accrora/i18n';
import { authPost } from '../lib/api.ts';

/** Yalnız site içi yol (açık yönlendirme yok); API de aynı kuralı uygular (K52). */
function sitePath(value: string | undefined, locale: Locale): string {
  return value && value.startsWith(`/${locale}/`) && !value.startsWith('//') && !value.includes('\\') ? value : `/${locale}/organizations`;
}

/**
 * "Google ile devam et" (DECISIONS K93). Google'ın marka kurallarına göre: resmî çok renkli "G" (yerel SVG,
 * public/google-g.svg), onaylı metin, açık/koyu tema renkleri globals.css'te (.google-button). Google betiği, açılır
 * pencere veya iframe yok: API'den yetkilendirme adresi alınır, tarayıcı oraya tam sayfa gider (CSP değişmez).
 */
export function GoogleButton({ locale, next, onError }: { locale: Locale; next?: string; onError?: (key: 'auth.google.error.generic' | 'auth.error.rateLimited') => void }) {
  const [busy, setBusy] = useState(false);
  const target = sitePath(next, locale);

  async function onClick() {
    setBusy(true);
    const result = await authPost('/sign-in/social', {
      provider: 'google',
      callbackURL: target,
      newUserCallbackURL: target,
      errorCallbackURL: `/${locale}/sign-in?google=error`,
      disableRedirect: true,
    });
    const url = typeof result.data?.url === 'string' ? result.data.url : null;
    if (!result.ok || !url) {
      setBusy(false);
      onError?.(result.status === 429 ? 'auth.error.rateLimited' : 'auth.google.error.generic');
      return;
    }
    window.location.assign(url);
  }

  return (
    <button className="google-button" type="button" onClick={() => void onClick()} disabled={busy}>
      <img src="/google-g.svg" alt="" width={20} height={20} />
      <span>{t(locale, 'auth.google.continue')}</span>
    </button>
  );
}
