// G4 çoklu para birimi (K179–K186): istek tarafı kur kuralları. Hesap packages/core/fx.ts'dedir (tek yuvarlama yeri);
// burada yalnız istek doğrulanır ve hata kodlarına çevrilir.
import { MoneyError, convertToBase, parseExchangeRate } from '@accrora/core';
import { HttpError } from './http.ts';

export interface FxContext {
  /** Belge para birimi. */
  currency: string;
  /** Organizasyonun ana para birimi (defter). */
  base: string;
  /** Sade kur metni; ana para birimindeki belgede null. */
  rate: string | null;
}

/** Belgenin para birimi ve kuru: ana para biriminde kur yok (verilirse yalnız 1), yabancı parada zorunlu (K180). */
export function resolveFx(base: string, currency: string | undefined, rate: string | undefined): FxContext {
  const cur = currency ?? base;
  if (cur === base) {
    if (rate !== undefined && normalRate(rate) !== '1') {
      throw new HttpError(400, 'invalid_exchange_rate', 'a document in the base currency takes no exchange rate');
    }
    return { currency: cur, base, rate: null };
  }
  if (rate === undefined) throw new HttpError(400, 'exchange_rate_required', `enter the ${cur}/${base} exchange rate`);
  return { currency: cur, base, rate: normalRate(rate) };
}

export function normalRate(rate: string): string {
  try {
    return parseExchangeRate(rate);
  } catch {
    throw new HttpError(400, 'invalid_exchange_rate', 'the exchange rate must be a positive decimal');
  }
}

/** Veritabanından gelen numeric metni sade biçime çevirir ('34.5000000000' → '34.5'). */
export function rateText(value: string | null): string | null {
  return value === null ? null : parseExchangeRate(value);
}

/** Pozitif tutarı ana para birimine çevirir; yuvarlama sıfıra düşürürse reddedilir (kayıt satırı sıfır olamaz, A6). */
export function toBase(fx: FxContext, minor: bigint): bigint {
  if (fx.rate === null) return minor;
  let out: bigint;
  try {
    out = convertToBase(minor, fx.currency, fx.base, fx.rate);
  } catch (error) {
    if (error instanceof MoneyError) throw new HttpError(400, 'invalid_exchange_rate', error.message);
    throw error;
  }
  if (out <= 0n) throw new HttpError(400, 'fx_amount_too_small', 'an amount converts to zero in the base currency; check the rate');
  return out;
}

/** Vergi gibi sıfır olabilen tutar: sıfır sıfır kalır; sıfırdan büyükse çevrimi sıfıra düşmemeli. */
export function toBaseOrZero(fx: FxContext, minor: bigint): bigint {
  return minor === 0n ? 0n : toBase(fx, minor);
}
