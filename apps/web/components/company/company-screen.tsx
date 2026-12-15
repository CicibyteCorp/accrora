'use client';
// Şirket profili ve uyum takvimi (K211). Takvim kurallardan sunucuda hesaplanır; burada gösterilir ve durum işaretlenir.
// Beyan hazırlanmaz, gönderilmez: her ekranda CPA/mali müşavir uyarısı. Profil yazma sahip/yönetici, durum ve kullanıcı
// öğesi sahip/yönetici/muhasebeci (sunucu yine denetler).
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { CompanyProfile, ComplianceCalendar, ComplianceItemView } from '@accrora/api-client';
import { entityTypes, findSubdivision, normalizeTaxId } from '@accrora/core';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { OverdueBadge, PageHead, TableScroll } from '../app/ui.tsx';
import { errorText } from '../ledger/common.tsx';
import { FranchiseTaxCard } from './franchise-tax.tsx';

type ProfileValues = Record<Exclude<keyof CompanyProfile, 'foreignOwned'>, string> & { foreignOwned: boolean };

const toValues = (p: CompanyProfile): ProfileValues => ({
  entityType: p.entityType ?? '', formationJurisdiction: p.formationJurisdiction ?? '', formationDate: p.formationDate ?? '',
  registrationNumber: p.registrationNumber ?? '', taxId: p.taxId ?? '', foreignOwned: p.foreignOwned,
  registeredAgentName: p.registeredAgentName ?? '', registeredAgentAddress: p.registeredAgentAddress ?? '',
  registeredAgentRenewalDate: p.registeredAgentRenewalDate ?? '',
});

