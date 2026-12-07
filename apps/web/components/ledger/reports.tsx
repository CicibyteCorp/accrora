'use client';
import { useCallback, useEffect, useState } from 'react';
import type { BalanceSheet, GeneralLedger, IncomeStatement, TrialBalance } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { splitAmount } from '../../lib/amount.ts';
import { reportCards } from '../../lib/app/cards.ts';
import { formatAmount } from '../../lib/app/format.ts';
import { PageHead, SummaryCards, TableScroll } from '../app/ui.tsx';
import { Amount, errorText, today } from './common.tsx';
import { TaxSummaryBody } from './tax-rates.tsx';
import { UnrealizedFxBody } from './fx-report.tsx';

type Tab = 'trial-balance' | 'income-statement' | 'balance-sheet' | 'general-ledger' | 'tax' | 'fx';
const tabs: [Tab, 'report.trialBalance' | 'report.incomeStatement' | 'report.balanceSheet' | 'report.generalLedger' | 'tax.summary.tab' | 'fx.unrealized.tab'][] = [
  ['income-statement', 'report.incomeStatement'], ['balance-sheet', 'report.balanceSheet'],
  ['trial-balance', 'report.trialBalance'], ['general-ledger', 'report.generalLedger'], ['tax', 'tax.summary.tab'], ['fx', 'fx.unrealized.tab'],
];

function Rows({ locale, rows }: { locale: Locale; rows: { code: string | null; name: string; amount: string; archived: boolean; computed?: string | null }[] }) {
  return (
    <>
      {rows.map((r, i) => (
        <tr key={`${r.code}-${i}`}>
          <td>{r.code ?? ''}</td>
          <td>{r.computed === 'retained_earnings' ? t(locale, 'report.retained') : r.computed === 'current_earnings' ? t(locale, 'report.current') : r.name}
            {r.archived && <span className="muted"> ({t(locale, 'report.archived')})</span>}</td>
          <td><Amount locale={locale} value={r.amount} /></td>
        </tr>
      ))}
    </>
  );
}

