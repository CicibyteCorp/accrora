import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftFromLines, emptyLine, idempotencyFor, linesPayload, problems, signedLine, totals, type DraftLine } from '../src/features/ledger/entry.ts';
import { filterAccounts, filterEntries, filterLedgerLines } from '../src/features/ledger/filters.ts';
import { en, tr } from '../src/i18n/ledger.ts';

const line = (patch: Partial<DraftLine>): DraftLine => ({ ...emptyLine('k'), accountId: 'a', ...patch });

test('signed amount: debit positive, credit negative, comma accepted, zero and bad input refused', () => {
  assert.equal(signedLine(line({ amount: '10,50' }), 'TRY'), '10.50');
  assert.equal(signedLine(line({ amount: '10.50', side: 'credit' }), 'TRY'), '-10.50');
  for (const amount of ['', '0', '0.00', '-5', '1.000,50', '1.234', 'abc']) assert.equal(signedLine(line({ amount }), 'TRY'), null, amount);
  assert.equal(signedLine(line({ amount: '1.234' }), 'KWD'), '1.234');
});

test('totals are exact for values that floating point gets wrong', () => {
  const sum = totals([line({ amount: '0.1' }), line({ amount: '0.2' }), line({ amount: '0.3', side: 'credit' })], 'TRY');
  assert.deepEqual(sum, { debit: '0.30', credit: '0.30', difference: '0.00', balanced: true });
  const big = totals([line({ amount: '900000000000000.01' }), line({ amount: '900000000000000.00', side: 'credit' })], 'TRY');
  assert.equal(big.difference, '0.01');
  assert.equal(big.balanced, false);
});

test('an unfinished line is never reported as balanced', () => {
  assert.equal(totals([line({ amount: '5' }), line({ amount: '5', side: 'credit' }), line({ amount: '' })], 'TRY').balanced, false);
  assert.equal(totals([line({ amount: '' }), line({ amount: '' })], 'TRY').balanced, false);
});

test('problems explain why a draft or a posting is blocked', () => {
  const unbalanced = problems('2026-01-31', [line({ amount: '5' }), line({ amount: '4', side: 'credit' })], 'TRY');
  assert.equal(unbalanced.draftOk, true);
  assert.equal(unbalanced.postOk, false);
  assert.equal(unbalanced.unbalanced, true);
  const missing = problems('2026-02-30', [line({ accountId: null, amount: '' })], 'TRY');
  assert.deepEqual([missing.date, missing.missingAccount, missing.badAmount, missing.tooFewLines, missing.draftOk], [true, [0], [0], true, false]);
  assert.equal(problems('2026-01-31', [line({ amount: '5' }), line({ amount: '5', side: 'credit' })], 'TRY').postOk, true);
});

test('editing a draft round-trips amounts and keeps line descriptions', () => {
  const draft = draftFromLines([
    { accountId: 'a', amount: '12.00', description: 'kira' },
    { accountId: 'b', amount: '-12.00', description: null },
  ]);
  assert.deepEqual(linesPayload(draft, 'TRY'), [
    { accountId: 'a', amount: '12.00', description: 'kira' },
    { accountId: 'b', amount: '-12.00' },
  ]);
});

test('the same request keeps its idempotency key; a changed one gets a new key', () => {
  let n = 0;
  const generate = () => `key-${++n}`;
  const first = idempotencyFor(null, { a: 1 }, generate);
  assert.equal(idempotencyFor(first, { a: 1 }, generate).key, 'key-1');
  assert.equal(idempotencyFor(first, { a: 2 }, generate).key, 'key-2');
});

test('journal filter by status, inclusive date range and text', () => {
  const entries = [
    { number: '1', description: 'İnternet', total: '10.00', status: 'posted', date: '2026-01-01' },
    { number: null, description: 'Kira', total: '99.00', status: 'draft', date: '2026-02-01' },
  ];
  const base = { query: '', status: 'all', from: '', to: '' };
  assert.equal(filterEntries(entries, base).length, 2);
  assert.equal(filterEntries(entries, { ...base, status: 'draft' })[0]?.description, 'Kira');
  assert.equal(filterEntries(entries, { ...base, from: '2026-02-01', to: '2026-02-01' }).length, 1);
  assert.equal(filterEntries(entries, { ...base, query: 'internet' }).length, 1);
});

test('accounts sort by code and hide archived unless asked; ledger lines filter', () => {
  const accounts = [{ code: '100.10', name: 'B', status: 'active' }, { code: '100.2', name: 'A', status: 'active' }, { code: '102', name: 'C', status: 'archived' }];
  assert.deepEqual(filterAccounts(accounts, '', false).map((a) => a.code), ['100.2', '100.10']);
  assert.equal(filterAccounts(accounts, 'c', true).length, 1);
  const lines = [{ entryNumber: '7', description: 'x', amount: '1.00', date: '2026-03-01' }];
  assert.equal(filterLedgerLines(lines, '7', '', '2026-02-28').length, 0);
  assert.equal(filterLedgerLines(lines, '7', '', '').length, 1);
});

test('ledger texts exist in both languages', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(tr).sort());
});
