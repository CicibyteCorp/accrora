'use client';
// Üst çubuktaki görünür "Destek" bağlantısı (K120): her oturumlu uygulama sayfasında, dar ekranda da (yan menü
// daraltıldığında) görünür. Yeni talep formuna bulunulan sayfanın yoluyla gider (otomatik bağlam yalnız yol; sorgu ve
// parça alınmaz). Okunmamış destek hareketi varsa sayıyı gösterir; ekran okuyucuya metin olarak da söylenir.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { supportNewTicketHref } from '@accrora/core';
import { t, type Locale } from '@accrora/i18n';
import { AppIcon } from './icons.tsx';

export function SupportLink({ locale, unread }: { locale: Locale; unread: number | null }) {
  const pathname = usePathname() ?? `/${locale}`;
  // Destek sayfalarındayken bağlantı talep listesine gider (yeni talebe değil); başka sayfada yeni talep + geldiği yol.
  const onSupport = pathname === `/${locale}/support` || pathname.startsWith(`/${locale}/support/`);
  const href = onSupport ? `/${locale}/support` : supportNewTicketHref(locale, { from: pathname });
  const label = unread ? `${t(locale, 'support.nav')}, ${t(locale, 'support.link.unread', { count: unread })}` : t(locale, 'support.nav');
  return (
    <Link href={href} className="za-support-link" aria-label={label}>
      <AppIcon name="support" />
      <span aria-hidden="true">{t(locale, 'support.link')}</span>
      {unread ? <span className="za-count" aria-hidden="true">{unread}</span> : null}
    </Link>
  );
}
