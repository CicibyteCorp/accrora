'use client';
// Fatura ve borçlar (M4): satış faturası, alacak dekontu, tedarikçi faturası, tahsilat/ödeme, yaşlandırma.
// Muhasebe satırlarını, numarayı ve durumu sunucu üretir; ekran yalnız belgeyi gönderir.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Account, AgingReport, Contact, Invoice, InvoiceProfile, InvoiceSummary, Organization, TaxRate } from '@accrora/api-client';
import { convertToBase, money, parseExchangeRate, parseMoney, supportedCurrencies, taxExclusive, toDecimalString } from '@accrora/core';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { formatAmount } from '../../lib/app/format.ts';
import { agingCards, invoiceCards, invoiceDetailCards } from '../../lib/app/cards.ts';
import { useNavSection } from '../app/side-nav.tsx';
import { EmptyState, OverdueBadge, PageHead, StatusBadge, SummaryCards, TableScroll } from '../app/ui.tsx';
import { Amount, errorText, today } from './common.tsx';
import { showRate, TaxNote, versionOn } from './tax-rates.tsx';

const DECIMAL = /^\d+([.,]\d+)?$/;
const toAmount = (v: string) => v.trim().replace(',', '.');
const isZero = (v: string) => /^-?0+(\.0+)?$/.test(v);
export const invoiceStatus = (locale: Locale, status: string) => t(locale, `inv.status.${status}` as MessageKey);

function useOrg(id: string) {
  const [org, setOrg] = useState<Organization | null>(null);
  useEffect(() => { api.getOrganization(id).then(setOrg, () => {}); }, [id]);
  return {
    org,
    writer: !!org && ['owner', 'admin', 'accountant'].includes(org.role),
    approver: !!org && ['owner', 'admin'].includes(org.role),
  };
}

