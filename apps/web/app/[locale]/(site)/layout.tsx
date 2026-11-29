import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { localeFrom } from '../../../lib/locale.ts';
import { hasSessionCookie } from '../../../lib/session-cookie.ts';
import { AccountNav } from '../../../components/account-nav.tsx';
import { LanguageSwitcher } from '../../../components/language-switcher.tsx';
import { ZmHeader } from '../../../components/site/header.tsx';
import { ZmFooter } from '../../../components/site/footer.tsx';
import '../../site.css';

/**
 * Tanıtım, yasal ve giriş/kayıt sayfalarının "Zümrüt" yerleşimi (K94). Stiller yalnız `.zm` altında (app/site.css);
 * site koyu temada da açık renk düzenine sabittir (K95). Satır içi stil veya betik yok; CSP ve nonce değişmedi.
 */
export default async function SiteLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  // Menü için oturum yalnız çerezin varlığından anlaşılır (K85): çerez okunur, hiçbir çerez konmaz veya yenilenmez.
  const signedIn = hasSessionCookie((await cookies()).getAll().map((c) => c.name));
  return (
    <div className="zm" data-palette="zumrut">
      <ZmHeader locale={locale}>
        <AccountNav locale={locale} signedIn={signedIn} className="zm-account" signUpClassName="zm-btn zm-btn-main zm-btn-sm" />
        <LanguageSwitcher locale={locale} />
      </ZmHeader>
      <main id="main" className="zm-main" tabIndex={-1}>{children}</main>
      <ZmFooter locale={locale} />
    </div>
  );
}
