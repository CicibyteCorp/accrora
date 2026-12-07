// Yevmiye formu ve listelerinin saf mantığı. Toplamlar packages/core'un en küçük birim (bigint) yardımcılarıyla;
// kuralları sunucu uygular, buradaki denetim yalnız kullanıcıya nedenini söylemek içindir.
import { difference, splitAmount } from '../../../../../packages/core/src/amount.ts';
import { isPositiveAmount, normalizeAmount } from '../../lib/amounts.ts';
import { isDate } from '../../lib/dates.ts';
import { isZero } from '../../lib/format.ts';

export type Side = 'debit' | 'credit';

export interface DraftLine {
  key: string;
  accountId: string | null;
  side: Side;
  amount: string;
  description: string;
}

export const emptyLine = (key: string, side: Side = 'debit'): DraftLine => ({ key, accountId: null, side, amount: '', description: '' });

export function draftFromLines(lines: readonly { accountId: string; amount: string; description: string | null }[]): DraftLine[] {
  return lines.map((line, i) => {
    const { debit, credit } = splitAmount(line.amount);
    return { key: `l${i}`, accountId: line.accountId, side: credit ? 'credit' : 'debit', amount: credit || debit, description: line.description ?? '' };
  });
}

/** API'ye gidecek imzalı tutar (borç pozitif). Geçersiz veya sıfırsa null. */
export function signedLine(line: DraftLine, currency: string): string | null {
  const value = normalizeAmount(line.amount, currency);
  if (!value || !isPositiveAmount(value)) return null;
  return line.side === 'debit' ? value : `-${value}`;
}

export interface Totals { debit: string; credit: string; difference: string; balanced: boolean }

/** Geçerli satırların toplamı; geçersiz satır varsa "dengede" sayılmaz. */
export function totals(lines: readonly DraftLine[], currency: string): Totals {
  const signed = lines.map((line) => signedLine(line, currency));
  const valid = signed.filter((a): a is string => a !== null);
  const debit = difference(valid.filter((a) => !a.startsWith('-')), currency) ?? '0';
  const credit = difference(valid.filter((a) => a.startsWith('-')).map((a) => a.slice(1)), currency) ?? '0';
  const diff = difference(valid, currency) ?? '0';
  return { debit, credit, difference: diff, balanced: valid.length === lines.length && valid.length >= 2 && isZero(diff) };
}

export interface Problems {
  date: boolean;
  /** Satır sıra numaraları (0 tabanlı). */
  missingAccount: number[];
  badAmount: number[];
  tooFewLines: boolean;
  unbalanced: boolean;
  /** Taslak kaydetmeye engel yok. */
  draftOk: boolean;
  /** Kesinleştirmeye engel yok. */
  postOk: boolean;
}

export function problems(date: string, lines: readonly DraftLine[], currency: string): Problems {
  const badDate = !isDate(date);
  const missingAccount = lines.flatMap((line, i) => (line.accountId ? [] : [i]));
  const badAmount = lines.flatMap((line, i) => (signedLine(line, currency) ? [] : [i]));
  const tooFewLines = lines.length < 2;
  const unbalanced = !isZero(totals(lines, currency).difference);
  const draftOk = !badDate && lines.length >= 1 && missingAccount.length === 0 && badAmount.length === 0;
  return { date: badDate, missingAccount, badAmount, tooFewLines, unbalanced, draftOk, postOk: draftOk && !tooFewLines && !unbalanced };
}

export function linesPayload(lines: readonly DraftLine[], currency: string) {
  return lines.map((line) => ({
    accountId: line.accountId!,
    amount: signedLine(line, currency)!,
    ...(line.description.trim() ? { description: line.description.trim() } : {}),
  }));
}

export interface IdempotencyState { fingerprint: string; key: string }

/** Aynı içerik yeniden gönderilirse aynı anahtar (çift kayıt olmaz); içerik değişirse yeni anahtar (çakışma olmaz). */
export function idempotencyFor(previous: IdempotencyState | null, body: unknown, generate: () => string): IdempotencyState {
  const fingerprint = JSON.stringify(body);
  return previous?.fingerprint === fingerprint ? previous : { fingerprint, key: generate() };
}
