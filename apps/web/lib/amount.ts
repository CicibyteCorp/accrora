// Tutar yardımcıları: kayan nokta kullanılmaz; hesaplar packages/core ile en küçük birimde yapılır.
import { add, money, parseMoney, toDecimalString } from '@accrora/core';

const DECIMAL = /^\d+(\.\d+)?$/;

/** Borç/alacak kutularından imzalı tutar metni (borç pozitif, alacak negatif). Geçersizse null. */
export function signedAmount(debit: string, credit: string): string | null {
  const d = debit.trim().replace(',', '.');
  const c = credit.trim().replace(',', '.');
  if ((d === '') === (c === '')) return null;
  const value = d || c;
  if (!DECIMAL.test(value)) return null;
  return d ? value : `-${value}`;
}

/** İmzalı tutarı borç/alacak sütunlarına ayırır. */
export function splitAmount(amount: string): { debit: string; credit: string } {
  return amount.startsWith('-') ? { debit: '', credit: amount.slice(1) } : { debit: amount, credit: '' };
}

/** Satır toplamı (fark). Ayrıştırılamayan satır varsa null. */
export function difference(amounts: readonly string[], currency: string): string | null {
  try {
    const total = amounts.reduce((sum, a) => add(sum, parseMoney(a, currency)), money(0n, currency));
    return toDecimalString(total);
  } catch {
    return null;
  }
}
