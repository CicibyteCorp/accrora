import type { ReactNode } from 'react';
import Link from 'next/link';
import { cookies, headers } from 'next/headers';
import { t } from '@accrora/i18n';
import { localeFrom } from '../../../lib/locale.ts';
import { hasSessionCookie } from '../../../lib/session-cookie.ts';
import { AccountNav } from '../../../components/account-nav.tsx';
import { LanguageSwitcher } from '../../../components/language-switcher.tsx';
import { SiteFooter } from '../../../components/site-footer.tsx';
import { AppSideNav, NavSectionProvider } from '../../../components/app/side-nav.tsx';
import { AppMark } from '../../../components/app/icons.tsx';
import { platform } from '../../../lib/platform.ts';
import '../../app.css';

/**
 * Uygulama ekranlarının "Zümrüt" yerleşimi (organizasyonlar ve altı, hesap güvenliği, davet; K99): koyu zümrüt üst
 * çubuk (logo, hesap menüsü, dil), oturum varken koyu zümrüt yan menü (K100), içerik ve alt bilgi. Stiller yalnız
 * `.za` altında (app/app.css); koyu temada da açık renk düzenine sabit (K95'in uygulamaya uygulanması, K103).
 * Satır içi stil veya betik yok; CSP ve nonce değişmedi.
 */
export default async function AppLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  // Menü için oturum yalnız çerezin varlığından anlaşılır (K85): çerez okunur, hiçbir çerez konmaz veya yenilenmez.
  const signedIn = hasSessionCookie((await cookies()).getAll().map((c) => c.name));
  // Platform bölümü (K110): yalnız oturum çerezi varken API'ye sorulur; 404 (panel kapalı, yönetici değil) veya hata →
  // bölüm yok. Listedeki ama koşulu eksik yönetici de görür (açıklama ekranına gidebilsin).
  const platformMenu = signedIn && (await platform.access(await headers())) !== null;
  return (
    <div className="za" data-palette="zumrut">
      <header className="za-top">
        <Link href={`/${locale}`} className="za-logo"><AppMark />{t(locale, 'app.name')}</Link>
        <AccountNav locale={locale} signedIn={signedIn} className="za-account">
          <LanguageSwitcher locale={locale} />
        </AccountNav>
      </header>
      <NavSectionProvider>
        <div className={signedIn ? 'za-shell' : 'za-shell za-shell-solo'}>
          {signedIn && <AppSideNav locale={locale} platform={platformMenu} />}
          <main id="main" className="za-main" tabIndex={-1}>{children}</main>
        </div>
      </NavSectionProvider>
      <SiteFooter locale={locale} />
    </div>
  );
}
