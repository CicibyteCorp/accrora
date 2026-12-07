// M5 banka ekstresi (K202, K204, A46–A49): TR/EN sayı ve tarih biçimi, belirsizlikte sorma (tahmin yok), satır parmak izi ve
// mutabakat farkı. Çatıdan bağımsızdır; tutarlar en küçük birimde bigint, kayan nokta yok.
import { currencyExponent, MAX_STORED_MINOR, MIN_STORED_MINOR } from './money.ts';

/** `dot`: 1,234.56 (EN); `comma`: 1.234,56 (TR). */
export const NUMBER_FORMATS = ['dot', 'comma'] as const;
export type NumberFormat = (typeof NUMBER_FORMATS)[number];
/** `dmy`: 07.12.2026; `mdy`: 12/07/2026; `ymd`: 2026-12-07. */
export const DATE_FORMATS = ['dmy', 'mdy', 'ymd'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

/** Öneri penceresi (gün, ±): K39 olası mükerrer penceresiyle aynı. */
export const BANK_MATCH_WINDOW_DAYS = 7;
export const BANK_MATCH_WINDOW_MAX_DAYS = 31;

const SYMBOLS = /^[₺$€£¥]|[₺$€£¥]$/u;
const SPACES = /[\s   ]/gu;

/**
 * Ekstre hücresini en küçük birime çevirir; geçersizse null. İşaret: baştaki - veya +, Unicode eksi, sondaki -, parantez.
 * Para birimi işareti veya hesabın para birimi kodu (TRY için TL de) baştan/sondan atılır; başka kod reddedilir.
 * Binlik ayırıcı biçime göre (dot: virgül, comma: nokta) ya da boşluk; gruplar üç hanedir. Kesir basamağı para biriminin
 * basamağını aşamaz (fazlası yalnız sıfırsa kabul).
 */
export function parseStatementAmount(text: string, format: NumberFormat, currency: string): bigint | null {
  let s = text.trim().replace(/−/g, '-');
  if (!s) return null;
  const codes = currency === 'TRY' ? [currency, 'TL'] : [currency];
  const code = /^([A-Za-z]{2,3})\s*(.*)$/.exec(s) ?? /^(.*?)\s*([A-Za-z]{2,3})$/.exec(s);
  if (code) {
    const [word, rest] = /^[A-Za-z]/.test(s) ? [code[1]!, code[2]!] : [code[2]!, code[1]!];
    if (!codes.includes(word.toUpperCase())) return null;
    s = rest.trim();
  }
  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith('-') || s.startsWith('+')) {
    if (negative) return null;
    negative = s.startsWith('-');
    s = s.slice(1).trim();
  } else if (s.endsWith('-')) {
    if (negative) return null;
    negative = true;
    s = s.slice(0, -1).trim();
  }
  s = s.replace(SYMBOLS, '').trim();
  if (s.startsWith('-') || s.startsWith('+') || s.startsWith('(')) return null;
  const decimal = format === 'dot' ? '.' : ',';
  const group = format === 'dot' ? ',' : '.';
  const esc = (c: string) => (c === '.' ? '\\.' : c);
  const plain = new RegExp(`^(\\d+)(?:${esc(decimal)}(\\d+))?$`);
  const grouped = new RegExp(`^(\\d{1,3}(?:${esc(group)}\\d{3})+)(?:${esc(decimal)}(\\d+))?$`);
  const spaced = new RegExp(`^(\\d{1,3}(?: \\d{3})+)(?:${esc(decimal)}(\\d+))?$`);
  const compact = s.replace(SPACES, ' ');
  const m = plain.exec(compact) ?? grouped.exec(compact) ?? spaced.exec(compact);
  if (!m) return null;
  const whole = m[1]!.replace(/[^0-9]/g, '');
  let frac = m[2] ?? '';
  const exp = currencyExponent(currency);
  if (frac.length > exp) {
    if (!/^0*$/.test(frac.slice(exp))) return null;
    frac = frac.slice(0, exp);
  }
  const minor = BigInt(whole + frac.padEnd(exp, '0'));
  const value = negative ? -minor : minor;
  if (value > MAX_STORED_MINOR || value < MIN_STORED_MINOR) return null;
  return value;
}

const TIME = /(?:\s+|T)\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

