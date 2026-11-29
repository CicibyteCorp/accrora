'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Locale } from '@accrora/i18n';

// Dil adı kendi dilinde yazılır (lang özniteliğiyle); bağlantı aynı sayfanın öteki dildeki karşılığına gider (K78).
const names: Record<Locale, string> = { tr: 'Türkçe', en: 'English' };

export function switchLocalePath(pathname: string, to: Locale): string {
  const parts = pathname.split('/');
  parts[1] = to;
  return parts.join('/') || `/${to}`;
}

export function LanguageSwitcher({ locale }: { locale: Locale }) {
  const pathname = usePathname() ?? `/${locale}`;
  const other: Locale = locale === 'tr' ? 'en' : 'tr';
  return (
    <Link href={switchLocalePath(pathname, other)} hrefLang={other} lang={other} className="lang-switch">
      {names[other]}
    </Link>
  );
}
