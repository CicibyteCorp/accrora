// Raporlar yalnız defterden (kesinleşmiş kayıtlar). Beklenen değerler aşağıda elle hesaplandı.
//
// Defter (USD, mali yıl Ocak'ta başlar):
//   2025-03-01 açılış      banka 1010  +10000.00 / açılış özkaynağı 3900 -10000.00
//   2025-06-10 gelir       kasa 1000    +2000.00 / satış 4000 -2000.00
//   2025-07-15 gider       yazılım 6000  +300.00 / banka -300.00
//   2026-01-10 gelir       banka        +5000.00 / satış -5000.00
//   2026-01-20 gider       diğer 6900     +10.00 / kasa -10.00     (sonra 6900 arşivlenir)
//   2026-02-05 gider       bulut 6050   +1200.50 / kredi kartı 2100 -1200.50
//   2026-02-20 gider       yazılım        +99.99 / banka -99.99
//   2026-03-01 gider       yazılım        +50.00 / banka -50.00   → 2026-03-02 iptal (ters kayıt)
//   taslak (kesinleşmemiş) yazılım +777.00 / banka -777.00         → hiçbir raporda yok
//
// 2025 net kâr = 2000.00 - 300.00 = 1700.00
// 2026 net kâr = 5000.00 - (10.00 + 1200.50 + 99.99 + 50.00 - 50.00) = 5000.00 - 1310.49 = 3689.51
// 2026-12-31 bilanço: kasa 1990.00, banka 10000 - 300 + 5000 - 99.99 - 50 + 50 = 14600.01 → varlık 16590.01
//                     kredi kartı 1200.50; açılış özkaynağı 10000.00, geçmiş yıllar kârı 1700.00, dönem kârı 3689.51
//                     → kaynaklar 1200.50 + 15389.51 = 16590.01 (dengede)
// 2026-12-31 mizan: borç 1990.00 + 14600.01 + 399.99 + 1200.50 + 10.00 = 18200.50
//                   alacak 1200.50 + 10000.00 + 7000.00 = 18200.50
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, BalanceSheet, GeneralLedger, IncomeStatement, LedgerDocument, TrialBalance } from '@accrora/api-client/contract';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, Session, signUp, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let outsider: Session;
let org: string;
const acc: Record<string, string> = {};
const base = () => `/v1/organizations/${org}`;
const report = async (name: string, query: string) => {
  const r = await owner.get(`${base()}/reports/${name}?${query}`);
  assert.equal(r.statusCode, 200, r.body);
  return r.json();
};

