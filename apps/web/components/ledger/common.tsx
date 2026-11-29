'use client';
// Defter ekranlarının ortak yardımcıları. Organizasyon sayfaları arası gezinme artık uygulama yerleşimindeki yan
// menüde (components/app/side-nav.tsx, K100); sayfa içi alt menü (eski LedgerNav) kaldırıldı.
import { ApiError } from '@accrora/api-client';
import { catalogs, t, type Locale, type MessageKey } from '@accrora/i18n';
import { formatAmount } from '../../lib/app/format.ts';

/** API hata kodunu kullanıcı metnine çevirir; bilinmiyorsa genel hata. */
export function errorText(locale: Locale, error: unknown): string {
  if (error instanceof ApiError) {
    const key = `ledger.error.${error.code}` as MessageKey;
    if (key in catalogs[locale]) return t(locale, key);
    if (error.status === 404) return t(locale, 'error.notFound');
  }
  return t(locale, 'error.generic');
}

/** Tutar gösterimi: dile göre gruplanmış metin (K106); değer API'nin ondalık metnidir, sayıya çevrilmez. */
export function Amount({ locale, value }: { locale: Locale; value: string }) {
  return <span className="num">{formatAmount(locale, value)}</span>;
}

/** Bugünün tarihi (YYYY-MM-DD), yerel saat. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
