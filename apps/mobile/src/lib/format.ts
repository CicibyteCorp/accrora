// Gösterim: tutarlar API'nin ondalık metninden biçimlenir (kayan nokta yok, core/format.ts).
import { formatDecimal, formatInstant } from '../../../../packages/core/src/format.ts';

export type Lang = 'tr' | 'en';

export function money(value: string, currency: string, lang: Lang): string {
  return `${formatDecimal(value, lang)} ${currency}`;
}

const MONTHS: Record<Lang, string[]> = {
  tr: ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};

export function monthName(month: number, lang: Lang): string {
  return MONTHS[lang][month - 1] ?? '';
}

/** "2026-12-07" → "7 Ara 2026" / "Dec 7, 2026". Saat dilimi dönüşümü yapılmaz. */
export function date(value: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return value;
  const month = monthName(Number(m[2]), lang);
  return lang === 'tr' ? `${Number(m[3])} ${month} ${m[1]}` : `${month} ${Number(m[3])}, ${m[1]}`;
}

export function instant(value: string, lang: Lang, timeZone: string): string {
  return formatInstant(value, lang, timeZone);
}

export const isZero = (value: string) => !/[1-9]/.test(value);
export const isNegative = (value: string) => value.startsWith('-') && !isZero(value);
