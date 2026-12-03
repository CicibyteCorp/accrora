// Tutarların ekranda gösterimi (K106, K130): API'nin ondalık metni ("-1250.50") dile göre gruplanır — TR "-1.250,50",
// EN "-1,250.50". Biçimlendirme tek yerde, packages/core/src/format.ts'de: metin işlemi, sayıya çevrilmez, yuvarlamaz.
// Yalnız gösterim içindir; girişler, CSV ve API ham metni kullanır. Sayı olmayan metin değişmeden döner.
import { formatDecimal } from '@accrora/core';
import type { Locale } from '@accrora/i18n';

export function formatAmount(locale: Locale, value: string): string {
  return formatDecimal(value, locale);
}
