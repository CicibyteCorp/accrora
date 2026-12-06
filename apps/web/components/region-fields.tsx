'use client';
// Bölgesel alanlar ve şirket adresi (G1 K127/K131, K147): ülke, adres (sokak, adres satırı 2, şehir, eyalet/il, posta kodu),
// ana para birimi, saat dilimi ve dil. Yerel <select> ve <input> (ekran okuyucu uyumlu), satır içi stil/betik yok (CSP).
// Ülke seçilince para birimi ve saat dilimi önerilir; çok bölgeli ülkelerde eyalet/il de kullanılır (US + DE →
// America/New_York). Saat dilimi şehir, eyalet, ülke adı, IANA adı veya UTC farkıyla aranır; seçenek şehir, ülke, fark ve
// IANA adını gösterir; saklanan değer kanonik IANA adıdır. Tarayıcıdan sessiz çıkarım yapılmaz.
import { useId, useMemo, useState } from 'react';
import {
  availableTimeZones, countryCodes, findSubdivision, regionSuggestion, searchTimeZones, subdivisionsOf, suggestTimeZone, supportedCurrencies,
  type TimeZoneOption,
} from '@accrora/core';
import { t, type Locale } from '@accrora/i18n';

export interface AddressValues {
  line1: string;
  line2: string;
  city: string;
  region: string;
  postalCode: string;
}

export interface RegionValues {
  country: string;
  baseCurrency: string;
  timezone: string;
  locale: Locale;
  address: AddressValues;
}

export const emptyAddress: AddressValues = { line1: '', line2: '', city: '', region: '', postalCode: '' };

/** API'ye giden adres: boş parçalar null, hepsi boşsa null. */
export function addressPayload(a: AddressValues) {
  const v = {
    line1: a.line1.trim() || null, line2: a.line2.trim() || null, city: a.city.trim() || null,
    region: a.region.trim() || null, postalCode: a.postalCode.trim() || null,
  };
  return Object.values(v).some((x) => x !== null) ? v : null;
}

type ApiAddress = { line1: string | null; line2: string | null; city: string | null; region: string | null; postalCode: string | null };
export function addressValues(a: ApiAddress | null): AddressValues {
  return a ? { line1: a.line1 ?? '', line2: a.line2 ?? '', city: a.city ?? '', region: a.region ?? '', postalCode: a.postalCode ?? '' } : { ...emptyAddress };
}

