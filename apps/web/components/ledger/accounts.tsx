'use client';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { accountSubtypes, accountTypes, supportedCurrencies, type AccountType } from '@accrora/core';
import type { Account, ChartTemplate } from '@accrora/api-client';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { EmptyState, PageHead, StatusBadge, TableScroll } from '../app/ui.tsx';
import { errorText } from './common.tsx';

export function AccountsScreen({ locale, id }: { locale: Locale; id: string }) {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [templates, setTemplates] = useState<ChartTemplate[]>([]);
  const [templateKey, setTemplateKey] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [type, setType] = useState<AccountType>('expense');
  const [subtype, setSubtype] = useState('');
  const [baseCurrency, setBaseCurrency] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setAccounts(await api.listAccounts(id));
    } catch (e) {
      setError(errorText(locale, e));
    }
  }, [id, locale]);

  useEffect(() => {
    void load();
    api.getOrganization(id).then((o) => setBaseCurrency(o.baseCurrency), () => {});
    api.listChartTemplates().then((list) => {
      setTemplates(list);
      setTemplateKey(list[0]?.key ?? '');
    }, () => {});
  }, [load]);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      await load();
    } catch (e) {
      setError(errorText(locale, e));
    }
  }

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await run(async () => {
      await api.createAccount(id, {
        code: String(data.get('code')), name: String(data.get('name')),
        type, subtype: String(data.get('subtype')),
        ...(data.get('currency') ? { currency: String(data.get('currency')) } : {}),
      });
      form.reset();
    });
  }

  const selected = templates.find((x) => x.key === templateKey);
  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'ledger.accounts.title')} />
      {error && <p className="error" role="alert">{error}</p>}
      {accounts && accounts.length === 0 && (
        <section className="card stack">
          <EmptyState icon="accounts" text={t(locale, 'ledger.accounts.empty')} />
          <h2>{t(locale, 'ledger.template.title')}</h2>
          <select value={templateKey} aria-label={t(locale, 'ledger.template.title')} onChange={(e) => { setTemplateKey(e.target.value); setConfirmed(false); }}>
            {templates.map((x) => <option key={x.key} value={x.key}>{x.name[locale]}</option>)}
          </select>
          {selected && (
            <>
              <p className="muted">{t(locale, 'ledger.template.preview', { count: selected.accounts.length })}</p>
              <TableScroll label={t(locale, 'ledger.template.title')}>
                <table>
                  <tbody>
                    {selected.accounts.map((a) => (
                      <tr key={a.code}><td>{a.code}</td><td>{a.name[locale]}</td><td>{t(locale, `ledger.type.${a.type}`)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
              <label className="check">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                {t(locale, 'ledger.template.confirm')}
              </label>
              <button className="button primary" type="button" disabled={!confirmed}
                onClick={() => void run(() => api.applyTemplate(id, templateKey))}>
                {t(locale, 'ledger.template.apply')}
              </button>
            </>
          )}
        </section>
      )}
      {accounts && accounts.length > 0 && (
        <TableScroll label={t(locale, 'ledger.accounts.title')}>
          <table>
            <thead>
              <tr>
                <th>{t(locale, 'ledger.account.code')}</th><th>{t(locale, 'ledger.account.name')}</th>
                <th>{t(locale, 'ledger.account.type')}</th><th>{t(locale, 'ledger.account.subtype')}</th><th>{t(locale, 'ledger.account.normalBalance')}</th>
                <th>{t(locale, 'ledger.account.status')}</th><th></th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} className={a.status === 'archived' ? 'muted' : ''}>
                  <td>{a.code}</td>
                  <td><Link href={`/${locale}/organizations/${id}/accounts/${a.id}`}>{a.name}</Link>{a.currency && <span className="muted"> ({a.currency})</span>}</td>
                  <td>{t(locale, `ledger.type.${a.type}`)}</td>
                  <td>{t(locale, `subtype.${a.subtype}` as MessageKey)}</td>
                  <td>{t(locale, `ledger.normal.${a.normalBalance}`)}</td>
                  <td><StatusBadge locale={locale} kind="account" status={a.status} /></td>
                  <td>
                    <button className="linklike" type="button"
                      onClick={() => void run(() => api.archiveAccount(id, a.id, a.status === 'active'))}>
                      {t(locale, a.status === 'active' ? 'ledger.account.archive' : 'ledger.account.unarchive')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      <form className="stack card" onSubmit={onCreate}>
        <h2>{t(locale, 'ledger.account.create')}</h2>
        <label>{t(locale, 'ledger.account.code')}<input name="code" required pattern="[0-9A-Za-z.\-]{1,20}" /></label>
        <label>{t(locale, 'ledger.account.name')}<input name="name" required maxLength={200} /></label>
        <label>
          {t(locale, 'ledger.account.type')}
          <select value={type} onChange={(e) => { setType(e.target.value as AccountType); setSubtype(''); }}>
            {accountTypes.map((x) => <option key={x} value={x}>{t(locale, `ledger.type.${x}`)}</option>)}
          </select>
        </label>
        <label>
          {t(locale, 'ledger.account.subtype')}
          <select name="subtype" value={subtype || accountSubtypes[type][0]} onChange={(e) => setSubtype(e.target.value)}>
            {accountSubtypes[type].map((x) => <option key={x} value={x}>{t(locale, `subtype.${x}` as MessageKey)}</option>)}
          </select>
        </label>
        {['cash_bank', 'credit_card'].includes(subtype || accountSubtypes[type][0]!) && (
          // G4 (K184): yalnız kasa/banka ve kredi kartı yabancı parada tutulabilir.
          <label>
            {t(locale, 'fx.accountCurrency')}
            <select name="currency" defaultValue="">
              <option value="">{t(locale, 'fx.accountCurrency.base', { base: baseCurrency })}</option>
              {supportedCurrencies.filter((c) => c !== baseCurrency).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <span className="muted">{t(locale, 'fx.accountCurrency.help')}</span>
          </label>
        )}
        <button className="button primary" type="submit">{t(locale, 'ledger.account.create')}</button>
      </form>
    </div>
  );
}
