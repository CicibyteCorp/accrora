'use client';
import Link from 'next/link';
import { ApiError } from '@accrora/api-client';
import { catalogs, t, type Locale, type MessageKey } from '@accrora/i18n';

/** API hata kodunu kullanıcı metnine çevirir; bilinmiyorsa genel hata. */
export function errorText(locale: Locale, error: unknown): string {
  if (error instanceof ApiError) {
    const key = `ledger.error.${error.code}` as MessageKey;
    if (key in catalogs[locale]) return t(locale, key);
    if (error.status === 404) return t(locale, 'error.notFound');
  }
  return t(locale, 'error.generic');
}

export function LedgerNav({ locale, id }: { locale: Locale; id: string }) {
  const base = `/${locale}/organizations/${id}`;
  return (
    <nav className="subnav" aria-label={t(locale, 'ledger.nav.journal')}>
      <Link href={base}>{t(locale, 'org.members.title')}</Link>
      <Link href={`${base}/accounts`}>{t(locale, 'ledger.nav.accounts')}</Link>
      <Link href={`${base}/journal`}>{t(locale, 'ledger.nav.journal')}</Link>
      <Link href={`${base}/ledger-settings`}>{t(locale, 'ledger.nav.settings')}</Link>
    </nav>
  );
}

export function Amount({ value }: { value: string }) {
  return <span className="num">{value}</span>;
}