export function ReportsScreen({ locale, id, initialTab, initialFrom, initialTo, initialAsOf }: {
  locale: Locale; id: string; initialTab?: 'tax' | 'fx' | undefined; initialFrom?: string | undefined; initialTo?: string | undefined; initialAsOf?: string | undefined;
}) {
  const [tab, setTab] = useState<Tab>(initialTab ?? 'income-statement');
  const [asOf, setAsOf] = useState(() => initialAsOf ?? today());
  const [from, setFrom] = useState(() => initialFrom ?? `${today().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(() => initialTo ?? today());
  const [data, setData] = useState<TrialBalance | IncomeStatement | BalanceSheet | GeneralLedger | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ranged = tab === 'income-statement' || tab === 'general-ledger' || tab === 'tax';
  const query = ranged ? `from=${from}&to=${to}` : `asOf=${asOf}`;

  const load = useCallback(async () => {
    setError(null);
    setData(null);
    if (tab === 'tax' || tab === 'fx') return;
    try {
      if (tab === 'trial-balance') setData(await api.trialBalance(id, asOf));
      if (tab === 'balance-sheet') setData(await api.balanceSheet(id, asOf));
      if (tab === 'income-statement') setData(await api.incomeStatement(id, from, to));
      if (tab === 'general-ledger') setData(await api.generalLedger(id, from, to));
    } catch (e) { setError(errorText(locale, e)); }
  }, [tab, id, asOf, from, to, locale]);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'report.title')} />
      <div className="subnav" role="tablist">
        {tabs.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'button primary' : 'button'} type="button"
            onClick={() => setTab(key)} data-testid={`tab-${key}`}>{t(locale, label)}</button>
        ))}
      </div>
      <div className="inline">
        {ranged ? (
          <>
            <label>{t(locale, 'report.from')}<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="report-from" /></label>
            <label>{t(locale, 'report.to')}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} data-testid="report-to" /></label>
          </>
        ) : (
          <label>{t(locale, 'report.asOf')}<input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} data-testid="report-asof" /></label>
        )}
        {tab !== 'fx' && <a className="button" href={api.reportCsvUrl(id, tab === 'tax' ? 'tax-summary' : tab, query)} download data-testid="report-csv">{t(locale, 'report.csv')}</a>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {data && tab !== 'tax' && tab !== 'fx' && <SummaryCards locale={locale} cards={reportCards(tab, data)} />}
      <div className="card za-report" data-testid="report-body">
        {tab === 'tax' && <TaxSummaryBody locale={locale} id={id} from={from} to={to} />}
        {tab === 'fx' && <UnrealizedFxBody locale={locale} id={id} asOf={asOf} />}
        {data && tab === 'income-statement' && 'netIncome' in data && (
          <TableScroll label={t(locale, 'report.incomeStatement')}>
          <table>
            <tbody>
              <tr><th colSpan={3}>{t(locale, 'report.income')}</th></tr>
              <Rows locale={locale} rows={data.income} />
              <tr><th colSpan={2}>{t(locale, 'report.total')}</th><th><Amount locale={locale} value={data.totalIncome} /></th></tr>
              <tr><th colSpan={3}>{t(locale, 'report.expenses')}</th></tr>
              <Rows locale={locale} rows={data.expenses} />
              <tr><th colSpan={2}>{t(locale, 'report.total')}</th><th><Amount locale={locale} value={data.totalExpenses} /></th></tr>
            </tbody>
            <tfoot><tr><th colSpan={2}>{t(locale, 'report.netIncome')}</th><th data-testid="net-income"><Amount locale={locale} value={data.netIncome} /></th></tr></tfoot>
          </table>
          </TableScroll>
        )}
        {data && tab === 'balance-sheet' && 'totalAssets' in data && (
          <>
            {!data.balanced && <p className="error" role="alert" data-testid="unbalanced">{t(locale, 'report.unbalanced', { amount: formatAmount(locale, data.difference) })}</p>}
            <p className="muted">{t(locale, 'report.fiscalYearStart', { date: data.fiscalYearStart })}</p>
            <TableScroll label={t(locale, 'report.balanceSheet')}>
            <table>
              <tbody>
                <tr><th colSpan={3}>{t(locale, 'report.assets')}</th></tr>
                <Rows locale={locale} rows={data.assets} />
                <tr><th colSpan={2}>{t(locale, 'report.total')}</th><th data-testid="total-assets"><Amount locale={locale} value={data.totalAssets} /></th></tr>
                <tr><th colSpan={3}>{t(locale, 'report.liabilities')}</th></tr>
                <Rows locale={locale} rows={data.liabilities} />
                <tr><th colSpan={2}>{t(locale, 'report.total')}</th><th><Amount locale={locale} value={data.totalLiabilities} /></th></tr>
                <tr><th colSpan={3}>{t(locale, 'report.equity')}</th></tr>
                <Rows locale={locale} rows={data.equity} />
                <tr><th colSpan={2}>{t(locale, 'report.total')}</th><th><Amount locale={locale} value={data.totalEquity} /></th></tr>
              </tbody>
            </table>
            </TableScroll>
          </>
        )}
        {data && tab === 'trial-balance' && 'totalDebit' in data && (
          <>
            {!data.balanced && <p className="error" role="alert">{t(locale, 'report.trialUnbalanced')}</p>}
            <TableScroll label={t(locale, 'report.trialBalance')}>
            <table>
              <thead><tr><th>{t(locale, 'ledger.account.code')}</th><th>{t(locale, 'ledger.account.name')}</th><th className="za-num">{t(locale, 'ledger.entry.debit')}</th><th className="za-num">{t(locale, 'ledger.entry.credit')}</th></tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.accountId}><td>{r.code}</td><td>{r.name}{r.archived && <span className="muted"> ({t(locale, 'report.archived')})</span>}</td><td><Amount locale={locale} value={r.debit} /></td><td><Amount locale={locale} value={r.credit} /></td></tr>
                ))}
              </tbody>
              <tfoot><tr><th colSpan={2}>{t(locale, 'report.total')}</th><th><Amount locale={locale} value={data.totalDebit} /></th><th><Amount locale={locale} value={data.totalCredit} /></th></tr></tfoot>
            </table>
            </TableScroll>
          </>
        )}
        {data && tab === 'general-ledger' && 'accounts' in data && data.accounts.map((a) => (
          <TableScroll key={a.accountId} label={`${a.code} ${a.name}`}>
          <table>
            <thead><tr><th colSpan={5}>{a.code} {a.name}{a.archived && <span className="muted"> ({t(locale, 'report.archived')})</span>}</th></tr></thead>
            <tbody>
              <tr><td colSpan={4}>{t(locale, 'report.opening')}</td><td><Amount locale={locale} value={a.opening} /></td></tr>
              {a.lines.map((l, i) => {
                const { debit, credit } = splitAmount(l.amount);
                return <tr key={i}><td>{l.date}</td><td>{l.description}</td><td><Amount locale={locale} value={debit} /></td><td><Amount locale={locale} value={credit} /></td><td><Amount locale={locale} value={l.balance} /></td></tr>;
              })}
              <tr><th colSpan={4}>{t(locale, 'report.closing')}</th><th><Amount locale={locale} value={a.closing} /></th></tr>
            </tbody>
          </table>
          </TableScroll>
        ))}
      </div>
    </div>
  );
}
