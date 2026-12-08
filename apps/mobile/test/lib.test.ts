import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countryCodes } from '../../../packages/core/src/region.ts';
import { Role } from '../../../packages/api-client/src/contract.ts';
import { can } from '../../api/src/permissions.ts';
import { normalizeAmount, isPositiveAmount } from '../src/lib/amounts.ts';
import { countryName } from '../src/lib/countries.ts';
import { addDays, fiscalYearStart, isDate, monthEnd, monthStart, periodRange, todayIn } from '../src/lib/dates.ts';
import { date, isNegative, isZero, money } from '../src/lib/format.ts';
import { canApprove, canManage, canWrite } from '../src/lib/permissions.ts';

test('amount input: one decimal separator, no grouping, currency decimals enforced', () => {
  assert.equal(normalizeAmount('1234,50', 'TRY'), '1234.50');
  assert.equal(normalizeAmount(' 0.125 ', 'KWD'), '0.125');
  for (const bad of ['1.234,50', '1,234.50', '-5', '1e3', '', 'abc', '10.125']) assert.equal(normalizeAmount(bad, 'TRY'), null, bad);
  assert.equal(normalizeAmount('10.5', 'JPY'), null);
  assert.equal(isPositiveAmount('0.00'), false);
  assert.equal(isPositiveAmount('0.01'), true);
});

test('money formatting keeps large decimal strings exact', () => {
  assert.equal(money('90071992547409.93', 'TRY', 'en'), '90,071,992,547,409.93 TRY');
  assert.equal(money('90071992547409.93', 'TRY', 'tr'), '90.071.992.547.409,93 TRY');
  assert.equal(isZero('-0.00'), true);
  assert.equal(isNegative('-0.00'), false);
  assert.equal(isNegative('-0.01'), true);
  assert.equal(date('2026-12-07', 'tr'), '7 Ara 2026');
  assert.equal(date('2026-12-07', 'en'), 'Dec 7, 2026');
});

test('dates follow the organization time zone and fiscal year', () => {
  const now = new Date('2026-12-31T22:30:00Z');
  assert.equal(todayIn('Europe/Istanbul', now), '2027-01-01');
  assert.equal(todayIn('America/New_York', now), '2026-12-31');
  assert.equal(isDate('2026-02-29'), false);
  assert.equal(isDate('2028-02-29'), true);
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(monthStart('2026-01-15', -1), '2025-12-01');
  assert.equal(monthEnd('2026-03-15', -1), '2026-02-28');
  assert.equal(fiscalYearStart('2026-03-15', 4), '2025-04-01');
  assert.deepEqual(periodRange('quarter', '2026-03-15', 4), { from: '2026-01-01', to: '2026-03-15' });
  assert.deepEqual(periodRange('year', '2026-03-15', 1), { from: '2026-01-01', to: '2026-03-15' });
});

test('every country in core has a name in both languages', () => {
  for (const code of countryCodes) {
    assert.notEqual(countryName(code, 'tr'), code, code);
    assert.notEqual(countryName(code, 'en'), code, code);
  }
});

test('UI role gates match the server permission table', () => {
  for (const role of Role.options) {
    assert.equal(canWrite(role), can(role, 'ledger.write'), `${role} write`);
    assert.equal(canApprove(role), can(role, 'ledger.approve'), `${role} approve`);
    assert.equal(canManage(role), can(role, 'members.manage'), `${role} manage`);
  }
});

test('Google sign-in errors read like the web (K209); closing the sheet shows nothing', async () => {
  const { googleErrorKey } = await import('../src/lib/google.ts');
  const { ApiError } = await import('../src/api/http.ts');
  assert.equal(googleErrorKey(new Error('x'), 'canceled'), null);
  assert.equal(googleErrorKey(new Error('x'), 'no-account'), 'm.auth.googleNoAccount');
  assert.equal(googleErrorKey(new Error('x'), 'failed'), 'auth.google.error.generic');
  assert.equal(googleErrorKey(new ApiError(0, 'network', 'x')), 'm.error.network');
  assert.equal(googleErrorKey(new ApiError(429, 'rate_limited', 'x')), 'auth.error.rateLimited');
  assert.equal(googleErrorKey(new ApiError(409, 'concurrent_change', 'x')), 'auth.google.error.busy');
  assert.equal(googleErrorKey(new ApiError(403, 'EMAIL_NOT_VERIFIED', 'x')), 'auth.google.error.unverified');
  assert.equal(googleErrorKey(new ApiError(401, 'OAUTH_LINK_ERROR', 'account not linked')), 'auth.google.error.linkRefused');
  assert.equal(googleErrorKey(new ApiError(401, 'OAUTH_LINK_ERROR', 'invalid_email')), 'auth.google.error.invalidEmail');
  assert.equal(googleErrorKey(new ApiError(401, 'INVALID_TOKEN', 'invalid token')), 'auth.google.error.generic');
});
