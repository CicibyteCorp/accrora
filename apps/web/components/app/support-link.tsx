'use client';
// Üst çubuktaki görünür "Destek" bağlantısı (K116): her oturumlu uygulama sayfasında, dar ekranda da (yan menü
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
  // Erişilebilir ad görünür metinden kurulur (ayrı etiket özniteliği yok: görünür metin ile ad ayrışmasın, WCAG 2.5.3); sayı
  // görsel rozette, ekran okuyucuya gizli metinle ("Destek, 1 okunmamış güncelleme").
  return (
    <Link href={href} className="za-support-link">
      <AppIcon name="support" />
      <span>{t(locale, 'support.link')}</span>
      {unread ? <span className="za-count" aria-hidden="true">{unread}</span> : null}
      {unread ? <span className="za-vh">, {t(locale, 'support.link.unread', { count: unread })}</span> : null}
    </Link>
  );
}
