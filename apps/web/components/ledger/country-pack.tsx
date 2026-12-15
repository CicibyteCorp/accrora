'use client';
// Ülke paketi (K187–K193): resmî kaynaklı öneriler. Kabul edilmemiş paket önizlemedir; sürüm yalnız açık kabulle değişir
// (beklenen sürüm gönderilir, sessiz geçiş yok). Benimsenen öğe şirketin kendi kaydı olur; mevcut kayıtlara dokunulmaz.
// Her öğede kaynak bağlantısı ve "Bu kural yanlış mı?" düzeltme talebi (paket, sürüm ve öğe kimliğiyle).
import { useCallback, useEffect, useState } from 'react';
import type { Account, CountryPackItem, CountryPackState } from '@accrora/api-client';
import { supportNewTicketHref } from '@accrora/core';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { PageHead, TableScroll } from '../app/ui.tsx';
import { errorText } from './common.tsx';
import { showRate, taxRateAccounts } from './tax-rates.tsx';

type Item<K extends CountryPackItem['kind']> = Extract<CountryPackItem, { kind: K }>;

export function CountryPackEntryCard({ locale, id }: { locale: Locale; id: string }) {
  return (
    <section className="card stack" aria-labelledby="pack-entry-title" data-testid="pack-entry">
      <h2 id="pack-entry-title">{t(locale, 'pack.entry.title')}</h2>
      <p>{t(locale, 'pack.entry.text')}</p>
      <p><a className="button" href={`/${locale}/organizations/${id}/country-pack`}>{t(locale, 'pack.entry.link')}</a></p>
    </section>
  );
}

function Status({ locale, item }: { locale: Locale; item: CountryPackItem }) {
  return (
    <span data-testid={`pack-status-${item.id}`}>
      {t(locale, `pack.status.${item.status}` as MessageKey)}
    </span>
  );
}

/** Kaynak bağlantısı ve düzeltme talebi; her öğe satırında. */
function ItemLinks({ locale, id, item, state }: { locale: Locale; id: string; item: CountryPackItem; state: CountryPackState }) {
  const source = state.sources.find((s) => s.id === item.sourceId);
  const from = `/${locale}/organizations/${id}/country-pack`;
  const label = item.kind === 'account' ? `${item.code} ${item.name[locale]}` : item.name[locale];
  return (
    <span>
      {source && (
        <a href={source.url} target="_blank" rel="noopener noreferrer" data-testid={`pack-source-${item.id}`}
          aria-label={`${source.publishedIn} (${t(locale, 'pack.source')}: ${label})`}>
          {source.publishedIn}
        </a>
      )}
      {' · '}
      <a href={supportNewTicketHref(locale, { type: 'correction', ref: item.ref, from })} data-testid={`pack-wrong-${item.id}`}
        aria-label={`${t(locale, 'pack.wrong')} (${label})`}>
        {t(locale, 'pack.wrong')}
      </a>
    </span>
  );
}

