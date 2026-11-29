'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { DocumentSummary } from '@accrora/api-client';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { documentCards } from '../../lib/app/cards.ts';
import { EmptyState, PageHead, StatusBadge, SummaryCards, TableScroll } from '../app/ui.tsx';
import { Amount, errorText } from './common.tsx';

export const statusLabel = (locale: Locale, status: string) =>
  t(locale, (status === 'voided' || status === 'void_pending' ? `doc.status.${status}` : `ledger.status.${status}`) as MessageKey);

export function DocumentsList({ locale, id }: { locale: Locale; id: string }) {
  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.listDocuments(id).then(setDocs, (e: unknown) => setError(errorText(locale, e))); }, [id, locale]);
  const base = `/${locale}/organizations/${id}/documents`;
  const title = t(locale, 'doc.title');
  return (
    <div className="stack wide">
      <PageHead title={title} actions={(
        <>
          <Link className="button primary" href={`${base}/new?kind=expense`} data-testid="new-expense">{t(locale, 'doc.newExpense')}</Link>
          <Link className="button" href={`${base}/new?kind=income`}>{t(locale, 'doc.newIncome')}</Link>
        </>
      )} />
      {error && <p className="error" role="alert">{error}</p>}
      {docs && <SummaryCards locale={locale} cards={documentCards(docs)} />}
      {docs && docs.length === 0 && <EmptyState icon="receipt" text={t(locale, 'doc.empty')} />}
      {docs && docs.length > 0 && (
        <TableScroll label={title}>
          <table>
            <thead><tr><th>{t(locale, 'doc.date')}</th><th>{t(locale, 'contact.kind')}</th><th>{t(locale, 'doc.description')}</th><th>{t(locale, 'doc.contact')}</th><th className="za-num">{t(locale, 'doc.amount')}</th><th>{t(locale, 'ledger.account.status')}</th></tr></thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td><Link href={`${base}/${d.id}`}>{d.date}</Link></td>
                  <td>{t(locale, `doc.kind.${d.kind}`)}</td>
                  <td>{d.description || d.reference || ''}</td>
                  <td>{d.contact?.name ?? ''}</td>
                  <td><Amount locale={locale} value={d.amount} /> {d.currency}</td>
                  <td><StatusBadge locale={locale} kind="document" status={d.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}