/** Ekstre tarihini YYYY-AA-GG'ye çevirir; geçersizse null. Yıl dört hane, 1900–2200; iki ayırıcı aynı olmalı. */
export function parseStatementDate(text: string, format: DateFormat): string | null {
  const s = text.trim().replace(TIME, '');
  let y: number; let mo: number; let d: number;
  if (format === 'ymd') {
    const m = /^(\d{4})([./-])(\d{1,2})\2(\d{1,2})$/.exec(s);
    if (!m) return null;
    [y, mo, d] = [Number(m[1]), Number(m[3]), Number(m[4])];
  } else {
    const m = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/.exec(s);
    if (!m) return null;
    const [a, b] = [Number(m[1]), Number(m[3])];
    [d, mo] = format === 'dmy' ? [a, b] : [b, a];
    y = Number(m[4]);
  }
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1) return null;
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > days) return null;
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export interface FormatDetection<F extends string> {
  /** Tek uyan biçim ya da uyanların hepsi aynı değeri veriyorsa ilki; aksi null. */
  selected: F | null;
  /** Bütün dolu değerleri ayrıştırabilen biçimler. */
  candidates: F[];
  /** Kullanıcı seçmeli: uyan yok ya da uyanlar en az bir değerde farklı sonuç veriyor (tahmin edilmez). */
  required: boolean;
}

function detect<F extends string, V>(values: readonly string[], formats: readonly F[], parse: (v: string, f: F) => V | null): FormatDetection<F> {
  // En çok değeri okuyabilen biçimler aday olur: hatalı bir satır biçim seçimini değiştirmez, o satır hata olarak görünür.
  // Adaylar eşitse ve en az bir değeri farklı okuyorlarsa kullanıcıya sorulur.
  const filled = values.map((v) => v.trim()).filter((v) => v !== '');
  const counts = formats.map((f) => filled.filter((v) => parse(v, f) !== null).length);
  const best = Math.max(0, ...counts);
  if (best === 0) return { selected: null, candidates: [], required: true };
  const candidates = formats.filter((_, i) => counts[i] === best);
  if (candidates.length === 1) return { selected: candidates[0]!, candidates, required: false };
  const same = filled.every((v) => {
    const first = parse(v, candidates[0]!);
    return candidates.every((f) => parse(v, f) === first);
  });
  return same ? { selected: candidates[0]!, candidates, required: false } : { selected: null, candidates, required: true };
}

export function detectNumberFormat(values: readonly string[], currency: string): FormatDetection<NumberFormat> {
  return detect(values, NUMBER_FORMATS, (v, f) => parseStatementAmount(v, f, currency));
}

export function detectDateFormat(values: readonly string[]): FormatDetection<DateFormat> {
  return detect(values, DATE_FORMATS, parseStatementDate);
}

/** Açıklama karşılaştırma biçimi: NFC, Türkçe küçük harf, boşluklar tek boşluk. */
export function normalizeDescription(text: string): string {
  return text.normalize('NFC').toLocaleLowerCase('tr').replace(/\s+/gu, ' ').trim();
}

/** Satır düzeyinde olası mükerrer anahtarı (dış kimlik yoksa): tarih + tutar + açıklama. */
export function statementFingerprint(date: string, amountMinor: bigint, description: string): string {
  return `${date}|${amountMinor.toString()}|${normalizeDescription(description)}`;
}

export interface ReconciliationInput {
  /** Ekstre kapanış bakiyesi (S), mutabakat tarihinde. */
  statementBalance: bigint;
  /** Defter bakiyesi (L): hesabın tarihe kadar kesinleşmiş satırları, hesap para biriminde. */
  ledgerBalance: bigint;
  /** Ekstre açılış bakiyesi (O): ilk içe aktarılan satırdan önceki banka bakiyesi; bilinmiyorsa null. */
  openingBalance: bigint | null;
  /** Bankada olup tarihe kadar defterle eşleşmeyen ekstre satırları toplamı (U_s). */
  unmatchedStatement: bigint;
  /** İlk ekstre satırından sonra defterde olup tarihe kadar bankaya düşmeyen satırlar toplamı (U_l). */
  outstandingLedger: bigint;
  /** İlk ekstre satırından önceki, tarihe kadar bankayla eşleşmeyen defter satırları toplamı (U_pre). */
  preStatementLedger: bigint;
}

/**
 * Fark = S − L. Açıklanamayan = S − L − U_s + U_l + U_pre − O (A49). Eşleşen çiftler iki taraftan da düşer:
 * S = O + Σ ekstre, L = Σ defter; kalan yalnız eşleşmeyenler ve açılıştır. Açılış bilinmiyorsa hesaplanmaz (tahmin yok).
 */
export function reconciliationDifference(i: ReconciliationInput): { difference: bigint; unexplained: bigint | null } {
  const difference = i.statementBalance - i.ledgerBalance;
  if (i.openingBalance === null) return { difference, unexplained: null };
  return { difference, unexplained: difference - i.unmatchedStatement + i.outstandingLedger + i.preStatementLedger - i.openingBalance };
}
