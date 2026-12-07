'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { Account, Contact, LedgerDocument, TaxRate } from '@accrora/api-client';
import { convertToBase, money, parseExchangeRate, parseMoney, supportedCurrencies, taxExclusive, taxInclusive, toDecimalString } from '@accrora/core';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { PageHead } from '../app/ui.tsx';
import { errorText, today } from './common.tsx';
import { formatAmount } from '../../lib/app/format.ts';
import { showRate, TaxNote, versionOn } from './tax-rates.tsx';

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
  // G3: oran, tutar türü (hariç/dahil) ve gerekirse elle vergi tutarı; hesap ekranda görünür, son söz sunucuda.
  const [rates, setRates] = useState<TaxRate[]>([]);
  const [currency, setCurrency] = useState('');
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState('');
  const [rateId, setRateId] = useState('');
  const [mode, setMode] = useState<'exclusive' | 'inclusive'>('exclusive');
  const [override, setOverride] = useState('');
  // G4 (K180): belge para birimi ve elle girilen kur; ana para biriminde kur alanı yok.
  const [baseCurrency, setBaseCurrency] = useState('');
  const [fxRate, setFxRate] = useState('');

  useEffect(() => {
    api.listAccounts(id).then((a) => setAccounts(a.filter((x) => x.status === 'active')), () => {});
    api.listContacts(id).then((c) => setContacts(c.filter((x) => x.status === 'active')), () => {});
    api.ledgerSettings(id).then((s) => setRequireApproval(s.requireApproval), () => {});
    api.listTaxRates(id).then((r) => setRates(r.filter((x) => x.status === 'active')), () => {});
    api.getOrganization(id).then((o) => { setBaseCurrency(o.baseCurrency); if (!documentId) setCurrency(o.baseCurrency); }, () => {});
    if (documentId) api.getDocument(id, documentId).then((d) => {
      setExisting(d);
      setCurrency(d.currency);
      setFxRate(d.exchangeRate ? (locale === 'tr' ? d.exchangeRate.replace('.', ',') : d.exchangeRate) : '');
      setDate(d.date);
      setAmount(d.amount);
      if (d.tax) {
        setRateId(d.tax.rateId);
        setMode('inclusive');
        if (d.tax.overridden) setOverride(d.tax.amount);
      }
    }, (e: unknown) => setError(errorText(locale, e)));
  }, [id, documentId, locale]);

  const docKind = existing?.kind ?? kind;
  const categories = accounts.filter((a) => (docKind === 'expense' ? a.type === 'expense' || ['fixed_asset', 'prepayment'].includes(a.subtype) : a.type === 'income'));
  const payments = accounts.filter((a) => (docKind === 'expense' ? ['cash_bank', 'credit_card'].includes(a.subtype) : a.subtype === 'cash_bank')
    && (!a.currency || a.currency === currency));
  const foreign = currency !== '' && baseCurrency !== '' && currency !== baseCurrency;
  const rateOk = (() => { try { return parseExchangeRate(fxRate.trim().replace(',', '.')); } catch { return null; } })();
  const basePreview = (() => {
    if (!foreign || !rateOk || !DECIMAL.test(amount.trim())) return null;
    try {
      const minor = parseMoney(amount.trim().replace(',', '.'), currency).minor;
      return formatAmount(locale, toDecimalString(money(convertToBase(minor, currency, baseCurrency, rateOk), baseCurrency)));
    } catch { return null; }
  })();
  const people = contacts.filter((c) => c.kind === 'both' || c.kind === (docKind === 'expense' ? 'vendor' : 'customer'));

  const preview = (() => {
    const rate = rates.find((r) => r.id === rateId);
    const v = rate ? versionOn(rate, date) : null;
    if (!v || !currency || !DECIMAL.test(amount.trim())) return null;
    try {
      const minor = parseMoney(amount.trim().replace(',', '.'), currency).minor;
      const computed = mode === 'inclusive' ? taxInclusive(minor, v.rate).tax : taxExclusive(minor, v.rate);
      const applied = DECIMAL.test(override.trim()) ? parseMoney(override.trim().replace(',', '.'), currency).minor : computed;
      const net = mode === 'inclusive' ? minor - applied : minor;
      const f = (x: bigint) => formatAmount(locale, toDecimalString(money(x, currency)));
      return { rate: v.rate, computed: f(computed), applied: f(applied), net: f(net), gross: f(net + applied) };
    } catch { return null; }
  })();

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
      ...(rateId ? { taxRateId: rateId, taxMode: mode, ...(DECIMAL.test(override.trim()) ? { taxAmount: override.trim().replace(',', '.') } : {}) } : {}),
      ...(foreign && rateOk ? { exchangeRate: rateOk } : {}),
    };
    if (foreign && !rateOk) { setError(t(locale, 'ledger.error.invalid_exchange_rate')); return; }
    setBusy(true);
    try {
      const doc = existing
        ? await api.updateDocument(id, existing.id, { ...common, ...(!rateId && existing.tax ? { taxRateId: null } : {}), reference: reference || null, contactId: contactId || null })
        : await api.createDocument(id, { kind: docKind, ...common, ...(currency ? { currency } : {}), ...(reference ? { reference } : {}), ...(contactId ? { contactId } : {}), post: post && !requireApproval });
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
      <PageHead title={t(locale, docKind === 'expense' ? 'doc.newExpense' : 'doc.newIncome')} />
      <form className="stack card" onSubmit={(e) => void onSubmit(e, submitPost)} data-testid="document-form">
        <label>{t(locale, 'doc.date')}<input type="date" name="date" required value={date} onChange={(e) => setDate(e.target.value)} data-testid="doc-date" /></label>
        <label>{t(locale, 'fx.currency')}
          <select value={currency} disabled={!!existing} onChange={(e) => setCurrency(e.target.value)} data-testid="doc-currency">
            {supportedCurrencies.map((c) => <option key={c} value={c}>{c}</option>)}
          </select></label>
        <label>{t(locale, 'doc.amount')}<input name="amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="doc-amount" /></label>
        {foreign && (
          <label>{t(locale, 'fx.rate', { currency, base: baseCurrency })}
            <input value={fxRate} inputMode="decimal" required onChange={(e) => setFxRate(e.target.value)} data-testid="doc-rate" />
            <span className="muted">{t(locale, 'fx.rateHint')}{basePreview ? ` · ${t(locale, 'fx.baseTotal', { base: baseCurrency })}: ${basePreview} ${baseCurrency}` : ''}</span>
          </label>
        )}
        {rates.length > 0 && (
          <fieldset className="stack">
            <legend>{t(locale, 'tax.line.rate')}</legend>
            <div className="inline">
              <label>{t(locale, 'tax.line.rate')}
                <select value={rateId} onChange={(e) => { setRateId(e.target.value); setOverride(''); }} data-testid="doc-tax-rate">
                  <option value="">{t(locale, 'tax.line.none')}</option>
                  {rates.map((r) => { const v = versionOn(r, date); return <option key={r.id} value={r.id} disabled={!v}>{r.name}{v ? ` (${showRate(locale, v.rate)}%)` : ''}</option>; })}
                </select></label>
              {rateId && (
                <label>{t(locale, 'tax.doc.mode')}
                  <select value={mode} onChange={(e) => setMode(e.target.value === 'inclusive' ? 'inclusive' : 'exclusive')} data-testid="doc-tax-mode">
                    <option value="exclusive">{t(locale, 'tax.doc.exclusive')}</option>
                    <option value="inclusive">{t(locale, 'tax.doc.inclusive')}</option>
                  </select></label>
              )}
              {rateId && (
                <label>{t(locale, 'tax.line.amount')}
                  <input value={override} inputMode="decimal" placeholder={preview?.computed ?? ''} onChange={(e) => setOverride(e.target.value)} data-testid="doc-tax-amount" /></label>
              )}
            </div>
            {rateId && preview && (
              <p data-testid="doc-tax-preview">{t(locale, 'tax.doc.net')}: {preview.net} · {t(locale, 'tax.line.amount')}: {preview.applied} · {t(locale, 'tax.formTotal')}: {preview.gross}
                <span className="muted"> · {t(locale, 'tax.line.computed', { amount: preview.computed })}</span></p>
            )}
            <TaxNote locale={locale} />
          </fieldset>
        )}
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
