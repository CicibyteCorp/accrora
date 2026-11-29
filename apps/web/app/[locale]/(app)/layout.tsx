import type { ReactNode } from 'react';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { t } from '@accrora/i18n';
import { localeFrom } from '../../../lib/locale.ts';
import { hasSessionCookie } from '../../../lib/session-cookie.ts';
import { AccountNav } from '../../../components/account-nav.tsx';
import { LanguageSwitcher } from '../../../components/language-switcher.tsx';
import { SiteFooter } from '../../../components/site-footer.tsx';

/** Uygulama ekranlarının yerleşimi (organizasyonlar, hesap güvenliği, davet): bu turda görünümü değişmedi (K94). */
export default async function AppLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  // Menü için oturum yalnız çerezin varlığından anlaşılır (K85): çerez okunur, hiçbir çerez konmaz veya yenilenmez.
  const signedIn = hasSessionCookie((await cookies()).getAll().map((c) => c.name));
  return (
    <>
      <header className="topbar">
        <Link href={`/${locale}`} className="brand">
          <svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" className="brand-mark">
            <rect x="3" y="4" width="18" height="16" rx="3" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M12 4v16M6 9h3M15 15h3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          {t(locale, 'app.name')}
        </Link>
        <nav aria-label={t(locale, 'nav.site')} className="site-nav">
          <Link href={`/${locale}/features`}>{t(locale, 'nav.features')}</Link>
          <Link href={`/${locale}/about`}>{t(locale, 'nav.about')}</Link>
          <Link href={`/${locale}/contact`}>{t(locale, 'nav.contact')}</Link>
        </nav>
        <AccountNav locale={locale} signedIn={signedIn} className="account-nav">
          <LanguageSwitcher locale={locale} />
        </AccountNav>
      </header>
      <main id="main" className="content" tabIndex={-1}>{children}</main>
      <SiteFooter locale={locale} />
    </>
  );
}
