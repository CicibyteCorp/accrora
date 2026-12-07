// Çoklu para birimi (G4, K179–K186, A33–A34): çevrim ve kur farkı için tek kural burada. Kur elle girilir (dış kur servisi yok);
// kesin ondalık metindir ve "belgenin 1 biriminin ana para birimindeki karşılığı"dır (1 USD = 34.5 TRY → '34.5').
// Ana tutar = tutar × kur, ana para biriminin en küçük biriminde, yarım yukarı (sıfırdan uzağa): G3 vergi kuralıyla (tax.ts) aynı
// yön; yuvarlama money.ts divideRounded'dadır (A4). Kayan nokta yoktur.
import { MoneyError, currencyExponent, divideRounded } from './money.ts';

/** Çevrim yuvarlaması: yarım yukarı, sıfırdan uzağa (K181). */
export const FX_ROUNDING = 'half-up' as const;
/** Kurun en çok tam ve kesir basamağı (veritabanında numeric(22,10)). */
export const RATE_INTEGER_DIGITS = 12;
export const RATE_FRACTION_DIGITS = 10;

const RATE = /^(\d{1,12})(?:\.(\d{1,10}))?$/;

/** Kuru doğrular ve sade biçimde döndürür ('034.50' → '34.5'). Sıfır, negatif, üslü, virgüllü veya fazla basamaklı kur reddedilir. */
export function parseExchangeRate(text: string): string {
  const m = RATE.exec(text);
  if (!m) throw new MoneyError('INVALID_AMOUNT', `exchange rate ${JSON.stringify(text)}`);
  const whole = BigInt(m[1]!).toString();
  const fraction = (m[2] ?? '').replace(/0+$/, '');
  if (whole === '0' && fraction === '') throw new MoneyError('INVALID_AMOUNT', 'exchange rate must be positive');
  return fraction ? `${whole}.${fraction}` : whole;
}

function ratio(rate: string): { num: bigint; den: bigint } {
  const normal = parseExchangeRate(rate);
  const [whole, fraction = ''] = normal.split('.');
  return { num: BigInt(whole! + fraction), den: 10n ** BigInt(fraction.length) };
}

/**
 * Belge para birimindeki tutarı (en küçük birim) ana para birimine çevirir. Ana para birimiyle aynıysa kur tam 1 olmalı.
 * minor × kur × 10^(ana basamak) / 10^(belge basamağı), yarım yukarı.
 */
export function convertToBase(minor: bigint, from: string, base: string, rate: string): bigint {
  const ef = currencyExponent(from);
  const eb = currencyExponent(base);
  if (from === base) {
    if (parseExchangeRate(rate) !== '1') throw new MoneyError('INVALID_AMOUNT', 'the base currency converts at exactly 1');
    return minor;
  }
  const { num, den } = ratio(rate);
  return divideRounded(minor * num * 10n ** BigInt(eb), den * 10n ** BigInt(ef), FX_ROUNDING);
}

/**
 * Bir uygulamanın (tahsilat/ödeme/dekont) faturadan taşıdığı ana tutar (A34). Açık bakiyeyi kapatan uygulama kalan ana tutarın
 * tamamını taşır (kontrol hesabı ana para biriminde tam sıfıra iner); kısmi uygulama payı kadar: tutar × ana toplam / toplam,
 * yarım yukarı.
 */
export function settlementBase(o: {
  amountMinor: bigint; openBeforeMinor: bigint; totalMinor: bigint; baseTotalMinor: bigint; settledBaseBeforeMinor: bigint;
}): bigint {
  if (o.amountMinor <= 0n || o.totalMinor <= 0n || o.amountMinor > o.openBeforeMinor) {
    throw new MoneyError('INVALID_AMOUNT', 'settlement amount out of range');
  }
  if (o.amountMinor === o.openBeforeMinor) return o.baseTotalMinor - o.settledBaseBeforeMinor;
  return divideRounded(o.amountMinor * o.baseTotalMinor, o.totalMinor, FX_ROUNDING);
}

/**
 * K194: kısmi uygulama (açık bakiyeyi kapatmayan) faturanın ana para birimindeki kalanının tamamını (veya fazlasını) taşırsa
 * işlem para biriminde bakiye kalır ama taşınacak ana tutar kalmaz: kalan hiçbir uygulamayla kapanamaz. Böyle uygulama
 * reddedilir; kullanıcı kalanı tek seferde uygular. Kapatan uygulama (tutar = açık bakiye) her zaman kabul edilir.
 */
export function strandsForeignBalance(o: { amountMinor: bigint; openBeforeMinor: bigint; settledMinor: bigint; remainingBaseMinor: bigint }): boolean {
  return o.amountMinor < o.openBeforeMinor && o.settledMinor >= o.remainingBaseMinor;
}

/**
 * Gerçekleşen kur farkı, şirket açısından (kazanç pozitif): tahsilatta kasaya giren ana tutar − taşınan ana tutar;
 * tedarikçi ödemesinde taşınan − kasadan çıkan.
 */
export function realizedFx(kind: 'receipt' | 'payment', paidBaseMinor: bigint, settledBaseMinor: bigint): bigint {
  return kind === 'receipt' ? paidBaseMinor - settledBaseMinor : settledBaseMinor - paidBaseMinor;
}
