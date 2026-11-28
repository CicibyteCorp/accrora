'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { Account, Contact, LedgerDocument } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { LedgerNav, errorText, today } from './common.tsx';

const DECIMAL = /^\d+([.,]\d+)?$/;

/** Gider/gelir formu: yeni belge ya da taslağı düzenleme. Muhasebe satırlarını sunucu üretir. */
export function DocumentForm({ locale, id, kind, documentId }: { locale: Locale; id: string; kind: 'expense' | 'income'; documentId?: string }) {
  const router = useRouter();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [existing, setExisting] = useState<LedgerDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [requireApproval, setRequireApproval] = useState(false);

  useEffect(() => {
    api.listAccounts(id).then((a) => setAccounts(a.filter((x) => x.status === 'active')), () => {});
    api.listContacts(id).then((c) => setContacts(c.filter((x) => x.status === 'active')), () => {});
    api.ledgerSettings(id).then((s) => setRequireApproval(s.requireApproval), () => {});
    if (documentId) api.getDocument(id, documentId).then(setExisting, (e: unknown) => setError(errorText(locale, e)));
  }, [id, documentId, locale]);

  const docKind = existing?.kind ?? kind;
  const categories = accounts.filter((a) => (docKind === 'expense' ? a.type === 'expense' || ['fixed_asset', 'prepayment'].includes(a.subtype) : a.type === 'income'));
  const payments = accounts.filter((a) => (docKind === 'expense' ? ['cash_bank', 'credit_card'].includes(a.subtype) : a.subtype === 'cash_bank'));
  const people = contacts.filter((c) => c.kind === 'both' || c.kind === (docKind === 'expense' ? 'vendor' : 'customer'));

  async function onSubmit(event: FormEvent<HTMLFormElement>, post: boolean) {
    event.preventDefault();
    setError(null);
    const form = new FormData(event.currentTarget);
    const amount = String(form.get('amount') ?? '').trim();
    if (!DECIMAL.test(amount)) { setError(t(locale, 'ledger.error.invalid_amount')); return; }
    const contactId = String(form.get('contactId') ?? '');
    const reference = String(form.get('reference') ?? '').trim();
    const common = {
      date: String(form.get('date')),
      amount: amount.replace(',', '.'),
      description: String(form.get('description') ?? ''),
      categoryAccountId: String(form.get('categoryAccountId')),
      paymentAccountId: String(form.get('paymentAccountId')),
    };
    setBusy(true);
    try {
      const doc = existing
        ? await api.updateDocument(id, existing.id, { ...common, reference: reference || null, contactId: contactId || null })
        : await api.createDocument(id, { kind: docKind, ...common, ...(reference ? { reference } : {}), ...(contactId ? { contactId } : {}), post: post && !requireApproval });
      router.push(`/${locale}/organizations/${id}/documents/${doc.id}`);
    } catch (e) {
      setError(errorText(locale, e));
    } finally {
      setBusy(false);
    }
  }

  if (documentId && !existing) return error ? <p className="error" role="alert">{error}</p> : <p>{t(locale, 'common.loading')}</p>;
  let submitPost = false;
  return (
    <div className="stack wide">
      <LedgerNav locale={locale} id={id} />
      <h1>{t(locale, docKind === 'expense' ? 'doc.newExpense' : 'doc.newIncome')}</h1>
      <form className="stack card" onSubmit={(e) => void onSubmit(e, submitPost)} data-testid="document-form">
        <label>{t(locale, 'doc.date')}<input type="date" name="date" required defaultValue={existing?.date ?? today()} data-testid="doc-date" /></label>
        <label>{t(locale, 'doc.amount')}<input name="amount" inputMode="decimal" required defaultValue={existing?.amount ?? ''} data-testid="doc-amount" /></label>
        <label>{t(locale, `doc.category.${docKind}`)}
          <select name="categoryAccountId" required defaultValue={existing?.categoryAccountId ?? ''} data-testid="doc-category">
            <option value="">—</option>
            {categories.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
          </select>
        </label>
        <label>{t(locale, `doc.payment.${docKind}`)}
          <select name="paymentAccountId" required defaultValue={existing?.paymentAccountId ?? ''} data-testid="doc-payment">
            <option value="">—</option>
            {payments.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
          </select>
        </label>
        <label>{t(locale, 'doc.contact')}
          <select name="contactId" defaultValue={existing?.contact?.id ?? ''} data-testid="doc-contact">
            <option value="">—</option>
            {people.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label>{t(locale, 'doc.reference')}<input name="reference" maxLength={100} defaultValue={existing?.reference ?? ''} data-testid="doc-reference" /></label>
        <label>{t(locale, 'doc.description')}<input name="description" maxLength={500} defaultValue={existing?.description ?? ''} data-testid="doc-description" /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button className="button" type="submit" disabled={busy} onClick={() => { submitPost = false; }} data-testid="doc-save">
            {existing ? t(locale, 'ledger.entry.saveChanges') : t(locale, 'doc.save')}
          </button>
          {!existing && !requireApproval && (
            <button className="button primary" type="submit" disabled={busy} onClick={() => { submitPost = true; }} data-testid="doc-save-post">{t(locale, 'doc.savePost')}</button>
          )}
        </div>
      </form>
    </div>
  );
}
