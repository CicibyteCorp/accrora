'use client';
import { useCallback, useEffect, useState } from 'react';
import type { Account, LedgerSettings } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { PageHead } from '../app/ui.tsx';
import { errorText } from './common.tsx';
import { InvoiceProfileForm } from './invoicing.tsx';
import { ExportDataPanel } from './export-data.tsx';
import { ImportEntryCard } from './import-wizard.tsx';
import { BankEntryCard } from './bank.tsx';
import { TaxRatesEntryCard } from './tax-rates.tsx';
import { CountryPackEntryCard } from './country-pack.tsx';
import { OrganizationLogoPanel } from '../organization-logo.tsx';
import { OrganizationSettingsPanel } from '../organization-settings.tsx';
import { PlanUsageCard } from './plan-usage.tsx';

export function LedgerSettingsScreen({ locale, id }: { locale: Locale; id: string }) {
  const [settings, setSettings] = useState<LedgerSettings | null>(null);
  const [lockDate, setLockDate] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [fxAccount, setFxAccount] = useState('');
  const [fxSaved, setFxSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      const s = await api.ledgerSettings(id);
      setSettings(s);
      setLockDate(s.lockedThrough ?? '');
      setFxAccount(s.fxAccountId ?? '');
    } catch (e) {
      setError(errorText(locale, e));
    }
  }, [id, locale]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api.listAccounts(id).then(setAccounts, () => {}); }, [id]);
  // G4 (K183): kur farkı hesabı yalnız etkin diğer gelir / diğer gider hesabı.
  const fxCandidates = accounts.filter((a) => a.status === 'active'
    && ((a.type === 'income' && a.subtype === 'other_income') || (a.type === 'expense' && a.subtype === 'other_expense')));

  async function run(fn: () => Promise<LedgerSettings>) {
    setError(null);
    setSaved(false);
    try {
      const s = await fn();
      setSettings(s);
      setLockDate(s.lockedThrough ?? '');
      setReason('');
      setSaved(true);
    } catch (e) {
      setError(errorText(locale, e));
    }
  }

  if (!settings) return error ? <p className="error" role="alert">{error}</p> : <p>{t(locale, 'common.loading')}</p>;
  const reopening = settings.lockedThrough !== null && (lockDate === '' || lockDate < settings.lockedThrough);
  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'ledger.settings.title')} meta={<p className="za-meta">{t(locale, 'ledger.settings.baseCurrency', { currency: settings.baseCurrency })}</p>} />
      <OrganizationSettingsPanel locale={locale} id={id} />
      <OrganizationLogoPanel locale={locale} id={id} />
      <PlanUsageCard locale={locale} id={id} />
      <label className="check card stack">
        <input type="checkbox" checked={settings.requireApproval}
          onChange={(e) => void run(() => api.setRequireApproval(id, e.target.checked))} />
        {t(locale, 'ledger.settings.requireApproval')}
      </label>
      <label className="card stack">
        {t(locale, 'ledger.settings.fiscalYearStartMonth')}
        <select value={settings.fiscalYearStartMonth} onChange={(e) => void run(() => api.setFiscalYearStartMonth(id, Number(e.target.value)))}>
          {[...Array(12)].map((_, i) => (
            <option key={i + 1} value={i + 1}>{new Intl.DateTimeFormat(locale, { month: 'long' }).format(new Date(2000, i, 1))}</option>
          ))}
        </select>
      </label>
      <div className="card stack">
        <label>
          {t(locale, 'ledger.settings.lockDate')}
          <input type="date" value={lockDate} onChange={(e) => setLockDate(e.target.value)} />
        </label>
        {!settings.lockedThrough && <p className="muted">{t(locale, 'ledger.settings.notLocked')}</p>}
        {reopening && (
          <label>{t(locale, 'ledger.settings.reopenReason')}<input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} required /></label>
        )}
        <button className="button primary" type="button"
          onClick={() => void run(() => api.setLockDate(id, lockDate || null, reopening ? reason : undefined))}>
          {t(locale, 'ledger.settings.save')}
        </button>
      </div>
      <div className="card stack">
        <label>{t(locale, 'fx.account.title')}
          <select value={fxAccount} onChange={(e) => { setFxAccount(e.target.value); setFxSaved(false); }} data-testid="fx-account">
            <option value="">{t(locale, 'fx.account.none')}</option>
            {fxCandidates.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
          </select>
        </label>
        <p className="muted">{t(locale, 'fx.account.help')}</p>
        <div className="actions">
          <button className="button primary" type="button" data-testid="fx-account-save"
            onClick={() => void run(async () => { const s = await api.setFxAccount(id, fxAccount || null); setFxSaved(true); return s; })}>
            {t(locale, 'fx.account.save')}
          </button>
          {fxSaved && <span role="status" data-testid="fx-account-status">{t(locale, 'fx.account.saved')}</span>}
        </div>
      </div>
      {saved && <p role="status">✓</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <InvoiceProfileForm locale={locale} id={id} />
      <TaxRatesEntryCard locale={locale} id={id} />
      <CountryPackEntryCard locale={locale} id={id} />
      <ExportDataPanel locale={locale} id={id} />
      <ImportEntryCard locale={locale} id={id} />
      <BankEntryCard locale={locale} id={id} />
    </div>
  );
}
