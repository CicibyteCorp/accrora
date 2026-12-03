'use client';
// Bölgesel alanlar (G1, K127, K131): ülke, ana para birimi, saat dilimi ve dil. Yerel <select> (klavyeyle harf yazarak
// aranır, ekran okuyucu uyumlu), satır içi stil/betik yok (CSP). Ülke seçilince para birimi ve saat dilimi pakete
// gömülü eşlemeden önerilir ve görünür biçimde doldurulur; tarayıcıdan sessiz çıkarım yapılmaz.
import { useMemo, useState } from 'react';
import { countryCodes, regionSuggestion, supportedCurrencies } from '@accrora/core';
import { t, type Locale } from '@accrora/i18n';

export interface RegionValues {
  country: string;
  baseCurrency: string;
  timezone: string;
  locale: Locale;
}

function displayNames(locale: Locale, type: 'region' | 'currency') {
  try {
    return new Intl.DisplayNames([locale], { type });
  } catch {
    return null;
  }
}

function timeZones(extra: readonly string[]): string[] {
  let list: string[] = [];
  try {
    list = Intl.supportedValuesOf('timeZone');
  } catch {
    list = [];
  }
  return [...new Set(['UTC', ...list, ...extra.filter(Boolean)])].sort((a, b) => (a === 'UTC' ? -1 : b === 'UTC' ? 1 : a.localeCompare(b)));
}

export function RegionFields({
  locale, values, onChange, currencyLocked = false, disabled = false,
}: {
  locale: Locale;
  values: RegionValues;
  onChange: (next: RegionValues) => void;
  currencyLocked?: boolean;
  disabled?: boolean;
}) {
  const [suggested, setSuggested] = useState(false);
  const regions = useMemo(() => displayNames(locale, 'region'), [locale]);
  const currencyNames = useMemo(() => displayNames(locale, 'currency'), [locale]);
  const countries = useMemo(
    () => countryCodes.map((c) => ({ code: c, name: regions?.of(c) ?? c })).sort((a, b) => a.name.localeCompare(b.name, locale)),
    [regions, locale],
  );
  const zones = useMemo(() => timeZones([values.timezone]), [values.timezone]);

  function chooseCountry(country: string) {
    const s = country ? regionSuggestion(country) : null;
    const next = { ...values, country };
    if (s) {
      if (s.currency && !currencyLocked) next.baseCurrency = s.currency;
      next.timezone = s.timeZone;
    }
    setSuggested(Boolean(s));
    onChange(next);
  }

  return (
    <fieldset className="stack region-fields" disabled={disabled}>
      <label>
        {t(locale, 'org.region.country')}
        <select name="country" value={values.country} onChange={(e) => chooseCountry(e.target.value)} autoComplete="country">
          <option value="">{t(locale, 'org.region.countryNone')}</option>
          {countries.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
        </select>
      </label>
      <label>
        {t(locale, 'org.create.baseCurrency')}
        <select name="baseCurrency" value={values.baseCurrency} disabled={currencyLocked}
          aria-describedby="region-currency-hint"
          onChange={(e) => { setSuggested(false); onChange({ ...values, baseCurrency: e.target.value }); }}>
          {supportedCurrencies.map((c) => <option key={c} value={c}>{c} · {currencyNames?.of(c) ?? c}</option>)}
        </select>
      </label>
      <p className="muted" id="region-currency-hint">
        {t(locale, currencyLocked ? 'org.settings.currencyLocked' : 'org.region.currencyHint')}
      </p>
      <label>
        {t(locale, 'org.region.timezone')}
        <select name="timezone" value={values.timezone}
          onChange={(e) => { setSuggested(false); onChange({ ...values, timezone: e.target.value }); }}>
          {zones.map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}
        </select>
      </label>
      {suggested && <p className="muted" role="status">{t(locale, 'org.region.suggested')}</p>}
      <label>
        {t(locale, 'org.region.language')}
        <select name="locale" value={values.locale} onChange={(e) => onChange({ ...values, locale: e.target.value as Locale })}>
          <option value="tr">Türkçe (tr)</option>
          <option value="en">English (en)</option>
        </select>
      </label>
    </fieldset>
  );
}
