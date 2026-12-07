'use client';
// Vergi oranları (G3, K172–K178): şirketin kendi tanımladığı oranlar, tarihli sürümler, arşiv; vergi özeti (yalnız defterden).
// Ülke kuralı ve hazır oran yok; "doğrulandı/uyumlu" iddiası yok. Hesap ve yuvarlama çekirdekte (packages/core/src/tax.ts).
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Account, Organization, TaxRate, TaxSummary } from '@accrora/api-client';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { EmptyState, PageHead, TableScroll } from '../app/ui.tsx';
import { Amount, errorText, today } from './common.tsx';

const KINDS = ['vat', 'gst', 'sales_tax', 'other'] as const;
/** Vergi hesabı olabilecek hesaplar (veritabanı kuralı app.is_tax_account ile aynı). */
export const taxRateAccounts = (accounts: Account[]) => accounts.filter((a) => a.status === 'active'
  && ((a.type === 'liability' && ['tax_payable', 'accrued', 'other_liability'].includes(a.subtype))
    || (a.type === 'asset' && ['other_asset', 'prepayment'].includes(a.subtype))));
/** Oran girişi: TR virgülü kabul edilir, API noktalı metin alır. */
const rateText = (v: string) => v.trim().replace(',', '.');
/** Ekranda oran: TR'de virgül. */
export const showRate = (locale: Locale, rate: string) => (locale === 'tr' ? rate.replace('.', ',') : rate);

/** Belge tarihinde geçerli sürüm (sunucunun seçtiğiyle aynı kural, K175). */
export function versionOn(rate: TaxRate, date: string) {
  return rate.versions.filter((v) => v.effectiveFrom <= date).at(-1) ?? null;
}

export function TaxNote({ locale }: { locale: Locale }) {
  return <p className="muted" data-testid="tax-note">{t(locale, 'tax.note')}</p>;
}

export function TaxRatesEntryCard({ locale, id }: { locale: Locale; id: string }) {
  return (
    <section className="card stack" aria-labelledby="tax-entry-title" data-testid="tax-entry">
      <h2 id="tax-entry-title">{t(locale, 'tax.settings.title')}</h2>
      <p>{t(locale, 'tax.settings.text')}</p>
      <p><a className="button" href={`/${locale}/organizations/${id}/tax-rates`}>{t(locale, 'tax.settings.link')}</a></p>
    </section>
  );
}

