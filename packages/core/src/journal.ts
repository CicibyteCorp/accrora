// Double-entry rules. Debits are positive, credits negative, in the base currency.

import { money, type Money } from './money.ts';

export type JournalLine = Readonly<{ accountId: string; amount: Money }>;

export type JournalEntry = Readonly<{
  id: string;
  date: string;
  baseCurrency: string;
  lines: readonly JournalLine[];
  status: 'draft' | 'posted';
  reversalOf?: string;
}>;

export type JournalInput = Readonly<{
  id: string;
  date: string;
  baseCurrency: string;
  lines: readonly JournalLine[];
  reversalOf?: string;
}>;

export type JournalErrorCode =
  | 'TOO_FEW_LINES'
  | 'MISSING_ACCOUNT'
  | 'ZERO_LINE'
  | 'CURRENCY_MISMATCH'
  | 'UNBALANCED'
  | 'INVALID_DATE'
  | 'NOT_A_DRAFT'
  | 'NOT_POSTED'
  | 'DUPLICATE_ID';

export class JournalError extends Error {
  readonly code: JournalErrorCode;

  constructor(code: JournalErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'JournalError';
    this.code = code;
  }
}

/** Kayıt tarihinin kabul edilen yıl aralığı (veritabanı CHECK kısıtı ve API sözleşmesiyle aynı). */
export const MIN_ENTRY_YEAR = 1900;
export const MAX_ENTRY_YEAR = 2200;

/** Gerçek bir takvim günü ve yıl aralığı içinde mi (YYYY-MM-DD). */
export function isSupportedDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const year = Number(date.slice(0, 4));
  if (year < MIN_ENTRY_YEAR || year > MAX_ENTRY_YEAR) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function assertCalendarDate(date: string): void {
  if (!isSupportedDate(date)) throw new JournalError('INVALID_DATE', JSON.stringify(date));
}

function assertValid({ date, baseCurrency, lines }: JournalInput): void {
  assertCalendarDate(date);
  if (lines.length < 2) throw new JournalError('TOO_FEW_LINES', `${lines.length}`);
  let sum = 0n;
  for (const { accountId, amount } of lines) {
    if (accountId === '') throw new JournalError('MISSING_ACCOUNT', 'empty account id');
    if (amount.currency !== baseCurrency) {
      throw new JournalError('CURRENCY_MISMATCH', `${amount.currency} in ${baseCurrency} entry`);
    }
    if (amount.minor === 0n) throw new JournalError('ZERO_LINE', accountId);
    sum += amount.minor;
  }
  if (sum !== 0n) throw new JournalError('UNBALANCED', `lines sum to ${sum}`);
}

/** Validates the input and returns a deeply frozen copy of it. */
function build(input: JournalInput, status: JournalEntry['status']): JournalEntry {
  assertValid(input);
  const lines = input.lines.map(({ accountId, amount }) =>
    Object.freeze({ accountId, amount: money(amount.minor, amount.currency) }),
  );
  const { id, date, baseCurrency, reversalOf } = input;
  return Object.freeze({
    id,
    date,
    baseCurrency,
    lines: Object.freeze(lines),
    status,
    ...(reversalOf === undefined ? {} : { reversalOf }),
  });
}

export function draftEntry(input: JournalInput): JournalEntry {
  return build(input, 'draft');
}

export function postEntry(entry: JournalEntry): JournalEntry {
  if (entry.status !== 'draft') throw new JournalError('NOT_A_DRAFT', entry.id);
  return build(entry, 'posted');
}

export function reverseEntry(
  entry: JournalEntry,
  { id, date }: Readonly<{ id: string; date: string }>,
): JournalEntry {
  if (entry.status !== 'posted') throw new JournalError('NOT_POSTED', entry.id);
  if (id === entry.id) throw new JournalError('DUPLICATE_ID', id);
  assertCalendarDate(date);
  if (date < entry.date) {
    throw new JournalError('INVALID_DATE', `${date} is before ${entry.date}`);
  }
  return draftEntry({
    id,
    date,
    baseCurrency: entry.baseCurrency,
    lines: entry.lines.map(({ accountId, amount }) => ({
      accountId,
      amount: money(-amount.minor, amount.currency),
    })),
    reversalOf: entry.id,
  });
}