function displayNames(locale: string, type: 'region' | 'currency') {
  try {
    return new Intl.DisplayNames([locale], { type });
  } catch {
    return null;
  }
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
  const uid = useId();
  const ids = { zones: `${uid}-tz`, zoneHint: `${uid}-tz-hint`, regions: `${uid}-regions`, currency: `${uid}-cur`, address: `${uid}-addr` };
  const [suggested, setSuggested] = useState<'country' | 'state' | null>(null);
  const [query, setQuery] = useState('');
  const regions = useMemo(() => displayNames(locale, 'region'), [locale]);
  const currencyNames = useMemo(() => displayNames(locale, 'currency'), [locale]);
  const searchNames = useMemo(() => ['tr', 'en'].map((l) => displayNames(l, 'region')), []);
  const countries = useMemo(
    () => countryCodes.map((c) => ({ code: c, name: regions?.of(c) ?? c })).sort((a, b) => a.name.localeCompare(b.name, locale)),
    [regions, locale],
  );
  const zones = useMemo(() => availableTimeZones([values.timezone]), [values.timezone]);
  const countryNames = useMemo(() => (cc: string) => searchNames.map((d) => d?.of(cc) ?? cc), [searchNames]);
  const options = useMemo(() => searchTimeZones(query, zones, { countryNames }), [query, zones, countryNames]);
  const subdivisions = subdivisionsOf(values.country);

  function chooseCountry(country: string) {
    const s = country ? regionSuggestion(country) : null;
    const next = { ...values, country };
    if (s) {
      if (s.currency && !currencyLocked) next.baseCurrency = s.currency;
      next.timezone = suggestTimeZone(country, values.address.region) ?? s.timeZone;
    }
    setSuggested(s ? (findSubdivision(country, values.address.region) ? 'state' : 'country') : null);
    setQuery('');
    onChange(next);
  }

  function setAddress(field: keyof AddressValues, value: string) {
    const next = { ...values, address: { ...values.address, [field]: value } };
    // Çok bölgeli ülkede eyalet/il tanınırsa saat dilimi önerisi güncellenir (görünür not; kullanıcı değiştirebilir).
    if (field === 'region' && values.country) {
      const sub = findSubdivision(values.country, value);
      if (sub) {
        next.timezone = sub.zone;
        setSuggested('state');
        setQuery('');
      }
    }
    onChange(next);
  }

  function search(q: string) {
    setQuery(q);
    const found = searchTimeZones(q, zones, { countryNames });
    // Sonuçlar seçimi içermiyorsa ilk sonuç seçilir: seçili değer her zaman görünen listededir.
    if (found.length > 0 && !found.some((o) => o.zone === values.timezone)) {
      setSuggested(null);
      onChange({ ...values, timezone: found[0]!.zone });
    }
  }

  const shown = options.some((o) => o.zone === values.timezone) ? options : [...searchTimeZones('', [values.timezone]), ...options];
  const label = (o: TimeZoneOption) => {
    const country = o.country ? (regions?.of(o.country) ?? o.country) : null;
    const place = [o.alias && o.alias !== o.city ? `${o.alias} → ${o.city}` : o.city, country].filter(Boolean).join(', ');
    return `${place} · ${o.offset} · ${o.zone}`;
  };

  return (
    <fieldset className="stack region-fields" disabled={disabled}>
      <label>
        {t(locale, 'org.region.country')}
        <select name="country" value={values.country} onChange={(e) => chooseCountry(e.target.value)} autoComplete="country">
          <option value="">{t(locale, 'org.region.countryNone')}</option>
          {countries.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
        </select>
      </label>

      <fieldset className="za-address" aria-describedby={ids.address}>
        <legend>{t(locale, 'org.address.title')}</legend>
        <p className="muted" id={ids.address}>{t(locale, 'org.address.hint')}</p>
        <label>
          {t(locale, 'org.address.line1')}
          <input name="address.line1" value={values.address.line1} maxLength={200} autoComplete="address-line1"
            onChange={(e) => setAddress('line1', e.target.value)} />
        </label>
        <label>
          {t(locale, 'org.address.line2')}
          <input name="address.line2" value={values.address.line2} maxLength={200} autoComplete="address-line2"
            onChange={(e) => setAddress('line2', e.target.value)} />
        </label>
        <div className="za-address-row">
          <label>
            {t(locale, 'org.address.city')}
            <input name="address.city" value={values.address.city} maxLength={100} autoComplete="address-level2"
              onChange={(e) => setAddress('city', e.target.value)} />
          </label>
          <label>
            {t(locale, 'org.address.region')}
            <input name="address.region" value={values.address.region} maxLength={100} autoComplete="address-level1"
              list={subdivisions.length > 0 ? ids.regions : undefined}
              onChange={(e) => setAddress('region', e.target.value)} />
          </label>
          <label>
            {t(locale, 'org.address.postalCode')}
            <input name="address.postalCode" value={values.address.postalCode} maxLength={20} autoComplete="postal-code"
              onChange={(e) => setAddress('postalCode', e.target.value)} />
          </label>
        </div>
        {subdivisions.length > 0 && (
          <datalist id={ids.regions}>
            {subdivisions.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </datalist>
        )}
      </fieldset>

      <label>
        {t(locale, 'org.create.baseCurrency')}
        <select name="baseCurrency" value={values.baseCurrency} disabled={currencyLocked}
          aria-describedby={ids.currency}
          onChange={(e) => { setSuggested(null); onChange({ ...values, baseCurrency: e.target.value }); }}>
          {supportedCurrencies.map((c) => <option key={c} value={c}>{c} · {currencyNames?.of(c) ?? c}</option>)}
        </select>
      </label>
      <p className="muted" id={ids.currency}>
        {t(locale, currencyLocked ? 'org.settings.currencyLocked' : 'org.region.currencyHint')}
      </p>

      <div className="za-tz">
        <label>
          {t(locale, 'org.region.timezoneSearch')}
          <input type="search" name="timezoneSearch" value={query} autoComplete="off" spellCheck={false}
            aria-controls={ids.zones} aria-describedby={ids.zoneHint}
            onChange={(e) => search(e.target.value)} />
        </label>
        <label>
          {t(locale, 'org.region.timezone')}
          <select name="timezone" id={ids.zones} value={values.timezone}
            onChange={(e) => { setSuggested(null); onChange({ ...values, timezone: e.target.value }); }}>
            {shown.map((o) => <option key={o.zone} value={o.zone}>{label(o)}</option>)}
          </select>
        </label>
        <p className="muted za-live" id={ids.zoneHint} role="status" aria-live="polite">
          {query && options.length === 0
            ? t(locale, 'org.region.timezoneNoMatch')
            : query ? t(locale, 'org.region.timezoneResults', { count: options.length }) : ''}
        </p>
      </div>
      {suggested && (
        <p className="muted" role="status">
          {t(locale, suggested === 'state' ? 'org.region.timezoneSuggestedState' : 'org.region.suggested')}
        </p>
      )}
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
