import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  accountSubtypes,
  accountTypes,
  balanceSheetTypes,
  chartTemplates,
  isValidSubtype,
  normalBalance,
} from '../src/chart.ts';

test('assets and expenses have a debit normal balance; the rest credit', () => {
  assert.equal(normalBalance('asset'), 'debit');
  assert.equal(normalBalance('expense'), 'debit');
  assert.equal(normalBalance('liability'), 'credit');
  assert.equal(normalBalance('equity'), 'credit');
  assert.equal(normalBalance('income'), 'credit');
});

test('a contra account has the opposite normal balance', () => {
  assert.equal(normalBalance('income', true), 'debit');
  assert.equal(normalBalance('asset', true), 'credit');
});

test('every type has subtypes and subtypes belong to exactly one type', () => {
  const seen = new Set<string>();
  for (const type of accountTypes) {
    assert.ok(accountSubtypes[type].length > 0, type);
    for (const subtype of accountSubtypes[type]) {
      assert.equal(seen.has(subtype), false, subtype);
      seen.add(subtype);
      assert.ok(isValidSubtype(type, subtype));
    }
  }
  assert.equal(isValidSubtype('asset', 'sales'), false);
  assert.deepEqual([...balanceSheetTypes], ['asset', 'liability', 'equity']);
});

test('templates are valid, bilingual and have unique codes', () => {
  assert.ok(Object.keys(chartTemplates).length >= 2);
  for (const [key, template] of Object.entries(chartTemplates)) {
    assert.ok(template.name.tr && template.name.en, key);
    const codes = new Set<string>();
    for (const a of template.accounts) {
      assert.ok(isValidSubtype(a.type, a.subtype), `${key}:${a.code}`);
      assert.ok(a.name.tr.trim() && a.name.en.trim(), `${key}:${a.code}`);
      assert.match(a.code, /^[0-9A-Za-z.-]{1,20}$/);
      assert.equal(codes.has(a.code), false, `${key}:${a.code} duplicated`);
      codes.add(a.code);
    }
    // Açılış bakiyeleri ve kâr hesapları her şablonda vardır.
    for (const subtype of ['opening_balance', 'retained_earnings', 'current_earnings', 'cash_bank']) {
      assert.ok(template.accounts.some((a) => a.subtype === subtype), `${key} lacks ${subtype}`);
    }
  }
});

test('templates cannot be modified at runtime', () => {
  const first = Object.values(chartTemplates)[0]!;
  assert.throws(() => { (first.accounts as unknown as unknown[]).push({}); });
});
