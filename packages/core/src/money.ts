// Money is held as an integer count of the currency's smallest unit.
// Rounding happens only in divideRounded (A4: the one place; formatting never rounds).

import { ISO_4217_EXPONENTS as EXPONENTS } from './currencies.ts';

/** Çekirdeğin tanıdığı para birimleri (alfabetik). API sözleşmesi ve veritabanı kısıtı bu listeden üretilir. */
export const supportedCurrencies: readonly string[] = Object.freeze([...EXPONENTS.keys()].sort());

export function isSupportedCurrency(code: string): boolean {
  return EXPONENTS.has(code);
}

/** Para biriminin ondalık basamak sayısı; bilinmeyen para birimi hata verir. */
export function currencyExponent(code: string): number {
  return exponentOf(code);
}

export type Money = Readonly<{ minor: bigint; currency: string }>;

export type RoundingMode = 'half-even' | 'half-up';

export type MoneyErrorCode =
  | 'UNKNOWN_CURRENCY'
  | 'INVALID_AMOUNT'
  | 'TOO_PRECISE'
  | 'CURRENCY_MISMATCH'
  | 'INVALID_WEIGHTS'
  | 'OUT_OF_RANGE';

export class MoneyError extends Error {
  readonly code: MoneyErrorCode;

  constructor(code: MoneyErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'MoneyError';
    this.code = code;
  }
}

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

function exponentOf(currency: string): number {
  const exponent = EXPONENTS.get(currency);
  if (exponent === undefined) throw new MoneyError('UNKNOWN_CURRENCY', currency);
  return exponent;
}

function splitDecimal(text: string) {
  const match = DECIMAL.exec(text);
  if (!match) throw new MoneyError('INVALID_AMOUNT', JSON.stringify(text));
  const [, sign = '', whole = '', fraction = ''] = match;
  return { negative: sign === '-', whole, fraction };
}

export function money(minor: bigint, currency: string): Money {
  exponentOf(currency);
  return Object.freeze({ minor, currency });
}

/** Saklanan tutarın sınırı: veritabanındaki `bigint` (işaretli 64 bit) en küçük birim. Toplamlar bu sınırla kısıtlı değildir. */
export const MAX_STORED_MINOR = 9223372036854775807n;
export const MIN_STORED_MINOR = -9223372036854775808n;

export function parseMoney(text: string, currency: string): Money {
  const exponent = exponentOf(currency);
  const { negative, whole, fraction } = splitDecimal(text);
  if (fraction.length > exponent) {
    throw new MoneyError('TOO_PRECISE', `${text} ${currency} allows ${exponent} decimals`);
  }
  const units = BigInt(whole + fraction.padEnd(exponent, '0'));
  const minor = negative ? -units : units;
  if (minor > MAX_STORED_MINOR || minor < MIN_STORED_MINOR) {
    throw new MoneyError('OUT_OF_RANGE', `${text} ${currency} does not fit 64-bit minor units`);
  }
  return money(minor, currency);
}

export function toDecimalString({ minor, currency }: Money): string {
  const exponent = exponentOf(currency);
  const sign = minor < 0n ? '-' : '';
  const digits = (minor < 0n ? -minor : minor).toString().padStart(exponent + 1, '0');
  if (exponent === 0) return sign + digits;
  return `${sign}${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
}

export function add(left: Money, right: Money): Money {
  if (left.currency !== right.currency) {
    throw new MoneyError('CURRENCY_MISMATCH', `${left.currency} and ${right.currency}`);
  }
  return money(left.minor + right.minor, left.currency);
}

/** Tam sayı bölmesini yuvarlar (pozitif payda). 'half-up' sıfırdan uzağa, 'half-even' bankacı yuvarlaması. Tek yuvarlama noktası (A4). */
export function divideRounded(numerator: bigint, denominator: bigint, mode: RoundingMode): bigint {
  const sign = numerator < 0n ? -1n : 1n;
  const magnitude = numerator * sign;
  const quotient = magnitude / denominator;
  const twice = (magnitude % denominator) * 2n;
  const roundUp =
    twice > denominator ||
    (twice === denominator && (mode === 'half-up' || quotient % 2n === 1n));
  return sign * (roundUp ? quotient + 1n : quotient);
}

export function multiply(value: Money, factor: string, mode: RoundingMode): Money {
  const { negative, whole, fraction } = splitDecimal(factor);
  const scaled = BigInt(whole + fraction) * (negative ? -1n : 1n);
  const denominator = 10n ** BigInt(fraction.length);
  return money(divideRounded(value.minor * scaled, denominator, mode), value.currency);
}

/** Splits an amount by weight. Leftover units go one each to the earliest weighted parts. */
export function allocate(value: Money, weights: readonly bigint[]): Money[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0n);
  if (total <= 0n || weights.some((weight) => weight < 0n)) {
    throw new MoneyError('INVALID_WEIGHTS', `[${weights.join(', ')}]`);
  }
  const shares = weights.map((weight) => (value.minor * weight) / total);
  let leftover = value.minor - shares.reduce((sum, share) => sum + share, 0n);
  const step = leftover < 0n ? -1n : 1n;
  return shares.map((share, index) => {
    if (leftover === 0n || weights[index] === 0n) return money(share, value.currency);
    leftover -= step;
    return money(share + step, value.currency);
  });
}