function VersionForm({ locale, id, rate, accounts, onSaved }: { locale: Locale; id: string; rate: TaxRate; accounts: Account[]; onSaved: (r: TaxRate) => void }) {
  const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setError(null);
    try {
      onSaved(await api.addTaxRateVersion(id, rate.id, {
        rate: rateText(String(f.get('rate') ?? '')), accountId: String(f.get('accountId') ?? ''), effectiveFrom: String(f.get('effectiveFrom') ?? ''),
      }));
    } catch (e) { setError(errorText(locale, e)); }
  }
  const last = rate.versions.at(-1);
  return (
    <form className="inline" onSubmit={(e) => void submit(e)} aria-label={`${t(locale, 'tax.newVersion')}: ${rate.name}`}>
      <label>{t(locale, 'tax.rate')}<input name="rate" inputMode="decimal" required maxLength={8} /></label>
      <label>{t(locale, 'tax.account')}
        <select name="accountId" required defaultValue={last?.accountId ?? ''}>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
        </select></label>
      <label>{t(locale, 'tax.effectiveFrom')}<input type="date" name="effectiveFrom" required /></label>
      <button className="button" type="submit">{t(locale, 'tax.newVersion')}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

export function TaxRatesScreen({ locale, id }: { locale: Locale; id: string }) {
  const [rates, setRates] = useState<TaxRate[] | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [org, setOrg] = useState<Organization | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const manager = !!org && ['owner', 'admin'].includes(org.role);
  const load = useCallback(() => {
    api.listTaxRates(id).then(setRates, (e: unknown) => setError(errorText(locale, e)));
  }, [id, locale]);
  useEffect(() => {
    load();
    api.listAccounts(id).then(setAccounts, () => {});
    api.getOrganization(id).then(setOrg, () => {});
  }, [id, load]);
  const taxAccounts = taxRateAccounts(accounts);
  const done = () => { setSaved(true); load(); };

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const f = new FormData(form);
    setError(null);
    setSaved(false);
    try {
      await api.createTaxRate(id, {
        name: String(f.get('name') ?? '').trim(), kind: String(f.get('kind')) as (typeof KINDS)[number], rate: rateText(String(f.get('rate') ?? '')),
        accountId: String(f.get('accountId') ?? ''), effectiveFrom: String(f.get('effectiveFrom') ?? ''),
      });
      form.reset();
      done();
    } catch (e) { setError(errorText(locale, e)); }
  }
  async function archive(rate: TaxRate) {
    setError(null);
    try { await api.setTaxRateArchived(id, rate.id, rate.status === 'active'); done(); } catch (e) { setError(errorText(locale, e)); }
  }

  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'tax.title')} />
      <div className="card stack">
        <TaxNote locale={locale} />
        <p className="muted">{t(locale, 'tax.rounding')}</p>
      </div>
      {manager ? (
        <form className="card stack" onSubmit={(e) => void create(e)} data-testid="tax-rate-form" aria-labelledby="tax-add-title">
          <h2 id="tax-add-title">{t(locale, 'tax.add')}</h2>
          <div className="inline">
            <label>{t(locale, 'tax.name')}<input name="name" required maxLength={100} data-testid="tax-rate-name" /></label>
            <label>{t(locale, 'tax.kind')}
              <select name="kind" defaultValue="vat" data-testid="tax-rate-kind">
                {KINDS.map((k) => <option key={k} value={k}>{t(locale, `tax.kind.${k}` as MessageKey)}</option>)}
              </select></label>
            <label>{t(locale, 'tax.rate')}<input name="rate" inputMode="decimal" required maxLength={8} data-testid="tax-rate-rate" /></label>
            <label>{t(locale, 'tax.account')}
              <select name="accountId" required data-testid="tax-rate-account">
                <option value="">—</option>
                {taxAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </select></label>
            <label>{t(locale, 'tax.effectiveFrom')}<input type="date" name="effectiveFrom" required defaultValue={today()} data-testid="tax-rate-from" /></label>
          </div>
          <div className="actions"><button className="button primary" type="submit" data-testid="tax-rate-save">{t(locale, 'tax.add')}</button></div>
        </form>
      ) : org && <p className="muted">{t(locale, 'tax.managersOnly')}</p>}
      {saved && <p role="status">{t(locale, 'tax.saved')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {rates && rates.length === 0 && <EmptyState icon="reports" text={t(locale, 'tax.empty')} />}
      {rates && rates.length > 0 && (
        <TableScroll label={t(locale, 'tax.title')}>
          <table data-testid="tax-rates-table">
            <thead><tr>
              <th>{t(locale, 'tax.name')}</th><th>{t(locale, 'tax.kind')}</th><th className="za-num">{t(locale, 'tax.current')}</th>
              <th>{t(locale, 'tax.account')}</th><th>{t(locale, 'tax.versions')}</th><th>{t(locale, 'tax.status')}</th>
            </tr></thead>
            <tbody>
              {rates.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>{t(locale, `tax.kind.${r.kind}` as MessageKey)}</td>
                  <td className="num">{r.current ? `${showRate(locale, r.current.rate)}%` : t(locale, 'tax.noCurrent')}</td>
                  <td>{r.current ? `${r.current.accountCode} ${r.current.accountName}` : ''}</td>
                  <td>
                    <ul className="plain">
                      {r.versions.map((v) => <li key={v.id}>{v.effectiveFrom}: {showRate(locale, v.rate)}% · {v.accountCode}</li>)}
                    </ul>
                    {manager && r.status === 'active' && <VersionForm locale={locale} id={id} rate={r} accounts={taxAccounts} onSaved={done} />}
                  </td>
                  <td>
                    {t(locale, `tax.status.${r.status}`)}
                    {manager && <> <button className="button" type="button" onClick={() => void archive(r)}>{t(locale, r.status === 'active' ? 'tax.archive' : 'tax.unarchive')}</button></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      <p className="muted">{t(locale, 'tax.versionHelp')}</p>
    </div>
  );
}

// ---------------------------------------------------------------- vergi özeti (A32)
export function TaxSummaryBody({ locale, id, from, to }: { locale: Locale; id: string; from: string; to: string }) {
  const [data, setData] = useState<TaxSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    setError(null);
    if (!from || !to) return;
    api.taxSummary(id, from, to).then(setData, (e: unknown) => setError(errorText(locale, e)));
  }, [id, from, to, locale]);
  return (
    <section className="stack" aria-labelledby="tax-summary-title" data-testid="tax-summary">
      <h2 id="tax-summary-title">{t(locale, 'tax.summary.title')}</h2>
      <p className="muted">{t(locale, 'tax.summary.note')}</p>
      <TaxNote locale={locale} />
      {error && <p className="error" role="alert">{error}</p>}
      {data && data.rows.length === 0 && <p>{t(locale, 'tax.summary.empty')}</p>}
      {data && (
        <TableScroll label={t(locale, 'tax.summary.title')}>
          <table>
            <thead><tr>
              <th>{t(locale, 'tax.name')}</th><th>{t(locale, 'tax.account')}</th>
              <th className="za-num">{t(locale, 'tax.summary.collected')}</th><th className="za-num">{t(locale, 'tax.summary.paid')}</th>
              <th className="za-num">{t(locale, 'tax.summary.other')}</th><th className="za-num">{t(locale, 'tax.summary.net')}</th>
            </tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={`${r.versionId ?? '-'}-${r.accountId}`}>
                  <td>{r.name === null ? t(locale, 'tax.summary.noRate') : `${r.name} (${showRate(locale, r.rate ?? '')}%)`}</td>
                  <td>{r.accountCode} {r.accountName}</td>
                  <td><Amount locale={locale} value={r.collected} /></td><td><Amount locale={locale} value={r.paid} /></td>
                  <td><Amount locale={locale} value={r.other} /></td><td><Amount locale={locale} value={r.net} /></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><th colSpan={2}>{t(locale, 'tax.summary.total')}</th>
                <td data-testid="tax-summary-collected"><Amount locale={locale} value={data.totals.collected} /></td>
                <td data-testid="tax-summary-paid"><Amount locale={locale} value={data.totals.paid} /></td>
                <td><Amount locale={locale} value={data.totals.other} /></td>
                <td data-testid="tax-summary-net"><Amount locale={locale} value={data.totals.net} /></td></tr>
              <tr><th colSpan={5}>{t(locale, 'tax.summary.ledger')}</th><td><Amount locale={locale} value={data.ledgerTotal} /></td></tr>
              <tr className={data.consistent ? '' : 'error'}><th colSpan={5}>{t(locale, 'tax.summary.difference')}</th>
                <td data-testid="tax-summary-difference"><Amount locale={locale} value={data.difference} /></td></tr>
            </tfoot>
          </table>
        </TableScroll>
      )}
    </section>
  );
}
