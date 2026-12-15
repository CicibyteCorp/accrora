import type { Locale } from '@accrora/i18n';

/** Kullanıcının yazdığı sayıyı çekirdeğin beklediği biçime çevirir (TR: 1.234,56; EN: 1,234.56; boşluk grup ayırıcı). */
export function normalizeNumber(locale: Locale, raw: string, integer: boolean): string {
  const v = raw.trim().replace(/\s/g, '');
  if (integer) return v.replace(/[.,]/g, '');
  return locale === 'tr' ? v.replace(/\./g, '').replace(',', '.') : v.replace(/,/g, '');
}
