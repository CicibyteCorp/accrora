// Tutar girişi: yalnız bir ondalık ayırıcı (nokta veya virgül), binlik ayırıcı yok. Belirsiz girdi sessizce
// yorumlanmaz, reddedilir. Basamak sayısı para birimine göre core'daki parseMoney ile denetlenir.
import { parseMoney } from '../../../../packages/core/src/money.ts';

export function normalizeAmount(text: string, currency: string): string | null {
  const value = text.trim().replace(',', '.');
  if (!/^\d{1,15}(\.\d{1,4})?$/.test(value)) return null;
  try {
    parseMoney(value, currency);
  } catch {
    return null;
  }
  return value;
}

export const isPositiveAmount = (value: string) => /[1-9]/.test(value) && !value.startsWith('-');
