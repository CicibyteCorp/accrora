'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { JournalEntrySummary } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { Amount, LedgerNav, errorText } from './common.tsx';

export function JournalList({ locale, id }: { locale: Locale; id: string }) {
  const [entries, setEntries] = useState<JournalEntrySummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.listJournalEntries(id).then(setEntries, (e: unknown) => setError(errorText(locale, e)));
  }, [id, locale]);
  return (
    <div className="stack wide">
      <LedgerNav locale={locale} id={id} />
      <h1>{t(locale, 'ledger.journal.title')}</h1>
      <Link className="button primary" href={`/${locale}/organizations/${id}/journal/new`}>{t(locale, 'ledger.journal.new')}</Link>
      {error && <p className="error" role="alert">{error}</p>}
      {entries && entries.length === 0 && <p className="muted">{t(locale, 'ledger.journal.empty')}</p>}
      {entries && entries.length > 0 && (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>{t(locale, 'ledger.journal.number')}</th><th>{t(locale, 'ledger.journal.date')}</th>
                <th>{t(locale, 'ledger.journal.description')}</th><th>{t(locale, 'ledger.journal.total')}</th>
                <th>{t(locale, 'ledger.account.status')}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td><Link href={`/${locale}/organizations/${id}/journal/${e.id}`}>{e.number ?? '—'}</Link></td>
                  <td>{e.date}</td>
                  <td>{e.description || (e.entryType === 'opening' ? t(locale, 'ledger.entry.opening') : '')}</td>
                  <td><Amount value={e.total} /> {e.currency}</td>
                  <td>{t(locale, `ledger.status.${e.status}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
