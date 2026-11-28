import { test } from 'node:test';
import assert from 'node:assert/strict';
import { money } from '../src/money.ts';
import { JournalError, draftEntry, postEntry, reverseEntry } from '../src/journal.ts';

const code = (expected: string) => (error: unknown) =>
  error instanceof JournalError && error.code === expected;

const usd = (minor: bigint) => money(minor, 'USD');

const sale = () => ({
  id: 'je-1',
  date: '2026-11-28',
  baseCurrency: 'USD',
  lines: [
    { accountId: 'cash', amount: usd(11800n) },
    { accountId: 'revenue', amount: usd(-10000n) },
    { accountId: 'tax-payable', amount: usd(-1800n) },
  ],
});

test('accepts a balanced entry as a draft', () => {
  const entry = draftEntry(sale());
  assert.equal(entry.status, 'draft');
  assert.equal(entry.lines.length, 3);
});

test('rejects an entry with fewer than two lines', () => {
  assert.throws(() => draftEntry({ ...sale(), lines: [] }), code('TOO_FEW_LINES'));
  assert.throws(
    () => draftEntry({ ...sale(), lines: [{ accountId: 'cash', amount: usd(1n) }] }),
    code('TOO_FEW_LINES'),
  );
});

test('rejects an entry that is off by a single minor unit', () => {
  const lines = [
    { accountId: 'cash', amount: usd(100n) },
    { accountId: 'revenue', amount: usd(-99n) },
  ];
  assert.throws(() => draftEntry({ ...sale(), lines }), code('UNBALANCED'));
});

test('rejects a zero line', () => {
  const lines = [...sale().lines, { accountId: 'cash', amount: usd(0n) }];
  assert.throws(() => draftEntry({ ...sale(), lines }), code('ZERO_LINE'));
});

test('rejects a line that is not in the base currency', () => {
  const lines = [
    { accountId: 'cash', amount: money(100n, 'EUR') },
    { accountId: 'revenue', amount: usd(-100n) },
  ];
  assert.throws(() => draftEntry({ ...sale(), lines }), code('CURRENCY_MISMATCH'));
});

test('rejects a line without an account', () => {
  const lines = [
    { accountId: '', amount: usd(100n) },
    { accountId: 'revenue', amount: usd(-100n) },
  ];
  assert.throws(() => draftEntry({ ...sale(), lines }), code('MISSING_ACCOUNT'));
});

test('rejects a date that does not exist', () => {
  for (const date of ['2026-02-30', '28.11.2026', '2026-13-01', '']) {
    assert.throws(() => draftEntry({ ...sale(), date }), code('INVALID_DATE'), date);
  }
});

test('posting returns a new posted entry and leaves the draft alone', () => {
  const draft = draftEntry(sale());
  const posted = postEntry(draft);
  assert.equal(posted.status, 'posted');
  assert.equal(draft.status, 'draft');
});

test('an entry cannot be posted twice', () => {
  const posted = postEntry(draftEntry(sale()));
  assert.throws(() => postEntry(posted), code('NOT_A_DRAFT'));
});

test('posting checks the entry again', () => {
  const forged = { ...draftEntry(sale()), lines: [] };
  assert.throws(() => postEntry(forged), code('TOO_FEW_LINES'));
});

test('a posted entry cannot be changed, down to its amounts', () => {
  const posted = postEntry(draftEntry(sale()));
  const [first] = posted.lines;
  assert.ok(first);
  assert.throws(() => Object.assign(posted, { date: '2027-01-01' }), TypeError);
  assert.throws(() => (posted.lines as unknown[]).pop(), TypeError);
  assert.throws(() => Object.assign(first, { accountId: 'other' }), TypeError);
  assert.throws(() => Object.assign(first.amount, { minor: 1n }), TypeError);
});

test('later changes to the input do not reach the entry', () => {
  const input = sale();
  const entry = draftEntry(input);
  input.lines[0]!.accountId = 'other';
  input.lines.pop();
  assert.equal(entry.lines.length, 3);
  assert.equal(entry.lines[0]!.accountId, 'cash');
});

test('copies amounts that were not created frozen', () => {
  const amount = { minor: 100n, currency: 'USD' };
  const entry = draftEntry({
    ...sale(),
    lines: [
      { accountId: 'cash', amount },
      { accountId: 'revenue', amount: usd(-100n) },
    ],
  });
  amount.minor = 5n;
  assert.equal(entry.lines[0]!.amount.minor, 100n);
});

test('reversing a posted entry negates every line and links back', () => {
  const posted = postEntry(draftEntry(sale()));
  const reversal = reverseEntry(posted, { id: 'je-2', date: '2026-11-29' });
  assert.equal(reversal.status, 'draft');
  assert.equal(reversal.reversalOf, 'je-1');
  assert.deepEqual(
    reversal.lines.map((line) => [line.accountId, line.amount.minor]),
    [
      ['cash', -11800n],
      ['revenue', 10000n],
      ['tax-payable', 1800n],
    ],
  );
  assert.equal(postEntry(reversal).reversalOf, 'je-1');
});

test('only a posted entry can be reversed', () => {
  assert.throws(
    () => reverseEntry(draftEntry(sale()), { id: 'je-2', date: '2026-11-29' }),
    code('NOT_POSTED'),
  );
});

test('a reversal cannot be dated before the entry it reverses', () => {
  const posted = postEntry(draftEntry(sale()));
  assert.throws(
    () => reverseEntry(posted, { id: 'je-2', date: '2026-11-27' }),
    code('INVALID_DATE'),
  );
});

test('a reversal needs its own id', () => {
  const posted = postEntry(draftEntry(sale()));
  assert.throws(
    () => reverseEntry(posted, { id: 'je-1', date: '2026-11-29' }),
    code('DUPLICATE_ID'),
  );
});

test('entry dates must fall between 1900 and 2200', async () => {
  const { draftEntry, JournalError } = await import('../src/journal.ts');
  const { money } = await import('../src/money.ts');
  const lines = [{ accountId: 'a', amount: money(1n, 'USD') }, { accountId: 'b', amount: money(-1n, 'USD') }];
  for (const date of ['0000-01-01', '1899-12-31', '2201-01-01']) {
    assert.throws(() => draftEntry({ id: 'x', date, baseCurrency: 'USD', lines }),
      (e: unknown) => e instanceof JournalError && e.code === 'INVALID_DATE', date);
  }
  for (const date of ['1900-01-01', '2200-12-31']) assert.ok(draftEntry({ id: 'x', date, baseCurrency: 'USD', lines }));
});
