// Delaware yıllık franchise vergisi tahmini (K212, A55): iki yöntem yan yana, düşük olan seçilir. Kaynak: Delaware
// Division of Corporations "How to Calculate Franchise Taxes" (https://corp.delaware.gov/frtaxcalc/, 2026-12-15 UTC'de okundu):
// - Authorized Shares: 5.000 ve altı 175 USD; 5.001–10.000 250 USD; sonraki her 10.000 hisse veya kesri +85 USD.
// - Assumed Par Value Capital: varsayılan nominal = toplam brüt varlık / çıkarılmış hisse (6 basamak); nominali bundan
//   düşük hisseler varsayılan nominalle, yüksek olanlar kendi nominaliyle çarpılır; toplam 1.000.000'u aşarsa sonraki
//   milyona yuvarlanır ve milyon başına 400 USD; altındaysa oransal; en az 400 USD.
// - İki yöntemde de en çok 200.000 USD ("Large Corporate Filer" 250.000 USD, burada hesaplanmaz).
// Yalnız tahmindir: yıl içinde sermaye değişikliğinde kısmi dönem hesabı, yıllık rapor harcı (50 USD) ve tahmini
// ödemeler hesaplanmaz. Tutarlar kesin ondalık (bigint, milyonda bir dolar) ile hesaplanır, kayan nokta kullanılmaz.

export type FranchiseTaxInputCode = 'no_classes' | 'shares' | 'par' | 'issued' | 'assets';

export class FranchiseTaxInputError extends Error {
  readonly code: FranchiseTaxInputCode;
  constructor(code: FranchiseTaxInputCode) {
    super(`invalid franchise tax input: ${code}`);
    this.code = code;
  }
}

export interface FranchiseTaxInput {
  /** Yetkili hisse sınıfları: adet (tam sayı) ve hisse başına nominal (en çok 6 ondalık; 0 = nominalsiz). */
  readonly classes: readonly { readonly shares: string; readonly par: string }[];
  /** Çıkarılmış hisse (hazine hisseleri dahil); varlıkla birlikte verilirse ikinci yöntem hesaplanır. */
  readonly issuedShares?: string;
  /** Toplam brüt varlık (Form 1120 Schedule L "total assets"), USD, en çok 2 ondalık. */
  readonly grossAssets?: string;
}

export interface FranchiseTaxResult {
  readonly authorizedShares: { readonly shares: string; readonly tax: string };
  readonly assumedParValue: { readonly assumedPar: string; readonly capital: string; readonly tax: string } | null;
  /** İkinci yöntem neden yok: çıkarılmış hisse/varlık verilmedi veya nominalsiz hisse var. */
  readonly assumedParValueMissing: 'issued_and_assets' | 'no_par' | null;
  readonly lesser: 'authorized_shares' | 'assumed_par_value';
  readonly lesserTax: string;
}

const MICRO = 1_000_000n;
const MILLION_USD = 1_000_000n * MICRO;
const cents = (usd: number) => BigInt(usd) * 100n;
const MAX_TAX = cents(200_000);

function shares(value: string | undefined, code: 'shares' | 'issued'): bigint {
  if (value === undefined || !/^\d{1,15}$/.test(value.trim())) throw new FranchiseTaxInputError(code);
  return BigInt(value.trim());
}

/** Ondalık metni milyonda bir birime çevirir (en çok `dp` ondalık, eksi yok). */
function micro(value: string | undefined, dp: number, code: 'par' | 'assets'): bigint {
  const v = value?.trim() ?? '';
  const m = new RegExp(`^(\\d{1,15})(?:\\.(\\d{1,${dp}}))?$`).exec(v);
  if (!m) throw new FranchiseTaxInputError(code);
  return BigInt(m[1]!) * MICRO + BigInt((m[2] ?? '').padEnd(6, '0'));
}

/** a / b, yarısı yukarı yuvarlanır (ikisi de pozitif). */
const divRound = (a: bigint, b: bigint) => (2n * a + b) / (2n * b);
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

function show(value: bigint, dp: number): string {
  const unit = 10n ** BigInt(dp);
  const frac = (value % unit).toString().padStart(dp, '0');
  return `${value / unit}.${frac}`;
}

/** Authorized Shares yöntemi, sent cinsinden. */
function authorizedSharesTax(n: bigint): bigint {
  if (n <= 5_000n) return cents(175);
  if (n <= 10_000n) return cents(250);
  const tax = cents(250) + ceilDiv(n - 10_000n, 10_000n) * cents(85);
  return tax > MAX_TAX ? MAX_TAX : tax;
}

export function delawareFranchiseTax(input: FranchiseTaxInput): FranchiseTaxResult {
  if (!input.classes.length || input.classes.length > 20) throw new FranchiseTaxInputError('no_classes');
  const classes = input.classes.map((c) => {
    const n = shares(c.shares, 'shares');
    if (n === 0n) throw new FranchiseTaxInputError('shares');
    return { n, par: micro(c.par, 6, 'par') };
  });
  const total = classes.reduce((s, c) => s + c.n, 0n);
  const authorized = { shares: total.toString(), tax: show(authorizedSharesTax(total), 2) };

  let assumedParValue: FranchiseTaxResult['assumedParValue'] = null;
  let missing: FranchiseTaxResult['assumedParValueMissing'] = null;
  if (input.issuedShares === undefined && input.grossAssets === undefined) {
    missing = 'issued_and_assets';
  } else {
    const issued = shares(input.issuedShares, 'issued');
    if (issued === 0n || issued > total) throw new FranchiseTaxInputError('issued');
    const assets = micro(input.grossAssets, 2, 'assets');
    if (classes.some((c) => c.par === 0n)) {
      // Nominalsiz hissede Authorized Shares yöntemi her zaman daha düşüktür (kaynak sayfa).
      missing = 'no_par';
    } else {
      const assumedPar = divRound(assets, issued); // milyonda bir dolar = 6 ondalık
      const capital = classes.reduce((s, c) => s + c.n * (c.par < assumedPar ? assumedPar : c.par), 0n);
      // Vergi milyonda bir dolar cinsinden: 1.000.000 USD altı oransal (sermaye × 400 / 1.000.000), üstü sonraki milyona yuvarlanır.
      let taxMicro = capital > MILLION_USD ? ceilDiv(capital, MILLION_USD) * 400n * MICRO : divRound(capital * 400n, 1_000_000n);
      if (taxMicro < 400n * MICRO) taxMicro = 400n * MICRO;
      let tax = divRound(taxMicro, 10_000n);
      if (tax > MAX_TAX) tax = MAX_TAX;
      assumedParValue = { assumedPar: show(assumedPar, 6), capital: show(divRound(capital, 10_000n), 2), tax: show(tax, 2) };
    }
  }
  const lesser = assumedParValue && Number(assumedParValue.tax) < Number(authorized.tax) ? 'assumed_par_value' as const : 'authorized_shares' as const;
  return {
    authorizedShares: authorized,
    assumedParValue,
    assumedParValueMissing: missing,
    lesser,
    lesserTax: lesser === 'assumed_par_value' ? assumedParValue!.tax : authorized.tax,
  };
}