export function CountryPackScreen({ locale, id }: { locale: Locale; id: string }) {
  const [state, setState] = useState<CountryPackState | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [manager, setManager] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [taxAccount, setTaxAccount] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, a] = await Promise.all([api.getCountryPack(id), api.listAccounts(id)]);
      setState(s);
      setAccounts(a);
    } catch (e) { setError(errorText(locale, e)); }
  }, [id, locale]);
  useEffect(() => {
    void load();
    api.getOrganization(id).then((o) => setManager(o.role === 'owner' || o.role === 'admin'), () => {});
  }, [id, load]);

  async function run(fn: () => Promise<string[]>) {
    setBusy(true);
    setError(null);
    setMessage([]);
    try {
      setMessage(await fn());
      await load();
    } catch (e) {
      setError(errorText(locale, e));
      await load();
    } finally { setBusy(false); }
  }
  const accept = (version: string) => run(async () => {
    if (!state?.available && !state?.current) return [];
    const packId = state.current?.packId ?? state.available!.packId;
    // Beklenen sürüm: ekranda gördüğümüz kabul edilmiş sürüm (araya başka kabul girerse sunucu çakışma döner).
    await api.acceptCountryPack(id, { packId, version, expectedVersion: state.current?.version ?? null, confirm: true });
    return [t(locale, 'pack.accepted')];
  });
  const adopt = (items: { id: string; accountId?: string }[]) => run(async () => {
    if (!state?.current) return [];
    const r = await api.adoptCountryPackItems(id, { packId: state.current.packId, version: state.current.version, items, confirm: true });
    setSelected(new Set());
    return [
      t(locale, 'pack.adopted', { count: r.adopted.length }),
      ...r.skipped.map((s) => t(locale, `pack.skipped.${s.reason}` as MessageKey, { id: s.id })),
    ];
  });

  if (!state) {
    return (
      <div className="stack wide">
        <PageHead title={t(locale, 'pack.title')} />
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    );
  }
  const packName = state.available?.name[locale] ?? state.current?.packId ?? '';
  const canAdopt = manager && !!state.current && !busy;
  const rates = state.items.filter((i): i is Item<'tax_rate'> => i.kind === 'tax_rate');
  const accountItems = state.items.filter((i): i is Item<'account'> => i.kind === 'account');
  const settings = state.items.filter((i): i is Item<'setting'> => i.kind === 'setting');
  const infoItems = state.items.filter((i): i is Item<'info'> => i.kind === 'info');
  // Pakete özgü başlıklar (K199): ör. ABD "eyalet satış vergisi", TR "KDV"; yoksa genel metin.
  const L = state.labels;
  const taxAccounts = taxRateAccounts(accounts);
  const toggle = (itemId: string, on: boolean) => setSelected((s) => {
    const next = new Set(s);
    if (on) next.add(itemId); else next.delete(itemId);
    return next;
  });

  // Form grupları (K212): şirket türüne uyan grup önce, diğerleri katlanır; tür seçilmemişse hepsi açık.
  const groups = state.accountGroups;
  const inGroup = (g: (typeof groups)[number]) => accountItems.filter((a) => a.code.startsWith(g.codePrefix));
  const mine = state.entityType ? groups.filter((g) => g.entityTypes.includes(state.entityType!)) : [];
  const others = groups.filter((g) => !mine.includes(g));
  // "Tümünü seç" yalnız şirket türünüze uyan formları seçer (tür bilinmiyorsa bütün öneriler).
  const openAccounts = (mine.length ? mine.flatMap(inGroup) : accountItems).filter((i) => i.status === 'available').map((i) => i.id);
  const accountTable = (list: Item<'account'>[], testId: string, label: string) => (
    <TableScroll label={label}>
      <table data-testid={testId}>
        <thead><tr>
          <th>{t(locale, 'pack.code')}</th><th>{t(locale, 'pack.name')}</th><th>{t(locale, 'pack.type')}</th>
          <th>{t(locale, 'pack.source')}</th><th>{t(locale, 'pack.status')}</th>
        </tr></thead>
        <tbody>
          {list.map((a) => (
            <tr key={a.id}>
              <td>
                {canAdopt && a.status === 'available'
                  ? <label className="check"><input type="checkbox" checked={selected.has(a.id)} data-testid={`pack-account-${a.code}`}
                    onChange={(e) => toggle(a.id, e.currentTarget.checked)} /> {a.code}</label>
                  : a.code}
              </td>
              <td>{a.name[locale]}</td>
              <td>{t(locale, `ledger.type.${a.type}` as MessageKey)}</td>
              <td><ItemLinks locale={locale} id={id} item={a} state={state} /></td>
              <td><Status locale={locale} item={a} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
  const groupSection = (g: (typeof groups)[number], yours: boolean) => (
    <section key={g.id} className="stack" aria-labelledby={`pack-group-${g.id}`} data-testid={`pack-group-${g.id}`}>
      <h3 id={`pack-group-${g.id}`}>{g.title[locale]}{yours && <> · <span className="muted">{t(locale, 'pack.group.yours')}</span></>}</h3>
      {g.help && <p className="muted">{g.help[locale]}</p>}
      {accountTable(inGroup(g), `pack-accounts-${g.id}`, g.title[locale])}
    </section>
  );

  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'pack.title')} />
      <div className="card stack">
        <p data-testid="pack-notice"><strong>{state.labels.notice?.[locale] ?? t(locale, 'pack.notice')}</strong></p>
        {!state.available && !state.current && <p className="muted" data-testid="pack-none">{t(locale, 'pack.noPack')}</p>}
        {state.preview && state.available && (
          <>
            <p data-testid="pack-preview">{t(locale, 'pack.preview', { name: packName, version: state.version })}</p>
            <p className="muted">{t(locale, 'pack.acceptHelp')}</p>
            {manager
              ? <div className="actions"><button className="button primary" type="button" disabled={busy} data-testid="pack-accept"
                onClick={() => void accept(state.version)}>{t(locale, 'pack.accept')}</button></div>
              : <p className="muted">{t(locale, 'pack.managersOnly')}</p>}
          </>
        )}
        {state.current && (
          <p data-testid="pack-current">{t(locale, 'pack.current', { name: packName, version: state.current.version, date: state.releasedAt ?? '' })}</p>
        )}
        {!manager && state.current && <p className="muted">{t(locale, 'pack.managersOnly')}</p>}
      </div>

      {state.scopeNotes.length > 0 && (
        <section className="card stack" aria-labelledby="pack-scope-title" data-testid="pack-scope-notes">
          <h2 id="pack-scope-title">{t(locale, 'pack.scopeNotes')}</h2>
          <ul className="plain">{state.scopeNotes.map((n, i) => <li key={i}>{n[locale]}</li>)}</ul>
        </section>
      )}

      {state.update && (
        <section className="card stack" aria-labelledby="pack-update-title" data-testid="pack-update">
          <h2 id="pack-update-title">{t(locale, 'pack.update.title', { version: state.update.version })}</h2>
          <p>{t(locale, 'pack.update.text')}</p>
          <ul className="plain">{state.update.changes.map((c, i) => <li key={i}>{c[locale]}</li>)}</ul>
          {(['added', 'removed', 'changed'] as const).map((k) => state.update!.diff[k].length > 0 && (
            <p key={k}><strong>{t(locale, `pack.update.${k}`)}:</strong> {state.update!.diff[k].join(', ')}</p>
          ))}
          {manager && <div className="actions"><button className="button primary" type="button" disabled={busy} data-testid="pack-update-accept"
            onClick={() => void accept(state.update!.version)}>{t(locale, 'pack.update.accept')}</button></div>}
        </section>
      )}

      {message.length > 0 && <div role="status">{message.map((m, i) => <p key={i}>{m}</p>)}</div>}
      {error && <p className="error" role="alert">{error}</p>}

      {rates.length > 0 && (
        <section className="stack" aria-labelledby="pack-rates-title">
          <h2 id="pack-rates-title">{state.labels.taxRates?.[locale] ?? t(locale, 'pack.taxRates')}</h2>
          <p className="muted">{L.taxRatesHelp?.[locale] ?? t(locale, 'pack.taxRatesHelp')}</p>
          {canAdopt && taxAccounts.length === 0 && <p className="muted">{L.noTaxAccount?.[locale] ?? t(locale, 'pack.noTaxAccount')}</p>}
          <TableScroll label={state.labels.taxRates?.[locale] ?? t(locale, 'pack.taxRates')}>
            <table data-testid="pack-rates">
              <thead><tr>
                <th>{t(locale, 'pack.item')}</th><th className="za-num">{t(locale, 'pack.rate')}</th><th>{t(locale, 'pack.validFrom')}</th>
                <th>{t(locale, 'pack.scope')}</th><th>{t(locale, 'pack.source')}</th><th>{t(locale, 'pack.status')}</th>
              </tr></thead>
              <tbody>
                {rates.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name[locale]}</td>
                    <td className="num">{showRate(locale, r.rate)}%</td>
                    <td>{r.validFrom}{r.validTo ? ` – ${r.validTo}` : ''}</td>
                    <td>{r.scope[locale]}</td>
                    <td><ItemLinks locale={locale} id={id} item={r} state={state} /></td>
                    <td>
                      <Status locale={locale} item={r} />
                      {r.adoptedVersion && r.adoptedVersion !== state.version && <> ({t(locale, 'pack.adoptedIn', { version: r.adoptedVersion })})</>}
                      {canAdopt && r.status === 'available' && taxAccounts.length > 0 && (
                        <span className="inline">
                          <label>{t(locale, 'pack.taxAccount')}
                            <select value={taxAccount[r.id] ?? ''} data-testid={`pack-vat-account-${r.id}`}
                              onChange={(e) => { const v = e.currentTarget.value; setTaxAccount((m) => ({ ...m, [r.id]: v })); }}>
                              <option value="">{t(locale, 'pack.selectAccount')}</option>
                              {taxAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                            </select>
                          </label>
                          <button className="button" type="button" disabled={!taxAccount[r.id]} data-testid={`pack-vat-adopt-${r.id}`}
                            onClick={() => void adopt([{ id: r.id, accountId: taxAccount[r.id]! }])}>{t(locale, 'pack.adopt')}</button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        </section>
      )}

      {accountItems.length > 0 && (
        <section className="stack" aria-labelledby="pack-accounts-title">
          <h2 id="pack-accounts-title">{state.labels.accounts?.[locale] ?? t(locale, 'pack.accounts')}</h2>
          <p className="muted">{t(locale, 'pack.accountsHelp')}</p>
          <p className="muted">{L.mapping?.[locale] ?? t(locale, 'pack.mapping')}</p>
          {canAdopt && openAccounts.length > 0 && (
            <div className="actions">
              <button className="button" type="button" onClick={() => setSelected(new Set(openAccounts))}>{t(locale, 'pack.selectAll')}</button>
              <button className="button primary" type="button" disabled={selected.size === 0} data-testid="pack-adopt-accounts"
                onClick={() => void adopt([...selected].map((x) => ({ id: x })))}>{t(locale, 'pack.adoptSelected')}</button>
            </div>
          )}
          {groups.length === 0 && accountTable(accountItems, 'pack-accounts', state.labels.accounts?.[locale] ?? t(locale, 'pack.accounts'))}
          {groups.length > 0 && !state.entityType && <p className="muted" data-testid="pack-group-pick-type">{t(locale, 'pack.group.pickType')}</p>}
          {mine.map((g) => groupSection(g, true))}
          {others.length > 0 && (state.entityType && mine.length > 0
            ? <details data-testid="pack-group-others"><summary>{t(locale, 'pack.group.others')}</summary>{others.map((g) => groupSection(g, false))}</details>
            : others.map((g) => groupSection(g, false)))}
        </section>
      )}

      {infoItems.length > 0 && (
        <section className="stack" aria-labelledby="pack-info-title" data-testid="pack-info">
          <h2 id="pack-info-title">{L.info?.[locale] ?? t(locale, 'pack.info')}</h2>
          <ul className="plain">
            {infoItems.map((s) => (
              <li key={s.id} data-testid={`pack-info-${s.id}`}>
                <strong>{s.name[locale]}</strong>: {s.text[locale]}
                {s.note && <> · <span className="muted">{s.note[locale]}</span></>}
                {' · '}<ItemLinks locale={locale} id={id} item={s} state={state} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {settings.length > 0 && (
        <section className="stack" aria-labelledby="pack-settings-title">
          <h2 id="pack-settings-title">{t(locale, 'pack.settings')}</h2>
          <p className="muted">{t(locale, 'pack.settingsHelp')} <a href={`/${locale}/organizations/${id}/ledger-settings`}>{t(locale, 'pack.settingsLink')}</a></p>
          <ul className="plain">
            {settings.map((s) => (
              <li key={s.id} data-testid={`pack-setting-${s.id}`}>
                <strong>{s.name[locale]}</strong> · {t(locale, 'pack.value')}: {s.value}
                {s.current !== null && <> · {t(locale, 'pack.settingCurrent', { value: s.current })}</>}
                {s.note && <> · <span className="muted">{s.note[locale]}</span></>}
                {' · '}<ItemLinks locale={locale} id={id} item={s} state={state} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {state.notFound.length > 0 && (
        <section className="card stack" aria-labelledby="pack-notfound-title" data-testid="pack-not-found">
          <h2 id="pack-notfound-title">{t(locale, 'pack.notFound')}</h2>
          <ul className="plain">{state.notFound.map((n, i) => <li key={i}><strong>{n.item[locale]}</strong>: {n.reason[locale]}</li>)}</ul>
        </section>
      )}

      {state.sources.length > 0 && (
        <section className="card stack" aria-labelledby="pack-sources-title">
          <h2 id="pack-sources-title">{t(locale, 'pack.sources')}</h2>
          <ul className="plain">
            {state.sources.map((s) => (
              <li key={s.id}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a>
                {' · '}{s.publishedIn} · {t(locale, 'pack.effective', { date: s.effectiveFrom })} · {t(locale, 'pack.checkedAt', { date: s.checkedAt })}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
