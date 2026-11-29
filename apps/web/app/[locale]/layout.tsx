import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { t } from '@accrora/i18n';
import { localeFrom } from '../../lib/locale.ts';
import { isIndexable, siteOrigin } from '../../lib/site/seo.ts';
import { hasSessionCookie } from '../../lib/session-cookie.ts';
import { SignOutButton } from '../../components/sign-out-button.tsx';
import { LanguageSwitcher } from '../../components/language-switcher.tsx';
import { SiteFooter } from '../../components/site-footer.tsx';
import '../globals.css';

// Her sayfa istek anında çizilir: CSP nonce'u (proxy.ts) her yanıtta farklıdır ve Next.js onu yalnız dinamik
// çizimde betiklere ekler (K73). Statik ön çizim nonce'suz betik üretirdi ve sıkı CSP onları engellerdi.
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await localeFrom(params);
  const publicWebUrl = process.env.PUBLIC_WEB_URL;
  return {
    metadataBase: new URL(siteOrigin(publicWebUrl)),
    title: { default: t(locale, 'app.name'), template: `%s · ${t(locale, 'app.name')}` },
    description: t(locale, 'app.tagline'),
    // Üretim dışı hiçbir ortam dizinlenmez; üretimde uygulama ekranlarını proxy.ts X-Robots-Tag ile kapatır (K82).
    robots: isIndexable(publicWebUrl) ? undefined : { index: false, follow: false },
    applicationName: t(locale, 'app.name'),
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = await localeFrom(params);
  // Menü için oturum yalnız çerezin varlığından anlaşılır (K85): çerez okunur, hiçbir çerez konmaz veya yenilenmez.
  const signedIn = hasSessionCookie((await cookies()).getAll().map((c) => c.name));
  return (
    <html lang={locale}>
      <body>
        <a className="skip-link" href="#main">{t(locale, 'nav.skip')}</a>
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
          <nav aria-label={t(locale, 'nav.account')} className="account-nav">
            {signedIn ? (
              <>
                <Link href={`/${locale}/organizations`}>{t(locale, 'nav.organizations')}</Link>
                <Link href={`/${locale}/account/security`}>{t(locale, 'nav.security')}</Link>
                <SignOutButton locale={locale} />
              </>
            ) : (
              <>
                <Link href={`/${locale}/sign-in`}>{t(locale, 'nav.signIn')}</Link>
                <Link href={`/${locale}/sign-up`}>{t(locale, 'nav.signUp')}</Link>
              </>
            )}
            <LanguageSwitcher locale={locale} />
          </nav>
        </header>
        <main id="main" className="content" tabIndex={-1}>{children}</main>
        <SiteFooter locale={locale} />
      </body>
    </html>
  );
}
