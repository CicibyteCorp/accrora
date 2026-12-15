// Uyum takvimi (K211, A51–A53). Beklenen tarihler elle hesaplandı ve takvimle denetlendi; gerçek dünya örneği:
// 2022 takvim yılı Form 1120'si 18 Nisan 2023'tü (15 Nisan cumartesi, DC Emancipation Day 16 Nisan pazar → pazartesi gözlenir).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  complianceSchedule,
  complianceSupport,
  entityTypes,
  isComplianceItemKey,
  isLegalHoliday,
  localDate,
  nextBusinessDay,
  normalizeTaxId,
  recurringDates,
  type ComplianceProfile,
} from '../src/compliance.ts';

const cicibyte: ComplianceProfile = {
  country: 'US',
  entityType: 'c_corp',
  formationJurisdiction: 'US-DE',
  formationDate: '2026-10-12',
  foreignOwned: true,
  registeredAgentRenewalDate: '2027-09-14',
  fiscalYearStartMonth: 1,
};

const due = (p: ComplianceProfile, from: string, to: string) =>
  complianceSchedule(p, { from, to }).map((i) => `${i.key} ${i.dueDate}${i.extendedDueDate ? ` ext ${i.extendedDueDate}` : ''}`);

test('A51 US legal holidays for IRS deadlines: federal holidays with observed days, plus DC Emancipation Day', () => {
  const y2027 = ['2027-01-01', '2027-01-18', '2027-02-15', '2027-04-16', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-10-11', '2027-11-11', '2027-11-25', '2027-12-24'];
  for (const d of y2027) assert.equal(isLegalHoliday(d), true, d);
  for (const d of ['2027-04-15', '2027-06-19', '2027-07-04', '2027-12-25', '2027-03-01']) assert.equal(isLegalHoliday(d), false, d);
  // 2028: 16 Nisan pazar → 17 Nisan pazartesi gözlenir.
  assert.equal(isLegalHoliday('2028-04-17'), true);
  assert.equal(nextBusinessDay('2028-04-15'), '2028-04-18');
  assert.equal(nextBusinessDay('2023-04-15'), '2023-04-18');
  assert.equal(nextBusinessDay('2027-04-15'), '2027-04-15');
  assert.equal(nextBusinessDay('2028-10-15'), '2028-10-16');
});

test('A51 Form 1120 and 5472: 15th day of the 4th month after the tax year, next business day, 7004 extension 6 months', () => {
  assert.deepEqual(due(cicibyte, '2027-04-01', '2027-04-30'), [
    'us.form-1120:2026-12-31 2027-04-15 ext 2027-10-15',
    'us.form-5472:2026-12-31 2027-04-15 ext 2027-10-15',
  ]);
  assert.deepEqual(due(cicibyte, '2028-04-01', '2028-04-30'), [
    'us.form-1120:2027-12-31 2028-04-18 ext 2028-10-16',
    'us.form-5472:2027-12-31 2028-04-18 ext 2028-10-16',
  ]);
  // Yabancı sahiplik yoksa 5472 yok.
  assert.deepEqual(due({ ...cicibyte, foreignOwned: false }, '2027-04-01', '2027-04-30'), ['us.form-1120:2026-12-31 2027-04-15 ext 2027-10-15']);
});

test('A51 fiscal years: June 30 year end before 2026 uses the 3rd month and a 7-month extension; others the 4th month', () => {
  const july = { ...cicibyte, fiscalYearStartMonth: 7, formationDate: '2020-01-01', foreignOwned: false };
  assert.deepEqual(due(july, '2026-09-01', '2026-09-30'), ['us.form-1120:2026-06-30 2026-09-15 ext 2027-04-15']);
  assert.deepEqual(due(july, '2027-10-01', '2027-10-31'), ['us.form-1120:2027-06-30 2027-10-15 ext 2028-04-18']);
  const april = { ...july, fiscalYearStartMonth: 4 };
  assert.deepEqual(due(april, '2027-07-01', '2027-07-31'), ['us.form-1120:2027-03-31 2027-07-15 ext 2028-01-18']);
});

test('A52 no deadline before the company existed: the first tax year is the one containing the formation date', () => {
  const all = due(cicibyte, '2025-01-01', '2026-12-31');
  assert.deepEqual(all, []);
  const first = complianceSchedule(cicibyte, { from: '2026-01-01', to: '2027-12-31' });
  assert.equal(first.filter((i) => i.ruleId === 'us.form-1120').length, 1);
  assert.equal(first.find((i) => i.ruleId === 'us.form-1120')?.period, '2026-12-31');
});

test('A51 Delaware annual franchise tax report: every March 1 from the year after formation, not shifted', () => {
  const items = complianceSchedule(cicibyte, { from: '2026-01-01', to: '2029-03-31' }).filter((i) => i.ruleId === 'us-de.franchise-tax');
  assert.deepEqual(items.map((i) => i.dueDate), ['2027-03-01', '2028-03-01', '2029-03-01']);
  // 2026-03-01 pazar olsa da öğe "en geç" tarihtir; kaydırılmaz (Delaware kuralı yalnız bilgi notunda).
  const old = complianceSchedule({ ...cicibyte, formationDate: '2025-05-05' }, { from: '2026-02-01', to: '2026-03-31' });
  assert.deepEqual(old.filter((i) => i.ruleId === 'us-de.franchise-tax').map((i) => i.dueDate), ['2026-03-01']);
  // Delaware dışı kuruluşta bu kural yok.
  const wy = complianceSchedule({ ...cicibyte, formationJurisdiction: 'US-WY' }, { from: '2027-01-01', to: '2027-12-31' });
  assert.equal(wy.some((i) => i.ruleId === 'us-de.franchise-tax'), false);
});

test('A51 registered agent renewal repeats yearly from the entered date; February 29 falls back to February 28', () => {
  const r = complianceSchedule(cicibyte, { from: '2027-01-01', to: '2029-12-31' }).filter((i) => i.ruleId === 'agent-renewal');
  assert.deepEqual(r.map((i) => i.key), ['agent-renewal:2027-09-14', 'agent-renewal:2028-09-14', 'agent-renewal:2029-09-14']);
  assert.deepEqual(recurringDates('2028-02-29', 'yearly', '2028-01-01', '2030-12-31'), ['2028-02-29', '2029-02-28', '2030-02-28']);
  assert.deepEqual(recurringDates('2027-10-13', 'none', '2027-01-01', '2030-12-31'), ['2027-10-13']);
  assert.deepEqual(recurringDates('2027-10-13', 'none', '2028-01-01', '2030-12-31'), []);
});

test('A52 every item carries an official source and both languages; ordering is by date then key', () => {
  const items = complianceSchedule(cicibyte, { from: '2026-01-01', to: '2028-12-31' });
  assert.ok(items.length >= 8);
  for (const i of items) {
    assert.ok(i.title.tr && i.title.en && i.note.tr && i.note.en, i.key);
    if (i.ruleId !== 'agent-renewal') assert.match(new URL(i.sourceUrl!).hostname, /(^|\.)(irs\.gov|delaware\.gov)$/, i.key);
    assert.equal(isComplianceItemKey(i.key), true, i.key);
  }
  const sorted = [...items].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key));
  assert.deepEqual(items.map((i) => i.key), sorted.map((i) => i.key));
});

