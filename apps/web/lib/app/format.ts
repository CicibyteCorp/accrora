// Tutarların ekranda gösterimi (K106): API'nin ondalık metni ("-1250.50") dile göre gruplanır — TR "-1.250,50",
// EN "-1,250.50". Yalnız metin işlemi: sayıya çevrilmez, böylece 2^53'ü aşan tutarlar ve ondalık basamaklar birebir
// kalır. Yalnız gösterim içindir; girişler, CSV ve API ham metni kullanır. Sayı olmayan metin değişmeden döner.
import type { Locale } from '@accrora/i18n';

const SEPARATORS: Record<Locale, { group: string; decimal: string }> = {
  tr: { group: '.', decimal: ',' },
  en: { group: ',', decimal: '.' },
};

export function formatAmount(locale: Locale, value: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!m) return value;
  const [, sign, int, frac] = m as unknown as [string, string, string, string | undefined];
  const { group, decimal } = SEPARATORS[locale];
  let grouped = '';
  for (let i = int.length; i > 0; i -= 3) {
    const part = int.slice(Math.max(0, i - 3), i);
    grouped = grouped ? `${part}${group}${grouped}` : part;
  }
  return `${sign}${grouped}${frac === undefined ? '' : `${decimal}${frac}`}`;
}
