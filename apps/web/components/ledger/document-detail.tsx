'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { LedgerDocument, Organization } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { formatAmount } from '../../lib/app/format.ts';
import { PageHead, StatusBadge } from '../app/ui.tsx';
import { showFxRate } from './invoicing.tsx';
import { Amount, errorText, today } from './common.tsx';

export function DocumentDetail({ locale, id, documentId }: { locale: Locale; id: string; documentId: string }) {
  const [doc, setDoc] = useState<LedgerDocument | null>(null);
  const [org, setOrg] = useState<Organization | null>(null);
  const [voidDate, setVoidDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    try {
      setDoc(await api.getDocument(id, documentId));
      setOrg(await api.getOrganization(id));
    } catch (e) { setError(errorText(locale, e)); }
  }, [id, documentId, locale]);
  useEffect(() => { void load(); }, [load]);

  async function act(fn: () => Promise<unknown>) {
    setError(null);
    try { await fn(); await load(); } catch (e) { setError(errorText(locale, e)); }
  }

  if (!doc) return error ? <p className="error" role="alert">{error}</p> : <p>{t(locale, 'common.loading')}</p>;
  const writer = org && ['owner', 'admin', 'accountant'].includes(org.role);
  const approver = org && ['owner', 'admin'].includes(org.role);
  const base = `/${locale}/organizations/${id}`;
  return (
    <div className="stack wide">
      <PageHead
        title={<>{t(locale, `doc.kind.${doc.kind}`)} · <Amount locale={locale} value={doc.amount} /> {doc.currency}</>}
        meta={(
          <p className="za-meta" data-testid="doc-status">
            <StatusBadge locale={locale} kind="document" status={doc.status} />
            <span>{doc.date}{doc.contact ? ` · ${doc.contact.name}` : ''}{doc.reference ? ` · ${doc.reference}` : ''}</span>
          </p>
        )}
      />
      {doc.description && <p>{doc.description}</p>}
      {doc.exchangeRate && doc.baseAmount && (
        <p className="card" data-testid="doc-fx">
          {t(locale, 'fx.rateView')}: 1 {doc.currency} = {showFxRate(locale, doc.exchangeRate)} · <Amount locale={locale} value={doc.baseAmount} />
        </p>
      )}
      {doc.tax && (
        <p className="card" data-testid="doc-tax">
          {t(locale, 'tax.doc.net')}: <Amount locale={locale} value={doc.tax.net} /> · {doc.tax.name} ({doc.tax.rate}%): <Amount locale={locale} value={doc.tax.amount} />
          <span className="muted"> · {t(locale, doc.tax.overridden ? 'tax.line.overridden' : 'tax.line.computed', { amount: formatAmount(locale, doc.tax.computed) })}</span>
        </p>
      )}
      {doc.possibleDuplicates.length > 0 && (
        <div className="card warning" role="status" data-testid="doc-duplicates">
          <p>{t(locale, 'doc.duplicates')}</p>
          <ul>{doc.possibleDuplicates.map((d) => <li key={d.id}><Link href={`${base}/documents/${d.id}`}>{d.date} · {formatAmount(locale, d.amount)} · {d.reference ?? d.description}</Link> <StatusBadge locale={locale} kind="document" status={d.status} /></li>)}</ul>
        </div>
      )}
      <p><Link href={`${base}/journal/${doc.journalEntryId}`} data-testid="doc-journal">{t(locale, 'doc.journal')}</Link></p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        {writer && doc.status === 'draft' && (
          <>
            <Link className="button" href={`${base}/documents/${doc.id}/edit`}>{t(locale, 'doc.edit')}</Link>
            <button className="button primary" type="button" onClick={() => void act(() => api.documentAction(id, doc.id, 'post'))} data-testid="doc-post">{t(locale, 'ledger.entry.post')}</button>
            <button className="button" type="button" onClick={() => void act(() => api.documentAction(id, doc.id, 'submit'))}>{t(locale, 'ledger.entry.submit')}</button>
          </>
        )}
        {approver && doc.status === 'pending_approval' && (
          <>
            <button className="button primary" type="button" onClick={() => void act(() => api.documentAction(id, doc.id, 'approve'))}>{t(locale, 'ledger.entry.approve')}</button>
            <button className="button" type="button" onClick={() => void act(() => api.documentAction(id, doc.id, 'reject'))}>{t(locale, 'ledger.entry.reject')}</button>
          </>
        )}
        {writer && doc.status === 'approved' && (
          <button className="button primary" type="button" onClick={() => void act(() => api.documentAction(id, doc.id, 'post'))}>{t(locale, 'ledger.entry.post')}</button>
        )}
        {writer && doc.status === 'posted' && (
          <span className="inline">
            <label>{t(locale, 'doc.voidDate')}<input type="date" value={voidDate} onChange={(e) => setVoidDate(e.target.value)} /></label>
            <button className="button" type="button" onClick={() => void act(() => api.voidDocument(id, doc.id, voidDate))}>{t(locale, 'doc.void')}</button>
          </span>
        )}
      </div>
      <section className="card stack">
        <h2>{t(locale, 'doc.attachments')}</h2>
        {doc.attachments.length === 0 ? <p className="muted">{t(locale, 'doc.attachments.empty')}</p> : (
          <ul data-testid="doc-attachments">
            {doc.attachments.map((a) => (
              <li key={a.id}><a href={api.attachmentUrl(id, a.id)} download>{a.name}</a> <span className="muted">({Math.ceil(a.size / 1024)} KB)</span></li>
            ))}
          </ul>
        )}
        {writer && (
          <span className="inline">
            <label>{t(locale, 'doc.attachments.add')}<input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" data-testid="doc-file" /></label>
            <button className="button" type="button" data-testid="doc-upload" onClick={() => {
              const file = fileRef.current?.files?.[0];
              if (file) void act(async () => { await api.uploadAttachment(id, doc.id, file, file.name); if (fileRef.current) fileRef.current.value = ''; });
            }}>{t(locale, 'doc.attachments.upload')}</button>
          </span>
        )}
      </section>
    </div>
  );
}
