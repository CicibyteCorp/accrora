'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { JournalEntry, Organization } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { splitAmount } from '../../lib/amount.ts';
import { PageHead, StatusBadge, TableScroll } from '../app/ui.tsx';
import { Amount, errorText } from './common.tsx';

export function JournalDetail({ locale, id, entryId }: { locale: Locale; id: string; entryId: string }) {
  const router = useRouter();
  const [entry, setEntry] = useState<JournalEntry | null>(null);
  const [org, setOrg] = useState<Organization | null>(null);
  const [reverseDate, setReverseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setEntry(await api.getJournalEntry(id, entryId));
      setOrg(await api.getOrganization(id));
    } catch (e) {
      setError(errorText(locale, e));
    }
  }, [id, entryId, locale]);
  useEffect(() => { void load(); }, [load]);

  async function act(fn: () => Promise<JournalEntry | { ok: true }>, after?: (r: JournalEntry | { ok: true }) => void) {
    setError(null);
    try {
      const r = await fn();
      if (after) after(r);
      else await load();
    } catch (e) {
      setError(errorText(locale, e));
    }
  }

  if (!entry) return error ? <p className="error" role="alert">{error}</p> : <p>{t(locale, 'common.loading')}</p>;
  const writer = org && ['owner', 'admin', 'accountant'].includes(org.role);
  const approver = org && ['owner', 'admin'].includes(org.role);
  const link = (target: string) => `/${locale}/organizations/${id}/journal/${target}`;

  return (
    <div className="stack wide">
      <PageHead
        title={<>{entry.number ? `#${entry.number}` : t(locale, 'ledger.status.draft')} · {entry.date}</>}
        meta={(
          <p className="za-meta">
            <StatusBadge locale={locale} kind="entry" status={entry.status} />
            <span>
              {entry.currency}
              {entry.entryType === 'opening' && ` · ${t(locale, 'ledger.entry.opening')}`}
              {entry.source && ` · ${entry.source.type} ${entry.source.id}`}
            </span>
          </p>
        )}
      />
      {entry.description && <p>{entry.description}</p>}
      {entry.reversalOf && <p>{t(locale, 'ledger.entry.reversalOf')} <Link href={link(entry.reversalOf)}>{entry.reversalOf.slice(0, 8)}</Link></p>}
      {entry.reversedBy && <p>{t(locale, 'ledger.entry.reversedBy')} <Link href={link(entry.reversedBy)}>{entry.reversedBy.slice(0, 8)}</Link></p>}
      <TableScroll label={t(locale, 'ledger.entry.account')}>
        <table>
          <thead><tr><th>{t(locale, 'ledger.entry.account')}</th><th className="za-num">{t(locale, 'ledger.entry.debit')}</th><th className="za-num">{t(locale, 'ledger.entry.credit')}</th></tr></thead>
          <tbody>
            {entry.lines.map((l) => {
              const { debit, credit } = splitAmount(l.amount);
              return (
                <tr key={l.id}>
                  <td>{l.accountCode} {l.accountName}</td>
                  <td><Amount locale={locale} value={debit} /></td><td><Amount locale={locale} value={credit} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
      {entry.status === 'posted' && <p className="muted">{t(locale, 'ledger.entry.immutable')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        {writer && entry.status === 'draft' && (
          <>
            <Link className="button" href={link(`${entryId}/edit`)} data-testid="entry-edit">{t(locale, 'ledger.entry.edit')}</Link>
            <button className="button primary" type="button" onClick={() => void act(() => api.entryAction(id, entryId, 'post'))}>{t(locale, 'ledger.entry.post')}</button>
            <button className="button" type="button" onClick={() => void act(() => api.entryAction(id, entryId, 'submit'))}>{t(locale, 'ledger.entry.submit')}</button>
            <button className="button" type="button" onClick={() => void act(() => api.deleteJournalEntry(id, entryId), () => router.push(`/${locale}/organizations/${id}/journal`))}>{t(locale, 'ledger.entry.delete')}</button>
          </>
        )}
        {approver && entry.status === 'pending_approval' && (
          <>
            <button className="button primary" type="button" onClick={() => void act(() => api.entryAction(id, entryId, 'approve'))}>{t(locale, 'ledger.entry.approve')}</button>
            <button className="button" type="button" onClick={() => void act(() => api.entryAction(id, entryId, 'reject'))}>{t(locale, 'ledger.entry.reject')}</button>
          </>
        )}
        {writer && entry.status === 'approved' && (
          <button className="button primary" type="button" onClick={() => void act(() => api.entryAction(id, entryId, 'post'))}>{t(locale, 'ledger.entry.post')}</button>
        )}
        {writer && entry.status === 'posted' && !entry.reversedBy && (
          <span className="inline">
            <label>{t(locale, 'ledger.entry.reverseDate')}<input type="date" value={reverseDate} onChange={(e) => setReverseDate(e.target.value)} /></label>
            <button className="button" type="button" onClick={() => void act(() => api.reverseJournalEntry(id, entryId, reverseDate), (r) => router.push(link((r as JournalEntry).id)))}>{t(locale, 'ledger.entry.reverse')}</button>
          </span>
        )}
      </div>
    </div>
  );
}