function ProfileForm({ locale, id, country, canEdit, onSaved }: {
  locale: Locale; id: string; country: string | null; canEdit: boolean; onSaved: () => void;
}) {
  const [values, setValues] = useState<ProfileValues | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.companyProfile(id).then((p) => setValues(toValues(p)), (e) => setError(errorText(locale, e)));
  }, [id, locale]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!values) return;
    setSaved(false);
    setError(null);
    const taxId = values.taxId.trim();
    if (taxId && !normalizeTaxId(country, taxId)) { setError(t(locale, 'company.error.taxId')); return; }
    const place = values.formationJurisdiction.trim().toUpperCase();
    if (place) {
      const [c, region] = place.split('-');
      if (!/^[A-Z]{2}(-[A-Z0-9]{1,3})?$/.test(place) || (country && c !== country) || (region && findSubdivision(c!, region)?.code !== region)) {
        setError(t(locale, 'company.error.jurisdiction'));
        return;
      }
    }
    try {
      const p = await api.updateCompanyProfile(id, {
        entityType: (values.entityType || null) as CompanyProfile['entityType'],
        formationJurisdiction: place || null,
        formationDate: values.formationDate || null,
        registrationNumber: values.registrationNumber,
        taxId,
        foreignOwned: values.foreignOwned,
        registeredAgentName: values.registeredAgentName,
        registeredAgentAddress: values.registeredAgentAddress,
        registeredAgentRenewalDate: values.registeredAgentRenewalDate || null,
      });
      setValues(toValues(p));
      setSaved(true);
      onSaved();
    } catch (e) { setError(errorText(locale, e)); }
  }

  if (!values) return error ? <p className="error" role="alert">{error}</p> : null;
  const set = <K extends keyof ProfileValues>(k: K, v: ProfileValues[K]) => { setValues({ ...values, [k]: v }); setSaved(false); };
  const text = (k: 'registrationNumber' | 'taxId' | 'registeredAgentName' | 'formationJurisdiction', max: number, help?: MessageKey) => (
    <label>{t(locale, `company.field.${k}` as MessageKey)}
      <input value={values[k]} maxLength={max} disabled={!canEdit} data-testid={`company-${k}`}
        aria-describedby={help ? `company-${k}-help` : undefined} onChange={(e) => set(k, e.currentTarget.value)} />
      {help && <span className="muted" id={`company-${k}-help`}>{t(locale, help)}</span>}
    </label>
  );
  return (
    <form className="card stack" onSubmit={onSubmit} aria-labelledby="company-profile-title" data-testid="company-profile">
      <h2 id="company-profile-title">{t(locale, 'company.profile.title')}</h2>
      <p className="muted">{t(locale, 'company.profile.help')}</p>
      <label>{t(locale, 'company.field.entityType')}
        <select value={values.entityType} disabled={!canEdit} data-testid="company-entityType" onChange={(e) => set('entityType', e.currentTarget.value)}>
          <option value="">{t(locale, 'company.entity.none')}</option>
          {entityTypes.map((e) => <option key={e} value={e}>{t(locale, `company.entity.${e}` as MessageKey)}</option>)}
        </select>
      </label>
      {text('formationJurisdiction', 6, 'company.field.formationJurisdictionHelp')}
      <label>{t(locale, 'company.field.formationDate')}
        <input type="date" value={values.formationDate} disabled={!canEdit} data-testid="company-formationDate" onChange={(e) => set('formationDate', e.currentTarget.value)} />
      </label>
      {text('registrationNumber', 50)}
      {text('taxId', 50, country === 'US' ? 'company.field.taxIdHelp' : undefined)}
      <label className="check">
        <input type="checkbox" checked={values.foreignOwned} disabled={!canEdit} data-testid="company-foreignOwned" onChange={(e) => set('foreignOwned', e.currentTarget.checked)} />
        {t(locale, 'company.field.foreignOwned')}
      </label>
      {text('registeredAgentName', 200)}
      <label>{t(locale, 'company.field.registeredAgentAddress')}
        <textarea value={values.registeredAgentAddress} maxLength={500} rows={2} disabled={!canEdit} data-testid="company-registeredAgentAddress"
          onChange={(e) => set('registeredAgentAddress', e.currentTarget.value)} />
      </label>
      <label>{t(locale, 'company.field.registeredAgentRenewalDate')}
        <input type="date" value={values.registeredAgentRenewalDate} disabled={!canEdit} data-testid="company-registeredAgentRenewalDate"
          onChange={(e) => set('registeredAgentRenewalDate', e.currentTarget.value)} />
      </label>
      {canEdit
        ? <div className="actions"><button className="button primary" type="submit" data-testid="company-save">{t(locale, 'company.profile.save')}</button></div>
        : <p className="muted">{t(locale, 'company.profile.readOnly')}</p>}
      {saved && <p role="status">{t(locale, 'company.profile.saved')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

function StatusEditor({ locale, item, today, onSave, onCancel }: {
  locale: Locale; item: ComplianceItemView; today: string;
  onSave: (status: 'done' | 'not_applicable', completedOn: string | null, note: string) => Promise<void>; onCancel: () => void;
}) {
  const [status, setStatus] = useState<'done' | 'not_applicable'>('done');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  return (
    <form className="stack" data-testid={`status-form-${item.key}`}
      onSubmit={(e) => { e.preventDefault(); void onSave(status, status === 'done' ? date : null, note); }}>
      <fieldset className="inline">
        <legend className="za-vh">{t(locale, 'company.col.status')}</legend>
        <label className="check"><input type="radio" name={`st-${item.key}`} checked={status === 'done'} onChange={() => setStatus('done')} />{t(locale, 'company.action.done')}</label>
        <label className="check"><input type="radio" name={`st-${item.key}`} checked={status === 'not_applicable'} onChange={() => setStatus('not_applicable')} />{t(locale, 'company.action.na')}</label>
      </fieldset>
      {status === 'done' && (
        <label>{t(locale, 'company.action.completedOn')}<input type="date" value={date} required onChange={(e) => setDate(e.currentTarget.value)} /></label>
      )}
      <label>{t(locale, 'company.action.note')}<input value={note} maxLength={500} onChange={(e) => setNote(e.currentTarget.value)} /></label>
      <div className="actions">
        <button className="button primary" type="submit">{t(locale, 'company.action.save')}</button>
        <button className="button" type="button" onClick={onCancel}>{t(locale, 'company.action.cancel')}</button>
      </div>
    </form>
  );
}

function CustomItemForm({ locale, onAdd }: { locale: Locale; onAdd: (title: string, dueDate: string, recurrence: 'none' | 'yearly', note: string) => Promise<boolean> }) {
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [recurrence, setRecurrence] = useState<'none' | 'yearly'>('none');
  const [note, setNote] = useState('');
  return (
    <form className="card stack" aria-labelledby="custom-title" data-testid="custom-form" onSubmit={(e) => {
      e.preventDefault();
      void onAdd(title, date, recurrence, note).then((ok) => { if (ok) { setTitle(''); setDate(''); setNote(''); setRecurrence('none'); } });
    }}>
      <h2 id="custom-title">{t(locale, 'company.custom.title')}</h2>
      <p className="muted">{t(locale, 'company.custom.help')}</p>
      <label>{t(locale, 'company.custom.name')}<input value={title} maxLength={200} required data-testid="custom-name" onChange={(e) => setTitle(e.currentTarget.value)} /></label>
      <label>{t(locale, 'company.custom.date')}<input type="date" value={date} required data-testid="custom-date" onChange={(e) => setDate(e.currentTarget.value)} /></label>
      <label>{t(locale, 'company.custom.recurrence')}
        <select value={recurrence} data-testid="custom-recurrence" onChange={(e) => setRecurrence(e.currentTarget.value as 'none' | 'yearly')}>
          <option value="none">{t(locale, 'company.custom.recurrence.none')}</option>
          <option value="yearly">{t(locale, 'company.custom.recurrence.yearly')}</option>
        </select>
      </label>
      <label>{t(locale, 'company.custom.note')}<input value={note} maxLength={500} onChange={(e) => setNote(e.currentTarget.value)} /></label>
      <div className="actions"><button className="button primary" type="submit" data-testid="custom-add">{t(locale, 'company.custom.add')}</button></div>
    </form>
  );
}

export function CompanyScreen({ locale, id }: { locale: Locale; id: string }) {
  const [calendar, setCalendar] = useState<ComplianceCalendar | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [country, setCountry] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setCalendar(await api.complianceCalendar(id)); } catch (e) { setError(errorText(locale, e)); }
  }, [id, locale]);
  useEffect(() => {
    void load();
    api.getOrganization(id).then((o) => { setRole(o.role); setCountry(o.country ?? null); }, () => {});
  }, [id, load]);

  const manager = role === 'owner' || role === 'admin';
  const writer = manager || role === 'accountant';

  async function act(fn: () => Promise<unknown>, done: MessageKey): Promise<boolean> {
    setMessage(null);
    setError(null);
    try {
      await fn();
      setMessage(t(locale, done));
      setEditing(null);
      await load();
      return true;
    } catch (e) { setError(errorText(locale, e)); return false; }
  }

  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'company.title')} />
      {role && <ProfileForm locale={locale} id={id} country={country} canEdit={manager} onSaved={() => void load()} />}

      <section className="stack" aria-labelledby="calendar-title" data-testid="compliance-calendar">
        <h2 id="calendar-title">{t(locale, 'company.calendar.title')}</h2>
        <p data-testid="compliance-notice"><strong>{t(locale, 'company.calendar.notice')}</strong></p>
        {calendar && !calendar.support.supported && calendar.support.reason && (
          <p className="muted" data-testid="compliance-support">{t(locale, `company.calendar.support.${calendar.support.reason}` as MessageKey)}</p>
        )}
        {calendar && <p className="muted">{t(locale, 'company.calendar.range', { from: calendar.from, to: calendar.to })}</p>}
        {!writer && role && <p className="muted">{t(locale, 'company.manageOnly')}</p>}
        {message && <p role="status">{message}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {calendar && calendar.items.length === 0 && <p className="muted" data-testid="compliance-empty">{t(locale, 'company.calendar.empty')}</p>}
        {calendar && calendar.items.length > 0 && (
          <TableScroll label={t(locale, 'company.calendar.title')}>
            <table data-testid="compliance-items">
              <thead><tr>
                <th>{t(locale, 'company.col.due')}</th><th>{t(locale, 'company.col.item')}</th>
                <th>{t(locale, 'company.col.status')}</th><th>{t(locale, 'company.col.source')}</th>
              </tr></thead>
              <tbody>
                {calendar.items.map((i) => (
                  <tr key={i.key} data-testid={`compliance-${i.key}`}>
                    <td>
                      {i.dueDate}
                      {i.extendedDueDate && <><br /><span className="muted">{t(locale, 'company.extended', { date: i.extendedDueDate })}</span></>}
                    </td>
                    <td>
                      <strong>{i.title[locale]}</strong>
                      {i.note[locale] && <><br /><span className="muted">{i.note[locale]}</span></>}
                    </td>
                    <td>
                      {i.overdue ? <OverdueBadge locale={locale} /> : <span>{t(locale, `company.status.${i.status}` as MessageKey)}</span>}
                      {i.completedOn && <><br /><span className="muted">{t(locale, 'company.completedOn', { date: i.completedOn })}</span></>}
                      {i.statusNote && <><br /><span className="muted">{i.statusNote}</span></>}
                      {writer && editing !== i.key && (
                        <div className="actions">
                          {i.status === 'open'
                            ? <button className="button" type="button" data-testid={`status-edit-${i.key}`} onClick={() => setEditing(i.key)}>{t(locale, 'company.action.done')}…</button>
                            : <button className="button" type="button" data-testid={`status-reopen-${i.key}`}
                              onClick={() => void act(() => api.setComplianceStatus(id, { key: i.key, status: 'open' }), 'company.action.saved')}>{t(locale, 'company.action.reopen')}</button>}
                          {i.source === 'custom' && i.customId && (
                            <button className="button" type="button" data-testid={`custom-archive-${i.key}`}
                              onClick={() => void act(() => api.archiveCustomCompliance(id, i.customId!), 'company.custom.archived')}>{t(locale, 'company.custom.archive')}</button>
                          )}
                        </div>
                      )}
                      {editing === i.key && calendar && (
                        <StatusEditor locale={locale} item={i} today={calendar.today} onCancel={() => setEditing(null)}
                          onSave={async (status, completedOn, note) => {
                            await act(() => api.setComplianceStatus(id, { key: i.key, status, completedOn, note: note || null }), 'company.action.saved');
                          }} />
                      )}
                    </td>
                    <td>
                      {i.sourceUrl
                        ? <a href={i.sourceUrl} target="_blank" rel="noopener noreferrer">{t(locale, 'company.source.official')}</a>
                        : <span className="muted">{i.source === 'custom' ? t(locale, 'company.source.custom') : '—'}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </section>

      {/* Delaware'de kurulmuş şirket (takvimde franchise vergisi kuralı varsa): iki yöntemli hesaplayıcı (K212). */}
      {calendar?.items.some((i) => i.ruleId === 'us-de.franchise-tax') && <FranchiseTaxCard locale={locale} />}

      {writer && (
        <CustomItemForm locale={locale} onAdd={(title, dueDate, recurrence, note) =>
          act(() => api.createCustomCompliance(id, { title, dueDate, recurrence, note: note || null }), 'company.custom.added')} />
      )}
    </div>
  );
}
