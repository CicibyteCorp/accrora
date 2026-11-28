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
      <Link href={`${base}/documents`}>{t(locale, 'ledger.nav.documents')}</Link>
      <Link href={`${base}/invoices`}>{t(locale, 'ledger.nav.invoices')}</Link>
      <Link href={`${base}/bills`}>{t(locale, 'ledger.nav.bills')}</Link>
      <Link href={`${base}/contacts`}>{t(locale, 'ledger.nav.contacts')}</Link>
      <Link href={`${base}/accounts`}>{t(locale, 'ledger.nav.accounts')}</Link>
      <Link href={`${base}/journal`}>{t(locale, 'ledger.nav.journal')}</Link>
      <Link href={`${base}/reports`}>{t(locale, 'ledger.nav.reports')}</Link>
      <Link href={`${base}/aging`}>{t(locale, 'ledger.nav.aging')}</Link>
      <Link href={`${base}/ledger-settings`}>{t(locale, 'ledger.nav.settings')}</Link>
    </nav>
  );
}

export function Amount({ value }: { value: string }) {
  return <span className="num">{value}</span>;
}

/** Bugünün tarihi (YYYY-MM-DD), yerel saat. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
