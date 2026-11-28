'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { DocumentSummary } from '@accrora/api-client';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { Amount, LedgerNav, errorText } from './common.tsx';

export const statusLabel = (locale: Locale, status: string) =>
  t(locale, (status === 'voided' || status === 'void_pending' ? `doc.status.${status}` : `ledger.status.${status}`) as MessageKey);

export function DocumentsList({ locale, id }: { locale: Locale; id: string }) {
  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.listDocuments(id).then(setDocs, (e: unknown) => setError(errorText(locale, e))); }, [id, locale]);
  const base = `/${locale}/organizations/${id}/documents`;
  return (
    <div className="stack wide">
      <LedgerNav locale={locale} id={id} />
      <h1>{t(locale, 'doc.title')}</h1>
      <div className="actions">
        <Link className="button primary" href={`${base}/new?kind=expense`} data-testid="new-expense">{t(locale, 'doc.newExpense')}</Link>
        <Link className="button" href={`${base}/new?kind=income`}>{t(locale, 'doc.newIncome')}</Link>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {docs && docs.length === 0 && <p className="muted">{t(locale, 'doc.empty')}</p>}
      {docs && docs.length > 0 && (
        <div className="scroll">
          <table>
            <thead><tr><th>{t(locale, 'doc.date')}</th><th>{t(locale, 'contact.kind')}</th><th>{t(locale, 'doc.description')}</th><th>{t(locale, 'doc.contact')}</th><th>{t(locale, 'doc.amount')}</th><th>{t(locale, 'ledger.account.status')}</th></tr></thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td><Link href={`${base}/${d.id}`}>{d.date}</Link></td>
                  <td>{t(locale, `doc.kind.${d.kind}`)}</td>
                  <td>{d.description || d.reference || ''}</td>
                  <td>{d.contact?.name ?? ''}</td>
                  <td><Amount value={d.amount} /> {d.currency}</td>
                  <td>{statusLabel(locale, d.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
