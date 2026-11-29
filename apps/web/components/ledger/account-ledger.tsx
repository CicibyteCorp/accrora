'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { AccountLedger } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { splitAmount } from '../../lib/amount.ts';
import { PageHead, TableScroll } from '../app/ui.tsx';
import { Amount, errorText } from './common.tsx';

export function AccountLedgerScreen({ locale, id, accountId }: { locale: Locale; id: string; accountId: string }) {
  const [data, setData] = useState<AccountLedger | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.accountLedger(id, accountId).then(setData, (e: unknown) => setError(errorText(locale, e)));
  }, [id, accountId, locale]);
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p>{t(locale, 'common.loading')}</p>;
  return (
    <div className="stack wide">
      <PageHead
        title={<>{data.account.code} {data.account.name}</>}
        meta={<p className="za-meta">{t(locale, 'ledger.account.statement')} · {t(locale, `ledger.normal.${data.account.normalBalance}`)}</p>}
      />
      <TableScroll label={t(locale, 'ledger.account.statement')}>
        <table>
          <thead>
            <tr>
              <th>{t(locale, 'ledger.journal.date')}</th><th>{t(locale, 'ledger.journal.number')}</th>
              <th>{t(locale, 'ledger.journal.description')}</th><th className="za-num">{t(locale, 'ledger.entry.debit')}</th>
              <th className="za-num">{t(locale, 'ledger.entry.credit')}</th><th className="za-num">{t(locale, 'ledger.account.balance')}</th>
            </tr>
          </thead>
          <tbody>
            {data.lines.map((l, i) => {
              const { debit, credit } = splitAmount(l.amount);
              return (
                <tr key={`${l.entryId}-${i}`}>
                  <td>{l.date}</td>
                  <td><Link href={`/${locale}/organizations/${id}/journal/${l.entryId}`}>{l.entryNumber}</Link></td>
                  <td>{l.description}</td>
                  <td><Amount locale={locale} value={debit} /></td><td><Amount locale={locale} value={credit} /></td><td><Amount locale={locale} value={l.balance} /></td>
                </tr>
              );
            })}
          </tbody>
          <tfoot><tr><th colSpan={5}>{t(locale, 'ledger.account.balance')}</th><th><Amount locale={locale} value={data.balance} /></th></tr></tfoot>
        </table>
      </TableScroll>
    </div>
  );
}
