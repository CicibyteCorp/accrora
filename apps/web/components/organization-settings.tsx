'use client';
// Organizasyon ayarları (G1, K131): ülke, saat dilimi ve dil her zaman değişebilir; ana para birimi ilk kayıt veya
// belgeden sonra kilitlidir (API 409 `base_currency_locked`, veritabanı tetikleyicisi). Her değişiklik denetim kaydına
// yazılır (sunucu). Ülke paketi yoksa yasal uyumluluğun doğrulanmadığı açıkça yazılır (K132); varsa paket ve sürüm (K187).
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, type OrganizationSettings } from '@accrora/api-client';
import { countryPacks, packForCountry } from '@accrora/core';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../lib/api.ts';
import { addressPayload, addressValues, RegionFields, type RegionValues } from './region-fields.tsx';

function toValues(s: OrganizationSettings): RegionValues {
  return { country: s.country ?? '', baseCurrency: s.baseCurrency, timezone: s.timezone, locale: s.locale === 'en' ? 'en' : 'tr', address: addressValues(s.address) };
}

export function OrganizationSettingsPanel({ locale, id }: { locale: Locale; id: string }) {
  const [settings, setSettings] = useState<OrganizationSettings | null>(null);
  const [values, setValues] = useState<RegionValues | null>(null);
  const [saved, setSaved] = useState(false);
  /** Yazma yetkisi rol matrisindeki organization.update ile aynı: sahip ve yönetici (sunucu yine denetler). */
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, o] = await Promise.all([api.organizationSettings(id), api.getOrganization(id)]);
      setCanEdit(o.role === 'owner' || o.role === 'admin');
      setSettings(s);
      setValues(toValues(s));
    } catch {
      setError(t(locale, 'error.generic'));
    }
  }, [id, locale]);
  useEffect(() => { void load(); }, [load]);

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || !values) return;
    setSaved(false);
    setError(null);
    try {
      const s = await api.updateOrganizationSettings(id, {
        country: values.country || null,
        timezone: values.timezone,
        locale: values.locale,
        address: addressPayload(values.address),
        ...(settings.baseCurrencyLocked || values.baseCurrency === settings.baseCurrency ? {} : { baseCurrency: values.baseCurrency }),
      });
      setSettings(s);
      setValues(toValues(s));
      setSaved(true);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'base_currency_locked') {
        setError(t(locale, 'error.base_currency_locked'));
        await load();
      } else setError(t(locale, 'error.generic'));
    }
  }

  if (!settings || !values) return error ? <p className="error" role="alert">{error}</p> : null;
  return (
    <form className="stack card" onSubmit={onSave} aria-labelledby="org-settings-title">
      <h2 id="org-settings-title">{t(locale, 'org.settings.title')}</h2>
      <RegionFields locale={locale} values={values} onChange={setValues}
        currencyLocked={settings.baseCurrencyLocked} disabled={!canEdit} />
      {settings.countryPackId === null && <p className="muted">{t(locale, 'org.countryPack.none')}</p>}
      {settings.countryPackId !== null && settings.countryPackVersion !== null && (
        <p className="muted" data-testid="org-country-pack">{t(locale, 'org.countryPack.active', {
          name: (Object.hasOwn(countryPacks, settings.countryPackId) ? countryPacks[settings.countryPackId]!.name[locale] : settings.countryPackId),
          version: settings.countryPackVersion,
        })}</p>
      )}
      {(settings.countryPackId !== null || packForCountry(settings.country)) && (
        <p><a href={`/${locale}/organizations/${id}/country-pack`}>{t(locale, 'org.countryPack.review')}</a></p>
      )}
      {canEdit
        ? <button className="button primary" type="submit">{t(locale, 'org.settings.save')}</button>
        : <p className="muted">{t(locale, 'org.settings.readOnly')}</p>}
      {saved && <p role="status">{t(locale, 'org.settings.saved')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
