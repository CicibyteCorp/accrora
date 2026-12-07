// Vergi hesabı (G3, K172–K174): tek yuvarlama kuralı burada. Oran ondalık yüzde metnidir (0–100, en çok 4 basamak),
// tutarlar en küçük birimde bigint'tir; kayan nokta yoktur. Para biriminin basamak sayısı (JPY 0, KWD 3) en küçük birimde
// zaten vardır: vergi, belgenin para biriminin en küçük biriminde hesaplanır ve yuvarlanır.
import { MoneyError } from './money.ts';

/** Yarım yukarı (sıfırdan uzağa): 0.5 birim yukarı gider. Ticari yuvarlama; ülke paketi gerekirse ayrı kural getirir (K173). */
export const TAX_ROUNDING = 'half-up' as const;
/** Satır başına: her satırın vergisi ayrı yuvarlanır, belge vergisi satırların toplamıdır (K173). */
export const TAX_ROUNDING_SCOPE = 'line' as const;

const RATE = /^(\d{1,3})(?:\.(\d{1,4}))?$/;

/** Oranı doğrular ve sade biçimde döndürür ('18.50' → '18.5', '07.25' → '7.25'). Geçersizse INVALID_AMOUNT. */
export function parseTaxRate(text: string): string {
  const m = RATE.exec(text);
  if (!m) throw new MoneyError('INVALID_AMOUNT', `tax rate ${JSON.stringify(text)}`);
  const whole = BigInt(m[1]!);
  const fraction = (m[2] ?? '').replace(/0+$/, '');
  if (whole > 100n || (whole === 100n && fraction !== '')) throw new MoneyError('INVALID_AMOUNT', `tax rate ${text} is above 100`);
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

/** Oran → (pay, payda): yüzde/100 tam sayı kesir olarak. */
function ratio(rate: string): { num: bigint; den: bigint } {
  const normal = parseTaxRate(rate);
  const [whole, fraction = ''] = normal.split('.');
  return { num: BigInt(whole! + fraction), den: 100n * 10n ** BigInt(fraction.length) };
}

/** Yarım yukarı bölme (pozitif sayılar). */
function divideHalfUp(numerator: bigint, denominator: bigint): bigint {
  const q = numerator / denominator;
  return (numerator % denominator) * 2n >= denominator ? q + 1n : q;
}

function assertBase(minor: bigint) {
  if (minor < 0n) throw new MoneyError('INVALID_AMOUNT', 'tax base must not be negative');
}

/** Hariç fiyat: vergi = net × oran, yarım yukarı. */
export function taxExclusive(netMinor: bigint, rate: string): bigint {
  assertBase(netMinor);
  const { num, den } = ratio(rate);
  return divideHalfUp(netMinor * num, den);
}

/** Satır başına vergi (K173): her satır ayrı yuvarlanır. */
export function taxForLines(netMinors: readonly bigint[], rate: string): bigint[] {
  return netMinors.map((n) => taxExclusive(n, rate));
}

/** Dahil fiyat: net = brüt / (1 + oran) yarım yukarı, vergi = brüt − net; net + vergi brüte tam eşittir. */
export function taxInclusive(grossMinor: bigint, rate: string): { net: bigint; tax: bigint } {
  assertBase(grossMinor);
  const { num, den } = ratio(rate);
  const net = divideHalfUp(grossMinor * den, den + num);
  return { net, tax: grossMinor - net };
}
