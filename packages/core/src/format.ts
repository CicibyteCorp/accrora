// Gösterim biçimlendirmesi (K106, K130, K131). Tutarlar metin olarak biçimlenir: en küçük birim (bigint) veya
// ondalık metin, sayıya (kayan nokta) çevrilmez; 2^53'ü aşan tutarlar ve basamaklar birebir kalır. Burada
// yuvarlama yok: yuvarlama yalnız money.ts'deki divideRounded'da (A4). Ayırıcılar dil etiketinin ana dilinden.
import { currencyExponent } from './money.ts';

const SEPARATORS: Readonly<Record<string, { group: string; decimal: string }>> = {
  tr: { group: '.', decimal: ',' },
  en: { group: ',', decimal: '.' },
};

function separators(locale: string) {
  return SEPARATORS[locale.split('-')[0]!.toLowerCase()] ?? SEPARATORS.en!;
}

/** API'nin ondalık metnini ("-1250.50") dile göre gruplar; sayı olmayan metin değişmeden döner. */
export function formatDecimal(value: string, locale: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!m) return value;
  const [, sign, int, frac] = m as unknown as [string, string, string, string | undefined];
  const { group, decimal } = separators(locale);
  let grouped = '';
  for (let i = int.length; i > 0; i -= 3) {
    const part = int.slice(Math.max(0, i - 3), i);
    grouped = grouped ? `${part}${group}${grouped}` : part;
  }
  return `${sign}${grouped}${frac === undefined ? '' : `${decimal}${frac}`}`;
}

/** En küçük birimdeki tutarı para biriminin basamak sayısıyla gösterir (JPY 0, USD 2, KWD 3). */
export function formatMinor(minor: bigint, currency: string, locale: string): string {
  const exponent = currencyExponent(currency);
  const negative = minor < 0n;
  const digits = (negative ? -minor : minor).toString().padStart(exponent + 1, '0');
  const text = exponent === 0 ? digits : `${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
  return formatDecimal(`${negative ? '-' : ''}${text}`, locale);
}

/**
 * Bir anı (ISO zaman damgası) organizasyonun saat diliminde gösterir: TR `31.12.2026 22:30`, EN `2026-12-31 22:30`.
 * Geçersiz saat dilimi UTC'ye düşer; tarih olmayan metin değişmez.
 */
export function formatInstant(iso: string, locale: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  let parts: Intl.DateTimeFormatPart[];
  const options = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;
  try {
    parts = new Intl.DateTimeFormat('en-US', { ...options, timeZone }).formatToParts(date);
  } catch {
    parts = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).formatToParts(date);
  }
  const p = (type: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === type)?.value ?? '';
  const time = `${p('hour')}:${p('minute')}`;
  return locale.split('-')[0]!.toLowerCase() === 'tr'
    ? `${p('day')}.${p('month')}.${p('year')} ${time}`
    : `${p('year')}-${p('month')}-${p('day')} ${time}`;
}