test('A52 unsupported entity or country: no guessed deadlines, only the agent renewal; support says why', () => {
  assert.deepEqual(complianceSupport(cicibyte), { supported: true, reason: null });
  const llc = { ...cicibyte, entityType: 'llc' as const };
  assert.deepEqual(complianceSupport(llc), { supported: false, reason: 'entity_type' });
  assert.deepEqual(complianceSchedule(llc, { from: '2027-01-01', to: '2027-12-31' }).map((i) => i.ruleId), ['agent-renewal']);
  const tr = { ...cicibyte, country: 'TR', entityType: 'tr_ltd' as const, formationJurisdiction: 'TR', registeredAgentRenewalDate: null };
  assert.deepEqual(complianceSupport(tr), { supported: false, reason: 'country' });
  assert.deepEqual(complianceSchedule(tr, { from: '2027-01-01', to: '2027-12-31' }), []);
  assert.deepEqual(complianceSupport({ ...cicibyte, entityType: null }), { supported: false, reason: 'profile_incomplete' });
  assert.ok(entityTypes.includes('c_corp') && entityTypes.includes('tr_as'));
});

test('A52 window is bounded and the same input gives the same output', () => {
  assert.throws(() => complianceSchedule(cicibyte, { from: '2027-01-01', to: '2026-01-01' }), /window/);
  assert.throws(() => complianceSchedule(cicibyte, { from: '2000-01-01', to: '2040-01-01' }), /window/);
  assert.deepEqual(complianceSchedule(cicibyte, { from: '2026-01-01', to: '2028-12-31' }), complianceSchedule(cicibyte, { from: '2026-01-01', to: '2028-12-31' }));
});

test('A53 EIN: NN-NNNNNNN, nine digits are normalised, anything else refused; other countries are free text', () => {
  assert.equal(normalizeTaxId('US', '32-0876082'), '32-0876082');
  assert.equal(normalizeTaxId('US', '320876082'), '32-0876082');
  assert.equal(normalizeTaxId('US', ' 32-0876082 '), '32-0876082');
  for (const bad of ['32-087608', '3-20876082', 'AB-1234567', '32 0876082', '']) assert.equal(normalizeTaxId('US', bad), null, bad);
  assert.equal(normalizeTaxId('TR', '1234567890'), '1234567890');
  assert.equal(normalizeTaxId('TR', '   '), null);
});

test('local date in the company time zone', () => {
  const at = new Date('2027-03-01T03:30:00Z');
  assert.equal(localDate('America/New_York', at), '2027-02-28');
  assert.equal(localDate('Europe/Istanbul', at), '2027-03-01');
});
