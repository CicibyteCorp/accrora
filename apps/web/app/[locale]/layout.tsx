import type { ReactNode } from 'react';
import Link from 'next/link';
import { t } from '@accrora/i18n';
import { localeFrom } from '../../lib/locale.ts';
import { SignOutButton } from '../../components/sign-out-button.tsx';
import '../globals.css';

// Her sayfa istek anında çizilir: CSP nonce'u (proxy.ts) her yanıtta farklıdır ve Next.js onu yalnız dinamik
// çizimde betiklere ekler (K73). Statik ön çizim nonce'suz betik üretirdi ve sıkı CSP onları engellerdi.
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return { title: t(locale, 'app.name'), description: t(locale, 'app.tagline') };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = await localeFrom(params);
  const other = locale === 'tr' ? 'en' : 'tr';
  return (
    <html lang={locale}>
      <body>
        <header className="topbar">
          <Link href={`/${locale}`} className="brand">
            {t(locale, 'app.name')}
          </Link>
          <nav aria-label={t(locale, 'nav.home')}>
            <Link href={`/${locale}/organizations`}>{t(locale, 'nav.organizations')}</Link>
            <Link href={`/${locale}/account/security`}>{t(locale, 'nav.security')}</Link>
            <Link href={`/${locale}/sign-in`}>{t(locale, 'nav.signIn')}</Link>
            <SignOutButton locale={locale} />
            <Link href={`/${other}`} hrefLang={other} aria-label={t(locale, 'nav.language')}>
              {other.toUpperCase()}
            </Link>
          </nav>
        </header>
        <main className="content">{children}</main>
      </body>
    </html>
  );
}
