import type { ReactNode } from 'react';
import Link from 'next/link';
import { t, type Locale } from '@accrora/i18n';
import { SignOutButton } from './sign-out-button.tsx';

/**
 * Üst menünün hesap bölümü, oturuma göre (K85): oturum yokken yalnız giriş ve kayıt; oturum varken organizasyonlar,
 * güvenlik ve çıkış. `signedIn` yalnız oturum çerezinin varlığından gelir (lib/session-cookie.ts); burada çerez
 * okunmaz ve konmaz. Tanıtım ve uygulama yerleşimleri aynı bileşeni kullanır, yalnız sınıflar farklıdır.
 */
export function AccountNav({
  locale, signedIn, className, signUpClassName, children,
}: { locale: Locale; signedIn: boolean; className: string; signUpClassName?: string; children?: ReactNode }) {
  return (
    <nav aria-label={t(locale, 'nav.account')} className={className}>
      {signedIn ? (
        <>
          <Link href={`/${locale}/organizations`}>{t(locale, 'nav.organizations')}</Link>
          <Link href={`/${locale}/account/security`}>{t(locale, 'nav.security')}</Link>
          <SignOutButton locale={locale} />
        </>
      ) : (
        <>
          <Link href={`/${locale}/sign-in`}>{t(locale, 'nav.signIn')}</Link>
          <Link href={`/${locale}/sign-up`} className={signUpClassName}>{t(locale, 'nav.signUp')}</Link>
        </>
      )}
      {children}
    </nav>
  );
}
