'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Account, LedgerSettings } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { difference, signedAmount, splitAmount } from '../../lib/amount.ts';
import { formatAmount } from '../../lib/app/format.ts';
import { PageHead, TableScroll } from '../app/ui.tsx';
import { errorText } from './common.tsx';

interface Row { accountId: string; debit: string; credit: string }
const emptyRow = (): Row => ({ accountId: '', debit: '', credit: '' });

export function JournalForm({ locale, id, entryId }: { locale: Locale; id: string; entryId?: string }) {
  const router = useRouter();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [settings, setSettings] = useState<LedgerSettings | null>(null);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [entryType, setEntryType] = useState<'standard' | 'opening'>('standard');
  const [rows, setRows] = useState<Row[]>([emptyRow(), emptyRow()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(!entryId);

  useEffect(() => {
    api.listAccounts(id).then((list) => setAccounts(list.filter((a) => a.status === 'active' && a.subtype !== 'current_earnings')), () => {});
    api.ledgerSettings(id).then(setSettings, () => {});
    if (entryId) {
      api.getJournalEntry(id, entryId).then((e) => {
        setDate(e.date);
        setDescription(e.description);
        setRows(e.lines.map((l) => ({ accountId: l.accountId, ...splitAmount(l.amount) })));
        setLoaded(e.status === 'draft');
      }, (e: unknown) => setError(errorText(locale, e)));
    }
  }, [id, entryId, locale]);

  const amounts = rows.map((r) => signedAmount(r.debit, r.credit));
  const currency = settings?.baseCurrency ?? 'USD';
  const filled = amounts.filter((a): a is string => a !== null);
  const diff = filled.length === rows.length ? difference(filled, currency) : null;

  function update(index: number, patch: Partial<Row>) {
    setRows((current) => current.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  async function save(post: boolean) {
    setError(null);
    if (amounts.some((a) => a === null) || rows.some((r) => !r.accountId)) {
      setError(t(locale, 'ledger.entry.oneSide'));
      return;
    }
    setBusy(true);
    try {
      const lines = rows.map((r, i) => ({ accountId: r.accountId, amount: amounts[i]! }));
      if (entryId) {
        await api.updateJournalEntry(id, entryId, { date, description, lines });
        if (post && !settings?.requireApproval) await api.entryAction(id, entryId, 'post');
        router.push(`/${locale}/organizations/${id}/journal/${entryId}`);
        return;
      }
      const entry = await api.createJournalEntry(id, {
        date, description, entryType, post: post && !settings?.requireApproval,
        lines: rows.map((r, i) => ({ accountId: r.accountId, amount: amounts[i]! })),
      });
      router.push(`/${locale}/organizations/${id}/journal/${entry.id}`);
    } catch (e) {
      setError(errorText(locale, e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack wide">
      <PageHead title={t(locale, entryId ? 'ledger.entry.edit' : 'ledger.journal.new')} />
      {entryId && !loaded && <p className="muted">{error ?? t(locale, 'common.loading')}</p>}
      <div className="card stack">
        <label>{t(locale, 'ledger.journal.date')}<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
        <label>{t(locale, 'ledger.journal.description')}<input value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} /></label>
        {!entryId && <label>
          {t(locale, 'ledger.entry.kind')}
          <select value={entryType} onChange={(e) => setEntryType(e.target.value as 'standard' | 'opening')}>
            <option value="standard">{t(locale, 'ledger.entry.standard')}</option>
            <option value="opening">{t(locale, 'ledger.entry.opening')}</option>
          </select>
        </label>}
        <TableScroll label={t(locale, 'ledger.entry.account')}>
          <table>
            <thead>
              <tr><th>{t(locale, 'ledger.entry.account')}</th><th>{t(locale, 'ledger.entry.debit')}</th><th>{t(locale, 'ledger.entry.credit')}</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td>
                    <select value={r.accountId} onChange={(e) => update(i, { accountId: e.target.value })} aria-label={t(locale, 'ledger.entry.account')}>
                      <option value="">—</option>
                      {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                    </select>
                  </td>
                  <td><input inputMode="decimal" value={r.debit} onChange={(e) => update(i, { debit: e.target.value })} aria-label={t(locale, 'ledger.entry.debit')} /></td>
                  <td><input inputMode="decimal" value={r.credit} onChange={(e) => update(i, { credit: e.target.value })} aria-label={t(locale, 'ledger.entry.credit')} /></td>
                  <td>
                    {rows.length > 2 && (
                      <button className="linklike" type="button" onClick={() => setRows((c) => c.filter((_, j) => j !== i))}>
                        {t(locale, 'ledger.entry.removeLine')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        <div className="actions">
          <button className="button" type="button" onClick={() => setRows((c) => [...c, emptyRow()])}>{t(locale, 'ledger.entry.addLine')}</button>
        </div>
        <p className={diff === '0' || /^0\.0+$/.test(diff ?? '') ? '' : 'muted'} role="status">
          {diff === null ? t(locale, 'ledger.entry.oneSide')
            : /^-?0(\.0+)?$/.test(diff) ? t(locale, 'ledger.entry.balanced')
            : t(locale, 'ledger.entry.difference', { amount: `${formatAmount(locale, diff)} ${currency}` })}
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button className="button" type="button" disabled={busy || !loaded} onClick={() => void save(false)}>{t(locale, entryId ? 'ledger.entry.saveChanges' : 'ledger.entry.saveDraft')}</button>
          {!settings?.requireApproval && (
            <button className="button primary" type="button" disabled={busy || !loaded} onClick={() => void save(true)}>{t(locale, 'ledger.entry.post')}</button>
          )}
        </div>
      </div>
    </div>
  );
}