// ---------------------------------------------------------------- liste
export function InvoicesList({ locale, id, kind }: { locale: Locale; id: string; kind: 'sales' | 'bill' }) {
  const [rows, setRows] = useState<InvoiceSummary[] | null>(null);
  const [open, setOpen] = useState<AgingReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { writer } = useOrg(id);
  useEffect(() => {
    const load = kind === 'sales'
      ? Promise.all([api.listInvoices(id, 'sales'), api.listInvoices(id, 'credit_note')]).then(([a, b]) => [...a, ...b].sort((x, y) => y.issueDate.localeCompare(x.issueDate)))
      : api.listInvoices(id, 'bill');
    load.then(setRows, (e: unknown) => setError(errorText(locale, e)));
    // Özet kartındaki açık bakiye: mevcut yaşlandırma ucunun bugünkü toplamı (K102); alınamazsa kart gösterilmez.
    api.aging(id, kind === 'sales' ? 'receivable' : 'payable', today()).then(setOpen, () => setOpen(null));
  }, [id, kind, locale]);
  const base = `/${locale}/organizations/${id}/invoices`;
  const title = t(locale, kind === 'sales' ? 'inv.title.sales' : 'inv.title.bill');
  return (
    <div className="stack wide">
      <PageHead title={title} actions={writer ? (
        <Link className="button primary" href={`${base}/new?kind=${kind}`} data-testid={kind === 'sales' ? 'new-invoice' : 'new-bill'}>
          {t(locale, kind === 'sales' ? 'inv.new.sales' : 'inv.new.bill')}
        </Link>
      ) : undefined} />
      {error && <p className="error" role="alert">{error}</p>}
      {rows && <SummaryCards locale={locale} cards={invoiceCards(rows, open)} />}
      {rows && rows.length === 0 && <EmptyState icon={kind === 'sales' ? 'invoice' : 'bill'} text={t(locale, 'inv.empty')} />}
      {rows && rows.length > 0 && (
        <TableScroll label={title}>
          <table>
            <thead><tr>
              <th>{t(locale, 'inv.number')}</th><th>{t(locale, kind === 'sales' ? 'inv.customer' : 'inv.vendor')}</th>
              <th>{t(locale, 'inv.issueDate')}</th><th>{t(locale, 'inv.dueDate')}</th>
              <th className="za-num">{t(locale, 'inv.total')}</th><th className="za-num">{t(locale, 'inv.open')}</th><th>{t(locale, 'ledger.account.status')}</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`${base}/${r.id}`}>{r.number ?? r.supplierReference ?? t(locale, `inv.kind.${r.kind}`)}</Link>{r.kind === 'credit_note' && <span className="muted"> ({t(locale, 'inv.kind.credit_note')})</span>}</td>
                  <td>{r.contact.name}</td>
                  <td>{r.issueDate}</td>
                  <td>{r.dueDate ?? ''}</td>
                  <td><Amount locale={locale} value={r.total} /> {r.currency}</td>
                  <td><Amount locale={locale} value={r.open} /></td>
                  <td><StatusBadge locale={locale} kind="invoice" status={r.status} />{r.overdue && <OverdueBadge locale={locale} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- satırlar
interface LineState {
  description: string; accountId: string; quantity: string; unitPrice: string; isTax: boolean;
  /** G3: net satırda seçilen oran; taxAmount ekranda görünen (gerekirse elle değiştirilen) vergi tutarı. */
  taxRateId: string; taxAmount: string; taxEdited: boolean;
}
const emptyLine = (isTax = false): LineState => ({ description: '', accountId: '', quantity: '1', unitPrice: '', isTax, taxRateId: '', taxAmount: '', taxEdited: false });

/** Satırın hesaplanan vergisi (çekirdek kuralı, K173); hesaplanamıyorsa null. Ekran yalnız gösterir; son söz sunucuda. */
function computedTax(l: LineState, rate: TaxRate | undefined, date: string, currency: string): string | null {
  if (!rate || l.isTax || !DECIMAL.test(l.unitPrice.trim()) || !/^\d+$/.test(l.quantity.trim())) return null;
  const v = versionOn(rate, date);
  if (!v) return null;
  try {
    const net = parseMoney(toAmount(l.unitPrice), currency).minor * BigInt(l.quantity.trim());
    return toDecimalString(money(taxExclusive(net, v.rate), currency));
  } catch { return null; }
}
const inputAmount = (locale: Locale, v: string) => (locale === 'tr' ? v.replace('.', ',') : v);
/** G4: kur gösterimi (kesin metin, yalnız ondalık ayırıcı dile göre). */
export const showFxRate = (locale: Locale, rate: string) => (locale === 'tr' ? rate.replace('.', ',') : rate);
/** Girilen kur metni → sade kur (geçersizse null); son söz sunucuda. */
const rateOf = (v: string) => {
  try { return parseExchangeRate(v.trim().replace(',', '.')); } catch { return null; }
};

// Dekont formu oran seçimi göstermez (rates boş): orada yalnız elle vergi satırı (K57).
const NO_RATES: TaxRate[] = [];
function LinesEditor({ locale, lines, setLines, accounts, taxAccounts, rates = NO_RATES, date = '', currency = '' }: {
  locale: Locale; lines: LineState[]; setLines: (l: LineState[]) => void; accounts: Account[]; taxAccounts: Account[];
  rates?: TaxRate[]; date?: string; currency?: string;
}) {
  // Elle değiştirilmemiş vergi tutarı, oran/fiyat/miktar değişince yeniden hesaplanır ve görünür (sessiz uygulama yok, K176).
  const retax = (l: LineState): LineState => {
    if (l.taxEdited) return l;
    const c = computedTax(l, rates.find((r) => r.id === l.taxRateId), date, currency);
    return { ...l, taxAmount: c === null ? '' : inputAmount(locale, c) };
  };
  const update = (i: number, patch: Partial<LineState>) => setLines(lines.map((l, j) => (j === i ? retax({ ...l, ...patch }) : l)));
  useEffect(() => {
    const next = lines.map(retax);
    if (next.some((l, i) => l.taxAmount !== lines[i]!.taxAmount)) setLines(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, currency, rates]);
  return (
    <fieldset className="stack">
      <legend>{t(locale, 'inv.lines')}</legend>
      {lines.map((l, i) => (
        <div key={i} className="inline card">
          <label>{t(locale, l.isTax ? 'inv.line.tax' : 'inv.line.description')}
            <input value={l.description} maxLength={500} onChange={(e) => update(i, { description: e.target.value })} data-testid={`line-desc-${i}`} /></label>
          <label>{t(locale, 'inv.line.account')}
            <select value={l.accountId} required onChange={(e) => update(i, { accountId: e.target.value })} data-testid={`line-account-${i}`}>
              <option value="">—</option>
              {(l.isTax ? taxAccounts : accounts).map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
            </select></label>
          {!l.isTax && (
            <label>{t(locale, 'inv.line.quantity')}
              <input value={l.quantity} inputMode="numeric" required onChange={(e) => update(i, { quantity: e.target.value })} data-testid={`line-qty-${i}`} /></label>
          )}
          <label>{t(locale, l.isTax ? 'inv.line.amount' : 'inv.line.unitPrice')}
            <input value={l.unitPrice} inputMode="decimal" required onChange={(e) => update(i, { unitPrice: e.target.value })} data-testid={`line-price-${i}`} /></label>
          {!l.isTax && rates.length > 0 && (
            <label>{t(locale, 'tax.line.rate')}
              <select value={l.taxRateId} onChange={(e) => update(i, { taxRateId: e.target.value, taxEdited: false })} data-testid={`line-tax-rate-${i}`}>
                <option value="">{t(locale, 'tax.line.none')}</option>
                {rates.map((r) => {
                  const v = versionOn(r, date);
                  return <option key={r.id} value={r.id} disabled={!v}>{r.name}{v ? ` (${showRate(locale, v.rate)}%)` : ''}</option>;
                })}
              </select></label>
          )}
          {!l.isTax && l.taxRateId && (() => {
            const c = computedTax(l, rates.find((r) => r.id === l.taxRateId), date, currency);
            return (
              <label>{t(locale, 'tax.line.amount')}
                <input value={l.taxAmount} inputMode="decimal" onChange={(e) => update(i, { taxAmount: e.target.value, taxEdited: true })} data-testid={`line-tax-amount-${i}`} />
                {c !== null && <span className="muted">{t(locale, l.taxEdited && toAmount(l.taxAmount) !== c ? 'tax.line.overridden' : 'tax.line.computed', { amount: formatAmount(locale, c) })}</span>}
              </label>
            );
          })()}
          {lines.length > 1 && <button className="button" type="button" onClick={() => setLines(lines.filter((_, j) => j !== i))}>{t(locale, 'inv.line.remove')}</button>}
        </div>
      ))}
      <div className="actions">
        <button className="button" type="button" onClick={() => setLines([...lines, emptyLine()])} data-testid="line-add">{t(locale, 'inv.line.add')}</button>
        <button className="button" type="button" onClick={() => setLines([...lines, emptyLine(true)])} data-testid="line-add-tax">{t(locale, 'inv.line.addTax')}</button>
      </div>
      <p className="muted">{t(locale, 'inv.taxNote')}</p>
      {rates.length > 0 && <TaxNote locale={locale} />}
      {currency && <p data-testid="inv-form-total">{t(locale, 'tax.formTotal')}: <strong>{formTotal(lines, currency, locale)}</strong></p>}
    </fieldset>
  );
}

/** Formdaki toplam (net + görünen vergi); yalnız gösterim, son söz sunucuda. */
function formTotal(lines: LineState[], currency: string, locale: Locale): string {
  if (!currency) return '';
  try {
    let total = 0n;
    for (const l of lines) {
      if (!DECIMAL.test(l.unitPrice.trim())) continue;
      total += parseMoney(toAmount(l.unitPrice), currency).minor * BigInt(l.isTax ? 1 : /^\d+$/.test(l.quantity.trim()) ? Number(l.quantity) : 0);
      if (!l.isTax && l.taxRateId && DECIMAL.test(l.taxAmount.trim())) total += parseMoney(toAmount(l.taxAmount), currency).minor;
    }
    return `${formatAmount(locale, toDecimalString(money(total, currency)))} ${currency}`;
  } catch { return ''; }
}

/** G4: formda ana para birimi karşılığı; sunucuyla aynı kural (satır başına çevrim, çekirdek). Yalnız gösterim. */
function formBaseTotal(lines: LineState[], currency: string, base: string, rateText: string, locale: Locale): string {
  const rate = rateOf(rateText);
  if (!currency || !base || currency === base || !rate) return '';
  try {
    let total = 0n;
    const add = (minor: bigint) => { if (minor > 0n) total += convertToBase(minor, currency, base, rate); };
    for (const l of lines) {
      if (!DECIMAL.test(l.unitPrice.trim())) continue;
      add(parseMoney(toAmount(l.unitPrice), currency).minor * BigInt(l.isTax ? 1 : /^\d+$/.test(l.quantity.trim()) ? Number(l.quantity) : 0));
      if (!l.isTax && l.taxRateId && DECIMAL.test(l.taxAmount.trim())) add(parseMoney(toAmount(l.taxAmount), currency).minor);
    }
    return `${formatAmount(locale, toDecimalString(money(total, base)))} ${base}`;
  } catch { return ''; }
}

/** G4: para birimi ve kur alanları (ana para biriminde kur alanı yok). */
function CurrencyFields({ locale, base, currency, setCurrency, rate, setRate, fixed }: {
  locale: Locale; base: string; currency: string; setCurrency: (c: string) => void; rate: string; setRate: (r: string) => void; fixed: boolean;
}) {
  return (
    <>
      <label>{t(locale, 'fx.currency')}
        <select value={currency} disabled={fixed} onChange={(e) => setCurrency(e.target.value)} data-testid="inv-currency">
          {supportedCurrencies.map((c) => <option key={c} value={c}>{c}</option>)}
        </select></label>
      {currency && base && currency !== base && (
        <label>{t(locale, 'fx.rate', { currency, base })}
          <input value={rate} inputMode="decimal" required onChange={(e) => setRate(e.target.value)} data-testid="inv-rate" />
          <span className="muted">{t(locale, 'fx.rateHint')}</span>
        </label>
      )}
    </>
  );
}

function linesPayload(lines: LineState[]) {
  for (const l of lines) {
    if (!DECIMAL.test(l.unitPrice.trim()) || (!l.isTax && !/^\d+$/.test(l.quantity.trim()))) return null;
    if (l.taxRateId && l.taxEdited && !/^\d+([.,]\d+)?$/.test(l.taxAmount.trim())) return null;
  }
  return lines.map((l) => ({
    description: l.description, accountId: l.accountId, quantity: l.isTax ? 1 : Number(l.quantity), unitPrice: toAmount(l.unitPrice), isTax: l.isTax,
    // Oran sunucuya gider; tutar yalnız kullanıcı değiştirdiyse (geçersiz kılma) gönderilir, yoksa sunucu hesaplar (K176).
    ...(!l.isTax && l.taxRateId ? { taxRateId: l.taxRateId, ...(l.taxEdited ? { taxAmount: toAmount(l.taxAmount) } : {}) } : {}),
  }));
}

const lineAccounts = (accounts: Account[], kind: 'sales' | 'bill' | 'credit_note') => accounts.filter((a) => (kind === 'bill'
  ? a.type === 'expense' || ['fixed_asset', 'prepayment', 'other_asset'].includes(a.subtype)
  : a.type === 'income'));
const taxAccountsOf = (accounts: Account[]) => accounts.filter((a) => a.type !== 'equity' && !['cash_bank', 'receivable', 'payable', 'credit_card'].includes(a.subtype));

// ---------------------------------------------------------------- form
export function InvoiceForm({ locale, id, kind, invoiceId }: { locale: Locale; id: string; kind: 'sales' | 'bill'; invoiceId?: string }) {
  const router = useRouter();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [existing, setExisting] = useState<Invoice | null>(null);
  const [lines, setLines] = useState<LineState[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rates, setRates] = useState<TaxRate[]>([]);
  const [currency, setCurrency] = useState('');
  const [baseCurrency, setBaseCurrency] = useState('');
  const [rate, setRate] = useState('');
  const [issueDate, setIssueDate] = useState(today);

  useEffect(() => {
    api.listAccounts(id).then((a) => setAccounts(a.filter((x) => x.status === 'active')), () => {});
    api.listContacts(id).then((c) => setContacts(c.filter((x) => x.status === 'active')), () => {});
    api.listTaxRates(id).then((r) => setRates(r.filter((x) => x.status === 'active')), () => {});
    api.getOrganization(id).then((o) => { setBaseCurrency(o.baseCurrency); if (!invoiceId) setCurrency(o.baseCurrency); }, () => {});
    if (invoiceId) api.getInvoice(id, invoiceId).then((inv) => {
      setExisting(inv);
      setIssueDate(inv.issueDate);
      setCurrency(inv.currency);
      setRate(inv.exchangeRate ? inputAmount(locale, inv.exchangeRate) : '');
      // Oranlı vergi satırları ayrı düzenlenmez: matrah satırına oran ve tutar olarak geri döner.
      const out: LineState[] = [];
      for (const l of inv.lines) {
        const base: LineState = { ...emptyLine(l.isTax), description: l.description, accountId: l.accountId, quantity: String(l.quantity), unitPrice: l.unitPrice };
        if (l.isTax && l.tax) {
          const owner = out.at(-1);
          if (owner) Object.assign(owner, { taxRateId: l.tax.rateId, taxAmount: inputAmount(locale, l.amount), taxEdited: l.tax.overridden });
          continue;
        }
        out.push(base);
      }
      setLines(out);
    }, (e: unknown) => setError(errorText(locale, e)));
  }, [id, invoiceId, locale]);

  const docKind = (existing?.kind ?? kind) as 'sales' | 'bill' | 'credit_note';
  useNavSection(docKind === 'bill' ? 'bills' : null);
  const people = contacts.filter((c) => c.kind === 'both' || c.kind === (docKind === 'bill' ? 'vendor' : 'customer'));
  const controls = accounts.filter((a) => a.subtype === (docKind === 'bill' ? 'payable' : 'receivable'));

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = new FormData(event.currentTarget);
    const payloadLines = linesPayload(lines);
    if (!payloadLines) { setError(t(locale, 'ledger.error.invalid_amount')); return; }
    const value = (name: string) => String(form.get(name) ?? '').trim();
    const foreign = currency !== '' && baseCurrency !== '' && currency !== baseCurrency;
    const fxRate = foreign ? rateOf(rate) : null;
    if (foreign && !fxRate) { setError(t(locale, 'ledger.error.invalid_exchange_rate')); return; }
    setBusy(true);
    try {
      let saved: Invoice;
      if (existing) {
        saved = await api.updateInvoice(id, existing.id, {
          issueDate: value('issueDate'), notes: String(form.get('notes') ?? ''), lines: payloadLines, ...(fxRate ? { exchangeRate: fxRate } : {}),
          ...(docKind !== 'credit_note' ? { dueDate: value('dueDate'), contactId: value('contactId'), terms: value('terms') || null } : {}),
          ...(docKind === 'bill' ? { supplierReference: value('supplierReference') } : {}),
        });
      } else {
        const common = {
          contactId: value('contactId'), issueDate: value('issueDate'), dueDate: value('dueDate'), notes: String(form.get('notes') ?? ''), lines: payloadLines,
          ...(value('terms') ? { terms: value('terms') } : {}), ...(value('controlAccountId') ? { controlAccountId: value('controlAccountId') } : {}),
          ...(currency ? { currency } : {}), ...(fxRate ? { exchangeRate: fxRate } : {}),
        };
        saved = await api.createInvoice(id, docKind === 'bill' ? { kind: 'bill', supplierReference: value('supplierReference'), ...common } : { kind: 'sales', ...common });
      }
      router.push(`/${locale}/organizations/${id}/invoices/${saved.id}`);
    } catch (e) {
      setError(errorText(locale, e));
    } finally {
      setBusy(false);
    }
  }

  if (invoiceId && !existing) return error ? <p className="error" role="alert">{error}</p> : <p>{t(locale, 'common.loading')}</p>;
  return (
    <div className="stack wide">
      <PageHead title={t(locale, existing ? 'inv.edit' : `inv.new.${docKind}` as MessageKey)} />
      <form className="stack card" onSubmit={(e) => void onSubmit(e)} data-testid="invoice-form">
        {docKind !== 'credit_note' && (
          <label>{t(locale, docKind === 'bill' ? 'inv.vendor' : 'inv.customer')}
            <select name="contactId" required defaultValue={existing?.contact.id ?? ''} data-testid="inv-contact">
              <option value="">—</option>
              {people.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
        )}
        {docKind === 'bill' && (
          <label>{t(locale, 'inv.supplierReference')}<input name="supplierReference" required maxLength={100} defaultValue={existing?.supplierReference ?? ''} data-testid="inv-supplier-ref" /></label>
        )}
        <label>{t(locale, 'inv.issueDate')}<input type="date" name="issueDate" required value={issueDate} onChange={(e) => setIssueDate(e.target.value)} data-testid="inv-issue-date" /></label>
        {docKind !== 'credit_note' && (
          <label>{t(locale, 'inv.dueDate')}<input type="date" name="dueDate" required defaultValue={existing?.dueDate ?? today()} data-testid="inv-due-date" /></label>
        )}
        {docKind !== 'credit_note' && (
          <label>{t(locale, 'inv.terms')}<input name="terms" maxLength={200} defaultValue={existing?.terms ?? ''} data-testid="inv-terms" /></label>
        )}
        {!existing && controls.length > 1 && (
          <label>{t(locale, 'inv.control')}
            <select name="controlAccountId" defaultValue={controls[0]?.id}>
              {controls.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
            </select></label>
        )}
        <CurrencyFields locale={locale} base={baseCurrency} currency={currency} setCurrency={setCurrency} rate={rate} setRate={setRate} fixed={!!existing} />
        <LinesEditor locale={locale} lines={lines} setLines={setLines} accounts={lineAccounts(accounts, docKind)} taxAccounts={taxAccountsOf(accounts)}
          rates={rates} date={issueDate} currency={currency} />
        {currency && baseCurrency && currency !== baseCurrency && (
          <p data-testid="inv-form-base-total">{t(locale, 'fx.baseTotal', { base: baseCurrency })}: <strong>{formBaseTotal(lines, currency, baseCurrency, rate, locale)}</strong></p>
        )}
        <label>{t(locale, 'inv.notes')}<textarea name="notes" maxLength={2000} rows={3} defaultValue={existing?.notes ?? ''} data-testid="inv-notes" /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button className="button primary" type="submit" disabled={busy} data-testid="inv-save">{t(locale, 'inv.save')}</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- ayrıntı
export function InvoiceDetail({ locale, id, invoiceId }: { locale: Locale; id: string; invoiceId: string }) {
  const router = useRouter();
  const [inv, setInv] = useState<Invoice | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [voidDate, setVoidDate] = useState(today);
  const [cnLines, setCnLines] = useState<LineState[]>([emptyLine()]);
  const fileRef = useRef<HTMLInputElement>(null);
  const { writer, approver } = useOrg(id);
  useNavSection(inv?.kind === 'bill' ? 'bills' : null);
  const load = useCallback(async () => {
    try { setInv(await api.getInvoice(id, invoiceId)); } catch (e) { setError(errorText(locale, e)); }
  }, [id, invoiceId, locale]);
  useEffect(() => { void load(); api.listAccounts(id).then((a) => setAccounts(a.filter((x) => x.status === 'active')), () => {}); }, [load, id]);

  async function act(fn: () => Promise<unknown>) {
    setError(null);
    try { await fn(); await load(); } catch (e) { setError(errorText(locale, e)); }
  }

  if (!inv) return error ? <p className="error" role="alert">{error}</p> : <p>{t(locale, 'common.loading')}</p>;
  const base = `/${locale}/organizations/${id}`;
  const posted = !['draft', 'pending_approval', 'approved'].includes(inv.status);
  const open = posted && !['voided', 'void_pending'].includes(inv.status) && inv.kind !== 'credit_note' && !isZero(inv.open);
  // G4: para birimli kasa/banka yalnız kendi para biriminde ödeme alır (K184).
  const cashAccounts = accounts.filter((a) => (a.subtype === 'cash_bank' || (inv.kind === 'bill' && a.subtype === 'credit_card'))
    && (!a.currency || a.currency === inv.currency));
  const baseCur = inv.baseCurrency ?? inv.currency;

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amount = String(form.get('amount') ?? '');
    if (!DECIMAL.test(amount.trim())) { setError(t(locale, 'ledger.error.invalid_amount')); return; }
    const reference = String(form.get('reference') ?? '').trim();
    const fxRate = inv!.exchangeRate ? rateOf(String(form.get('exchangeRate') ?? '')) : null;
    if (inv!.exchangeRate && !fxRate) { setError(t(locale, 'ledger.error.invalid_exchange_rate')); return; }
    const target = event.currentTarget;
    await act(async () => {
      await api.recordPayment(id, inv!.id, {
        date: String(form.get('date')), amount: toAmount(amount), cashAccountId: String(form.get('cashAccountId')),
        ...(reference ? { reference } : {}), ...(fxRate ? { exchangeRate: fxRate } : {}),
      });
      target.reset();
    });
  }

  async function createCreditNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payloadLines = linesPayload(cnLines);
    if (!payloadLines) { setError(t(locale, 'ledger.error.invalid_amount')); return; }
    const cnRate = String(form.get('exchangeRate') ?? '').trim();
    const fxRate = inv!.exchangeRate && cnRate ? rateOf(cnRate) : null;
    if (cnRate && !fxRate) { setError(t(locale, 'ledger.error.invalid_exchange_rate')); return; }
    setError(null);
    try {
      const cn = await api.createCreditNote(id, inv!.id, { issueDate: String(form.get('issueDate')), lines: payloadLines, ...(fxRate ? { exchangeRate: fxRate } : {}) });
      router.push(`${base}/invoices/${cn.id}`);
    } catch (e) { setError(errorText(locale, e)); }
  }

  const title = inv.number ?? inv.supplierReference ?? t(locale, 'inv.numberAtIssue');
  return (
    <div className="stack wide">
      <PageHead
        title={<>{t(locale, `inv.kind.${inv.kind}`)} · <span data-testid="inv-number">{title}</span></>}
        meta={(
          <p className="za-meta" data-testid="inv-status">
            <StatusBadge locale={locale} kind="invoice" status={inv.status} />{inv.overdue && <OverdueBadge locale={locale} />}
            <span>{inv.contact.name} · {inv.issueDate}{inv.dueDate ? ` → ${inv.dueDate}` : ''}</span>
          </p>
        )}
      />
      <SummaryCards locale={locale} cards={invoiceDetailCards(inv)} />
      {inv.originalInvoice && <p>{t(locale, 'inv.original')}: <Link href={`${base}/invoices/${inv.originalInvoice.id}`}>{inv.originalInvoice.number}</Link></p>}
      {inv.possibleDuplicates.length > 0 && (
        <div className="card warning" role="status" data-testid="inv-duplicates">
          <p>{t(locale, 'inv.duplicates')}</p>
          <ul>{inv.possibleDuplicates.map((d) => <li key={d.id}><Link href={`${base}/invoices/${d.id}`}>{d.supplierReference} · {d.issueDate} · {formatAmount(locale, d.total)}</Link> <StatusBadge locale={locale} kind="invoice" status={d.status} /></li>)}</ul>
        </div>
      )}
      {inv.staleTaxRates && <p className="card warning" role="status" data-testid="inv-stale-tax">{t(locale, 'tax.stale')}</p>}
      <TableScroll label={t(locale, 'inv.lines')}>
        <table data-testid="inv-lines">
          <thead><tr><th>{t(locale, 'inv.line.description')}</th><th>{t(locale, 'inv.line.account')}</th><th className="za-num">{t(locale, 'inv.line.quantity')}</th><th className="za-num">{t(locale, 'inv.line.unitPrice')}</th><th className="za-num">{t(locale, 'inv.line.amount')}</th></tr></thead>
          <tbody>
            {inv.lines.map((l) => (
              <tr key={l.lineNo}>
                <td>{l.description}{l.isTax && !l.tax && <span className="muted"> ({t(locale, 'inv.line.tax')})</span>}
                  {l.tax && <span className="muted"> · {t(locale, l.tax.overridden ? 'tax.line.overridden' : 'tax.line.computed', { amount: formatAmount(locale, l.tax.computed) })}</span>}</td>
                <td>{l.accountCode} {l.accountName}</td><td className="num">{l.quantity}</td>
                <td><Amount locale={locale} value={l.unitPrice} /></td><td><Amount locale={locale} value={l.amount} /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th colSpan={4}>{t(locale, 'inv.total')}</th><td data-testid="inv-total"><Amount locale={locale} value={inv.total} /> {inv.currency}</td></tr>
            {inv.exchangeRate && (
              <>
                <tr><th colSpan={4}>{t(locale, 'fx.rateView')}</th><td data-testid="inv-rate-view" className="num">1 {inv.currency} = {showFxRate(locale, inv.exchangeRate)} {baseCur}</td></tr>
                <tr><th colSpan={4}>{t(locale, 'fx.baseTotal', { base: baseCur })}</th><td data-testid="inv-base-total"><Amount locale={locale} value={inv.baseTotal ?? inv.total} /> {baseCur}</td></tr>
                {inv.settledBase && <tr><th colSpan={4}>{t(locale, 'fx.settled')}</th><td><Amount locale={locale} value={inv.settledBase} /> {baseCur}</td></tr>}
              </>
            )}
            {inv.kind !== 'credit_note' && <tr><th colSpan={4}>{t(locale, 'inv.paid')}</th><td><Amount locale={locale} value={inv.paid} /></td></tr>}
            {inv.kind === 'sales' && <tr><th colSpan={4}>{t(locale, 'inv.credited')}</th><td><Amount locale={locale} value={inv.credited} /></td></tr>}
            {inv.kind !== 'credit_note' && <tr><th colSpan={4}>{t(locale, 'inv.open')}</th><td data-testid="inv-open"><Amount locale={locale} value={inv.open} /></td></tr>}
          </tfoot>
        </table>
      </TableScroll>
      {inv.notes && <p className="muted">{inv.notes}</p>}
      <p>
        <Link href={`${base}/journal/${inv.journalEntryId}`} data-testid="inv-journal">{t(locale, 'inv.journal')}</Link>
        {inv.kind !== 'bill' && inv.number && <> · <a href={api.invoicePdfUrl(id, inv.id)} download data-testid="inv-pdf">{t(locale, 'inv.pdf')}</a></>}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        {writer && inv.status === 'draft' && (
          <>
            {inv.kind !== 'credit_note' && <Link className="button" href={`${base}/invoices/${inv.id}/edit`}>{t(locale, 'inv.edit')}</Link>}
            <button className="button primary" type="button" onClick={() => void act(() => api.invoiceAction(id, inv.id, 'post'))} data-testid="inv-issue">
              {t(locale, inv.kind === 'bill' ? 'inv.record' : 'inv.issue')}</button>
            <button className="button" type="button" onClick={() => void act(() => api.invoiceAction(id, inv.id, 'submit'))}>{t(locale, 'ledger.entry.submit')}</button>
          </>
        )}
        {approver && inv.status === 'pending_approval' && (
          <>
            <button className="button primary" type="button" onClick={() => void act(() => api.invoiceAction(id, inv.id, 'approve'))}>{t(locale, 'ledger.entry.approve')}</button>
            <button className="button" type="button" onClick={() => void act(() => api.invoiceAction(id, inv.id, 'reject'))}>{t(locale, 'ledger.entry.reject')}</button>
          </>
        )}
        {writer && inv.status === 'approved' && (
          <button className="button primary" type="button" onClick={() => void act(() => api.invoiceAction(id, inv.id, 'post'))}>{t(locale, inv.kind === 'bill' ? 'inv.record' : 'inv.issue')}</button>
        )}
        {writer && inv.status === 'issued' && (
          <span className="inline">
            <label>{t(locale, 'inv.voidDate')}<input type="date" value={voidDate} onChange={(e) => setVoidDate(e.target.value)} /></label>
            <button className="button" type="button" onClick={() => void act(() => api.voidInvoice(id, inv.id, voidDate))} data-testid="inv-void">{t(locale, 'inv.void')}</button>
          </span>
        )}
        {writer && inv.status === 'void_pending' && (
          // Reddedilen iptal yalnız ilk tarihiyle yeniden gönderilir (K72); farklı tarih API'de 409 ile reddedilir ve burada gösterilir.
          <span className="inline">
            <label>{t(locale, 'inv.voidDate')}<input type="date" value={voidDate} onChange={(e) => setVoidDate(e.target.value)} /></label>
            <button className="button" type="button" onClick={() => void act(() => api.voidInvoice(id, inv.id, voidDate))} data-testid="inv-void-resubmit">{t(locale, 'inv.voidResubmit')}</button>
          </span>
        )}
      </div>

      {inv.kind !== 'credit_note' && posted && (
        <section className="card stack">
          <h2>{t(locale, 'inv.payments')}</h2>
          {inv.payments.length === 0 ? <p className="muted">{t(locale, 'inv.payments.empty')}</p> : (
            <ul data-testid="inv-payments">
              {inv.payments.map((p) => (
                <li key={p.id}>
                  {p.date} · <Amount locale={locale} value={p.amount} /> {p.currency} <StatusBadge locale={locale} kind="payment" status={p.status} />{p.reference ? ` · ${p.reference}` : ''}
                  {p.exchangeRate && p.fxDifference && (
                    <span className="muted"> · {showFxRate(locale, p.exchangeRate)} · <Amount locale={locale} value={p.baseAmount ?? p.amount} /> {baseCur} · {t(locale, 'fx.difference')}: {p.fxDifference.startsWith('-') ? '' : '+'}<Amount locale={locale} value={p.fxDifference} /> {baseCur}
                      {!isZero(p.fxDifference) && ` (${t(locale, p.fxDifference.startsWith('-') ? 'fx.loss' : 'fx.gain')})`}</span>
                  )}
                  {writer && p.status === 'posted' && <> <button className="button" type="button" onClick={() => void act(() => api.voidPayment(id, p.id, today()))}>{t(locale, 'inv.void')}</button></>}
                  {approver && p.status === 'pending_approval' && <> <button className="button" type="button" onClick={() => void act(() => api.paymentAction(id, p.id, 'approve'))}>{t(locale, 'ledger.entry.approve')}</button></>}
                  {writer && p.status === 'approved' && <> <button className="button" type="button" onClick={() => void act(() => api.paymentAction(id, p.id, 'post'))}>{t(locale, 'ledger.entry.post')}</button></>}
                </li>
              ))}
            </ul>
          )}
          {writer && open && (
            <form className="inline" onSubmit={(e) => void recordPayment(e)} data-testid="payment-form">
              <label>{t(locale, 'inv.payment.date')}<input type="date" name="date" required defaultValue={today()} data-testid="pay-date" /></label>
              <label>{t(locale, 'inv.payment.amount')}<input name="amount" inputMode="decimal" required defaultValue={inv.open} data-testid="pay-amount" /></label>
              <label>{t(locale, 'inv.payment.account')}
                <select name="cashAccountId" required data-testid="pay-account">
                  <option value="">—</option>
                  {cashAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                </select></label>
              {inv.exchangeRate && (
                <label>{t(locale, 'fx.paymentRate', { currency: inv.currency, base: baseCur })}
                  <input name="exchangeRate" inputMode="decimal" required defaultValue={inputAmount(locale, inv.exchangeRate)} data-testid="pay-rate" /></label>
              )}
              <label>{t(locale, 'inv.payment.reference')}<input name="reference" maxLength={100} /></label>
              <button className="button primary" type="submit" data-testid="pay-save">{t(locale, inv.kind === 'bill' ? 'inv.payment.payment' : 'inv.payment.receipt')}</button>
              <span className="muted">{t(locale, 'inv.payment.note')}</span>
            </form>
          )}
        </section>
      )}

      {inv.kind === 'sales' && posted && (
        <section className="card stack">
          <h2>{t(locale, 'inv.creditNotes')}</h2>
          {inv.creditNotes.length > 0 && (
            <ul>{inv.creditNotes.map((c) => <li key={c.id}><Link href={`${base}/invoices/${c.id}`}>{c.number ?? t(locale, 'inv.numberAtIssue')}</Link> · <Amount locale={locale} value={c.total} /> <StatusBadge locale={locale} kind="invoice" status={c.status} /></li>)}</ul>
          )}
          {writer && open && (
            <form className="stack" onSubmit={(e) => void createCreditNote(e)} data-testid="credit-note-form">
              <label>{t(locale, 'inv.issueDate')}<input type="date" name="issueDate" required defaultValue={today()} /></label>
              {inv.exchangeRate && (
                <label>{t(locale, 'fx.creditRate', { currency: inv.currency, base: baseCur })}
                  <input name="exchangeRate" inputMode="decimal" placeholder={inputAmount(locale, inv.exchangeRate)} /></label>
              )}
              <LinesEditor locale={locale} lines={cnLines} setLines={setCnLines} accounts={lineAccounts(accounts, 'credit_note')} taxAccounts={taxAccountsOf(accounts)} />
              <div className="actions"><button className="button" type="submit" data-testid="cn-create">{t(locale, 'inv.creditNote.create')}</button></div>
            </form>
          )}
        </section>
      )}

      {inv.kind === 'bill' && (
        <section className="card stack">
          <h2>{t(locale, 'inv.attachments')}</h2>
          {inv.attachments.length === 0 ? <p className="muted">{t(locale, 'doc.attachments.empty')}</p> : (
            <ul data-testid="inv-attachments">
              {inv.attachments.map((a) => <li key={a.id}><a href={api.attachmentUrl(id, a.id)} download>{a.name}</a> <span className="muted">({Math.ceil(a.size / 1024)} KB)</span></li>)}
            </ul>
          )}
          {writer && (
            <span className="inline">
              <label>{t(locale, 'doc.attachments.add')}<input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" data-testid="inv-file" /></label>
              <button className="button" type="button" data-testid="inv-upload" onClick={() => {
                const file = fileRef.current?.files?.[0];
                if (file) void act(async () => { await api.uploadInvoiceAttachment(id, inv.id, file, file.name); if (fileRef.current) fileRef.current.value = ''; });
              }}>{t(locale, 'doc.attachments.upload')}</button>
            </span>
          )}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- yaşlandırma
export function AgingScreen({ locale, id }: { locale: Locale; id: string }) {
  const [kind, setKind] = useState<'receivable' | 'payable'>('receivable');
  const [asOf, setAsOf] = useState(today);
  const [data, setData] = useState<AgingReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    setError(null);
    api.aging(id, kind, asOf).then(setData, (e: unknown) => setError(errorText(locale, e)));
  }, [id, kind, asOf, locale]);
  const buckets = ['current', 'days_1_30', 'days_31_60', 'days_61_90', 'days_over_90', 'total'] as const;
  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'aging.title')} />
      <div className="subnav" role="tablist">
        {(['receivable', 'payable'] as const).map((k) => (
          <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? 'button primary' : 'button'} type="button" onClick={() => setKind(k)} data-testid={`tab-${k}`}>{t(locale, `aging.${k}`)}</button>
        ))}
      </div>
      <span className="inline">
        <label>{t(locale, 'aging.asOf')}<input type="date" value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} data-testid="aging-asof" /></label>
        <a className="button" href={api.reportCsvUrl(id, kind === 'receivable' ? 'ar-aging' : 'ap-aging', `asOf=${asOf}`)} download data-testid="aging-csv">{t(locale, 'aging.csv')}</a>
      </span>
      {error && <p className="error" role="alert">{error}</p>}
      {data && <SummaryCards locale={locale} cards={agingCards(data)} />}
      {data && (
        <>
        <TableScroll label={t(locale, 'aging.title')}>
          <table>
            <thead><tr><th>{t(locale, 'aging.contact')}</th>{buckets.map((b) => <th key={b} className="za-num">{t(locale, `aging.${b}`)}</th>)}</tr></thead>
            <tbody>
              {data.contacts.length === 0 && <tr><td colSpan={7} className="muted">{t(locale, 'aging.empty')}</td></tr>}
              {data.contacts.map((c) => (
                <tr key={c.contact.id}><td>{c.contact.name}</td>{buckets.map((b) => <td key={b}><Amount locale={locale} value={c[b]} /></td>)}</tr>
              ))}
            </tbody>
            <tfoot>
              <tr><th>{t(locale, 'aging.total')}</th>{buckets.map((b) => <td key={b} data-testid={`aging-${b}`}><Amount locale={locale} value={data.totals[b]} /></td>)}</tr>
              <tr><th>{t(locale, 'aging.ledger')}</th><td colSpan={5} /><td data-testid="aging-ledger"><Amount locale={locale} value={data.ledgerBalance} /></td></tr>
              <tr className={data.consistent ? '' : 'error'}><th>{t(locale, 'aging.difference')}</th><td colSpan={5} /><td data-testid="aging-difference"><Amount locale={locale} value={data.difference} /></td></tr>
            </tfoot>
          </table>
        </TableScroll>
        {!data.consistent && <p className="error" role="alert" data-testid="aging-inconsistent">{t(locale, 'aging.differenceNote')}</p>}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- fatura bilgileri
export function InvoiceProfileForm({ locale, id }: { locale: Locale; id: string }) {
  const [profile, setProfile] = useState<InvoiceProfile | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const { approver } = useOrg(id);
  useEffect(() => { api.invoiceProfile(id).then(setProfile, () => {}); }, [id]);
  if (!profile) return null;
  const fields = ['legalName', 'address', 'taxId', 'email', 'phone', 'footer'] as const;
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      setProfile(await api.updateInvoiceProfile(id, Object.fromEntries(fields.map((f) => [f, String(form.get(f) ?? '')]))));
      setMessage(t(locale, 'inv.profile.saved'));
    } catch (e) { setMessage(errorText(locale, e)); }
  }
  return (
    <section className="card stack">
      <h2>{t(locale, 'inv.profile.title')}</h2>
      <form className="stack" onSubmit={(e) => void onSubmit(e)} data-testid="invoice-profile">
        {fields.map((f) => (
          <label key={f}>{t(locale, `inv.profile.${f}`)}
            {f === 'address'
              ? <textarea name={f} rows={3} maxLength={500} defaultValue={profile[f]} disabled={!approver} />
              : <input name={f} maxLength={f === 'legalName' ? 300 : f === 'email' ? 320 : f === 'footer' ? 500 : 50} defaultValue={profile[f]} disabled={!approver} data-testid={`profile-${f}`} />}
          </label>
        ))}
        {approver && <div className="actions"><button className="button" type="submit" data-testid="profile-save">{t(locale, 'inv.profile.save')}</button></div>}
        {message && <p role="status">{message}</p>}
      </form>
    </section>
  );
}
