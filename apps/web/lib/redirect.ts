// Site içi "next" yolu (girişten/kayıttan sonra, Google dönüşü): API ile aynı tek kural (DECISIONS K52,
// @accrora/core safeRedirectPath). Yalnız göreli ve bu dilin yolu kabul edilir; değilse dilin organizasyonlar sayfası.
import { safeRedirectPath } from '@accrora/core';
import type { Locale } from '@accrora/i18n';

/** Kural kökeni yalnız mutlak değerle karşılaştırmak için ister; web yalnız göreli yol kabul ettiği için sabit. */
const ANY_ORIGIN = 'https://web.invalid';

export function safeNext(value: string | null | undefined, locale: Locale): string {
  const fallback = `/${locale}/organizations`;
  if (typeof value !== 'string' || !value.startsWith('/')) return fallback;
  const path = safeRedirectPath(value, ANY_ORIGIN);
  return path !== null && path.startsWith(`/${locale}/`) ? path : fallback;
}

/** Varsayılana düşmeden: geçerliyse yol, değilse undefined (ör. davetten gelen isteğe bağlı "next"). */
export function optionalNext(value: string | null | undefined, locale: Locale): string | undefined {
  if (typeof value !== 'string' || !value.startsWith('/')) return undefined;
  const path = safeRedirectPath(value, ANY_ORIGIN);
  return path !== null && path.startsWith(`/${locale}/`) ? path : undefined;
}
