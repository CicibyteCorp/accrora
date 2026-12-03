import type { ReactNode } from 'react';
import Link from 'next/link';
import { t, type Locale } from '@accrora/i18n';
import { Mark } from './icons.tsx';

/**
 * Sitenin koyu üst çubuğu: logo, site menüsü ("Site"), hesap menüsü ve dil seçici (çocuk olarak; K85 oturum mantığı
 * AccountNav'da). Dar ekranda menüler ikinci satıra iner; sayfa yatay kaymaz.
 */
export function ZmHeader({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <header className="zm-head">
      <div className="zm-wrap zm-head-row">
        <Link href={`/${locale}`} className="zm-logo"><Mark />{t(locale, 'app.name')}</Link>
        <nav aria-label={t(locale, 'nav.site')} className="zm-nav">
          <Link href={`/${locale}/features`}>{t(locale, 'nav.features')}</Link>
          <Link href={`/${locale}/guides`}>{t(locale, 'nav.guides')}</Link>
          <Link href={`/${locale}/about`}>{t(locale, 'nav.about')}</Link>
          <Link href={`/${locale}/contact`}>{t(locale, 'nav.contact')}</Link>
        </nav>
        <div className="zm-head-end">{children}</div>
      </div>
    </header>
  );
}