async function doc(kind: 'expense' | 'income', date: string, amount: string, category: string, payment: string, post = true) {
  const r = await owner.post(`${base()}/documents`, { kind, date, amount, categoryAccountId: acc[category], paymentAccountId: acc[payment], post });
  assert.equal(r.statusCode, 201, r.body);
  return LedgerDocument.parse(r.json());
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@reports.test');
  outsider = await signUp(t, 'outsider@reports.test');
  org = (await owner.post('/v1/organizations', { displayName: 'Reports Co', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id;
  for (const a of Account.array().parse((await owner.post(`${base()}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json())) acc[a.code] = a.id;
  const opening = await owner.post(`${base()}/journal-entries`, { date: '2025-03-01', entryType: 'opening', post: true, description: 'Opening',
    lines: [{ accountId: acc['1010'], amount: '10000.00' }, { accountId: acc['3900'], amount: '-10000.00' }] });
  assert.equal(opening.statusCode, 201, opening.body);
  await doc('income', '2025-06-10', '2000.00', '4000', '1000');
  await doc('expense', '2025-07-15', '300.00', '6000', '1010');
  await doc('income', '2026-01-10', '5000.00', '4000', '1010');
  await doc('expense', '2026-01-20', '10.00', '6900', '1000');
  await doc('expense', '2026-02-05', '1200.50', '6050', '2100');
  await doc('expense', '2026-02-20', '99.99', '6000', '1010');
  const toVoid = await doc('expense', '2026-03-01', '50.00', '6000', '1010');
  assert.equal((await owner.post(`${base()}/documents/${toVoid.id}/void`, { date: '2026-03-02' })).statusCode, 200);
  await doc('expense', '2026-03-05', '777.00', '6000', '1010', false); // taslak
  assert.equal((await owner.post(`${base()}/accounts/${acc['6900']}/archive`)).statusCode, 200);
});

after(async () => {
  await t?.close();
  await db?.close();
});

const byCode = (rows: { code: string | null }[]) => Object.fromEntries(rows.map((r) => [r.code, r]));

describe('trial balance', () => {
  test('balances as of 2026-12-31 match the hand computation and debits equal credits', async () => {
    const tb = TrialBalance.parse(await report('trial-balance', 'asOf=2026-12-31'));
    const rows = byCode(tb.rows) as Record<string, { debit: string; credit: string; archived: boolean }>;
    assert.deepEqual(Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, [v.debit, v.credit]])), {
      '1000': ['1990.00', '0.00'], '1010': ['14600.01', '0.00'], '2100': ['0.00', '1200.50'], '3900': ['0.00', '10000.00'],
      '4000': ['0.00', '7000.00'], '6000': ['399.99', '0.00'], '6050': ['1200.50', '0.00'], '6900': ['10.00', '0.00'],
    });
    assert.equal(tb.totalDebit, '18200.50');
    assert.equal(tb.totalCredit, '18200.50');
    assert.equal(tb.balanced, true);
    assert.equal(rows['6900']!.archived, true, 'archived account with a balance is shown (K36)');
  });

  test('as of 2025-12-31 only 2025 is included', async () => {
    const tb = TrialBalance.parse(await report('trial-balance', 'asOf=2025-12-31'));
    assert.equal(tb.totalDebit, '12000.00'); // kasa 2000 + banka 9700 + yazılım 300
    assert.equal(tb.totalCredit, '12000.00'); // açılış 10000 + satış 2000
  });
});

describe('income statement (A14: profit is computed)', () => {
  test('2026 income, expenses and net profit', async () => {
    const is = IncomeStatement.parse(await report('income-statement', 'from=2026-01-01&to=2026-12-31'));
    assert.deepEqual(is.income.map((r) => [r.code, r.amount]), [['4000', '5000.00']]);
    assert.deepEqual(is.expenses.map((r) => [r.code, r.amount]), [['6000', '99.99'], ['6050', '1200.50'], ['6900', '10.00']]);
    assert.equal(is.totalIncome, '5000.00');
    assert.equal(is.totalExpenses, '1310.49');
    assert.equal(is.netIncome, '3689.51');
  });

  test('2025 net profit', async () => {
    const is = IncomeStatement.parse(await report('income-statement', 'from=2025-01-01&to=2025-12-31'));
    assert.equal(is.netIncome, '1700.00');
  });

  test('a reversed expense nets to zero within the period that contains both', async () => {
    const is = IncomeStatement.parse(await report('income-statement', 'from=2026-03-01&to=2026-03-31'));
    assert.deepEqual(is.expenses.map((r) => [r.code, r.amount]), [['6000', '0.00']]);
    assert.equal(is.netIncome, '0.00');
  });
});

describe('balance sheet (A14, A15)', () => {
  test('2026-12-31: prior years go to retained earnings, the current year is computed, and it balances', async () => {
    const bs = BalanceSheet.parse(await report('balance-sheet', 'asOf=2026-12-31'));
    assert.deepEqual(bs.assets.map((r) => [r.code, r.amount]), [['1000', '1990.00'], ['1010', '14600.01']]);
    assert.deepEqual(bs.liabilities.map((r) => [r.code, r.amount]), [['2100', '1200.50']]);
    assert.deepEqual(bs.equity.map((r) => [r.code ?? r.computed, r.amount]), [
      ['3900', '10000.00'], ['retained_earnings', '1700.00'], ['current_earnings', '3689.51'],
    ]);
    assert.equal(bs.totalAssets, '16590.01');
    assert.equal(bs.totalLiabilities, '1200.50');
    assert.equal(bs.totalEquity, '15389.51');
    assert.equal(bs.balanced, true);
    assert.equal(bs.difference, '0.00');
    assert.equal(bs.fiscalYearStart, '2026-01-01');
  });

  test('2025-12-31: no prior years yet', async () => {
    const bs = BalanceSheet.parse(await report('balance-sheet', 'asOf=2025-12-31'));
    assert.equal(bs.totalAssets, '11700.00');
    assert.deepEqual(bs.equity.map((r) => [r.code ?? r.computed, r.amount]), [
      ['3900', '10000.00'], ['retained_earnings', '0.00'], ['current_earnings', '1700.00'],
    ]);
    assert.equal(bs.balanced, true);
  });

  test('the fiscal year start decides what is current and what is retained', async (t2) => {
    t2.after(async () => { await owner.patch(`${base()}/ledger/settings`, { fiscalYearStartMonth: 1 }); });
    assert.equal((await owner.patch(`${base()}/ledger/settings`, { fiscalYearStartMonth: 4 })).statusCode, 200);
    // Mali yıl 2026-04-01'de başlar: 2026 Ocak–Mart kârı da geçmiş yıllara girer.
    const bs = BalanceSheet.parse(await report('balance-sheet', 'asOf=2026-12-31'));
    assert.equal(bs.fiscalYearStart, '2026-04-01');
    assert.deepEqual(bs.equity.map((r) => [r.code ?? r.computed, r.amount]), [
      ['3900', '10000.00'], ['retained_earnings', '5389.51'], ['current_earnings', '0.00'],
    ]);
    assert.equal(bs.balanced, true);
    // Mart ortasında: mali yıl 2025-04-01 → 2025 Haziran ve Temmuz cari yılda.
    const march = BalanceSheet.parse(await report('balance-sheet', 'asOf=2026-03-15'));
    assert.equal(march.fiscalYearStart, '2025-04-01');
    assert.deepEqual(march.equity.map((r) => [r.code ?? r.computed, r.amount]), [
      ['3900', '10000.00'], ['retained_earnings', '0.00'], ['current_earnings', '5389.51'],
    ]);
  });

  test('A15 an unbalanced ledger is reported as an error, not hidden', async () => {
    // Bozulmayı yalnız bu geçici test veritabanında tablo sahibi tetikleyicileri kapatarak taklit ediyoruz.
    const iso = await createTestDatabase();
    try {
      const app2 = await createTestApp(iso);
      const s = await signUp(app2, 'a15@reports.test');
      const o = (await s.post('/v1/organizations', { displayName: 'Broken', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id;
      const accounts = Account.array().parse((await s.post(`/v1/organizations/${o}/accounts/apply-template`, { templateKey: 'simple', confirm: true })).json());
      const cash = accounts.find((a) => a.code === '1000')!.id;
      const sales = accounts.find((a) => a.code === '4000')!.id;
      const e = await s.post(`/v1/organizations/${o}/journal-entries`, { date: '2026-05-01', post: true, lines: [{ accountId: cash, amount: '10.00' }, { accountId: sales, amount: '-10.00' }] });
      await iso.owner.query('alter table journal_line disable trigger user');
      await iso.owner.query(`update journal_line set amount_minor = 1500 where entry_id = $1 and amount_minor > 0`, [e.json().id]);
      await iso.owner.query('alter table journal_line enable trigger user');
      const bs = BalanceSheet.parse((await s.get(`/v1/organizations/${o}/reports/balance-sheet?asOf=2026-12-31`)).json());
      assert.equal(bs.balanced, false);
      assert.equal(bs.difference, '5.00');
      const tb = TrialBalance.parse((await s.get(`/v1/organizations/${o}/reports/trial-balance?asOf=2026-12-31`)).json());
      assert.equal(tb.balanced, false);
      const csv = await s.get(`/v1/organizations/${o}/reports/balance-sheet?asOf=2026-12-31&format=csv`);
      assert.match(csv.body, /UNBALANCED/);
      await app2.close();
    } finally {
      await iso.close();
    }
  });
});

describe('general ledger', () => {
  test('opening balance, period lines with running balance, closing balance', async () => {
    const gl = GeneralLedger.parse(await report('general-ledger', `from=2026-02-01&to=2026-03-31&accountId=${acc['1010']}`));
    assert.equal(gl.accounts.length, 1);
    const bank = gl.accounts[0]!;
    assert.equal(bank.opening, '14700.00');
    assert.deepEqual(bank.lines.map((l) => [l.date, l.amount, l.balance]), [
      ['2026-02-20', '-99.99', '14600.01'], ['2026-03-01', '-50.00', '14550.01'], ['2026-03-02', '50.00', '14600.01'],
    ]);
    assert.equal(bank.closing, '14600.01');
  });

  test('without an account filter every account with activity or an opening balance is listed, archived ones included', async () => {
    const gl = GeneralLedger.parse(await report('general-ledger', 'from=2026-04-01&to=2026-12-31'));
    const codes = gl.accounts.map((a) => a.code);
    assert.ok(codes.includes('6900'), 'archived account with balance');
    assert.equal(gl.accounts.find((a) => a.code === '6900')!.closing, '10.00');
    assert.ok(gl.accounts.every((a) => a.lines.length === 0));
  });
});

describe('report inputs and isolation', () => {
  test('bad dates and ranges are 400', async () => {
    for (const q of ['asOf=0000-01-01', 'asOf=2026-02-30', 'asOf=']) {
      assert.equal((await owner.get(`${base()}/reports/trial-balance?${q}`)).statusCode, 400, q);
    }
    assert.equal((await owner.get(`${base()}/reports/income-statement?from=2026-12-31&to=2026-01-01`)).statusCode, 400);
    assert.equal((await owner.get(`${base()}/reports/general-ledger?from=2026-01-01&to=2026-12-31&accountId=x`)).statusCode, 400);
  });

  test('another tenant gets 404 for every report', async () => {
    for (const r of ['trial-balance?asOf=2026-12-31', 'balance-sheet?asOf=2026-12-31', 'income-statement?from=2026-01-01&to=2026-12-31', 'general-ledger?from=2026-01-01&to=2026-12-31']) {
      assert.equal((await outsider.get(`${base()}/reports/${r}`)).statusCode, 404, r);
    }
  });
});

describe('CSV export', () => {
  test('trial balance CSV is exact, quoted and safe from formula injection', async () => {
    const evil = await owner.post(`${base()}/accounts`, { code: '6999', name: '=HYPERLINK("http://x","click")', type: 'expense', subtype: 'other_expense' });
    const evilId = evil.json().id;
    await owner.post(`${base()}/journal-entries`, { date: '2026-06-01', post: true, description: '@SUM(1)',
      lines: [{ accountId: evilId, amount: '1.00' }, { accountId: acc['1000'], amount: '-1.00' }] });
    const r = await owner.get(`${base()}/reports/trial-balance?asOf=2026-12-31&format=csv`);
    assert.equal(r.statusCode, 200);
    assert.match(String(r.headers['content-type']), /^text\/csv; charset=utf-8/);
    assert.match(String(r.headers['content-disposition']), /^attachment; filename="trial-balance-2026-12-31\.csv"$/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    const lines = r.body.replace(/^﻿/, '').split('\r\n');
    assert.ok(lines.includes(`"6999","'=HYPERLINK(""http://x"",""click"")","expense","1.00","0.00"`), lines.join('\n'));
    assert.ok(lines.includes('"1000","Cash","asset","1989.00","0.00"'));
    const gl = await owner.get(`${base()}/reports/general-ledger?from=2026-06-01&to=2026-06-30&format=csv`);
    assert.ok(gl.body.includes(`"'@SUM(1)"`), 'description escaped');
    for (const cell of gl.body.split(/[\r\n,]+/)) {
      const v = cell.replace(/^"|"$/g, '');
      if (/^[=+@\t\r]/.test(v)) assert.fail(`dangerous cell ${JSON.stringify(v)}`);
      if (/^-/.test(v)) assert.match(v, /^-\d+\.\d+$/, 'only generated negative numbers start with "-"');
    }
  });

  test('a text cell starting with a minus, tab or carriage return is escaped too', async () => {
    const { csvRow } = await import('../src/csv.ts');
    assert.equal(csvRow([{ text: '-1+2' }, { text: '\tx' }, { text: '\rx' }, { text: '+1' }, { amount: '-12.50' }, { text: 'ok' }]),
      `"'-1+2","'\tx","'\rx","'+1","-12.50","ok"`);
  });

  test('formula characters after leading whitespace or a line break are escaped too', async () => {
    const { csvRow } = await import('../src/csv.ts');
    const row = csvRow([{ text: '\n=HYPERLINK("http://x")' }, { text: ' =1+1' }, { text: 'ok\r\n@SUM(A1)' }, { text: 'a\n  -2+3' }, { text: 'plain\ntext' }]);
    const cells = row.split('","').map((c) => c.replace(/^"|"$/g, ''));
    for (const cell of cells) {
      for (const line of cell.split(/\r\n|\r|\n/)) {
        assert.ok(!/^\s*[=+\-@]/.test(line), `unescaped line ${JSON.stringify(line)} in ${JSON.stringify(cell)}`);
      }
    }
    assert.ok(cells[0]!.startsWith("'"), 'a cell starting with a line break is escaped');
    assert.equal(cells[4], 'plain\ntext', 'harmless text is untouched');
  });

  test('totals beyond 64 bits are written exactly as text', async () => {
    const s = await signUp(t, 'big@reports.test');
    const o = (await s.post('/v1/organizations', { displayName: 'Big', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' })).json().id;
    const accounts = Account.array().parse((await s.post(`/v1/organizations/${o}/accounts/apply-template`, { templateKey: 'simple', confirm: true })).json());
    const cash = accounts.find((a) => a.code === '1000')!.id;
    const sales = accounts.find((a) => a.code === '4000')!.id;
    const big = '999999999999999.99';
    const lines = [...Array(100)].flatMap(() => [{ accountId: cash, amount: big }, { accountId: sales, amount: `-${big}` }]);
    assert.equal((await s.post(`/v1/organizations/${o}/journal-entries`, { date: '2026-06-01', post: true, lines })).statusCode, 201);
    const r = await s.get(`/v1/organizations/${o}/reports/trial-balance?asOf=2026-12-31&format=csv`);
    assert.ok(r.body.includes('"1000","Cash","asset","99999999999999999.00","0.00"'), r.body);
    const is = IncomeStatement.parse((await s.get(`/v1/organizations/${o}/reports/income-statement?from=2026-01-01&to=2026-12-31`)).json());
    assert.equal(is.netIncome, '99999999999999999.00');
  });
});
