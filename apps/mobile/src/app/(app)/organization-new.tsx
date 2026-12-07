// Yeni şirket: web'deki formla aynı alanlar; ülke seçilince para birimi ve saat dilimi önerilir (K127). Saat dilimi
// cihazdan sessizce alınmaz. İstenirse hazır hesap planı uygulanır.
import { useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { countryCodes, regionSuggestion } from '../../../../../packages/core/src/region.ts';
import { ISO_4217_EXPONENTS } from '../../../../../packages/core/src/currencies.ts';
import { availableTimeZones } from '../../../../../packages/core/src/timezones.ts';
import { useSession } from '../../api/session.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { countryName } from '../../lib/countries.ts';
import { Banner, Button, Screen, SelectField, Text, TextField } from '../../ui/index.tsx';

export default function OrganizationNew() {
  const { api, selectOrganization } = useSession();
  const { t, lang, errorText } = useI18n();
  const router = useRouter();
  const queries = useQueryClient();
  const [displayName, setDisplayName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [country, setCountry] = useState('');
  const [currency, setCurrency] = useState(lang === 'tr' ? 'TRY' : 'USD');
  const [timezone, setTimezone] = useState('UTC');
  const [locale, setLocale] = useState<string>(lang);
  const [template, setTemplate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  const templates = useQuery({ queryKey: ['chart-templates'], queryFn: () => api.client.listChartTemplates() });
  const countries = useMemo(() => countryCodes.map((c) => ({ value: c, label: countryName(c, lang), detail: c })).sort((a, b) => a.label.localeCompare(b.label, lang)), [lang]);
  const currencies = useMemo(() => [...ISO_4217_EXPONENTS.keys()].map((c) => ({ value: c, label: c })), []);
  const zones = useMemo(() => availableTimeZones().map((z) => ({ value: z, label: z.replace(/_/g, ' ') })), []);
  const select = { placeholder: t('m.org.choose'), searchLabel: t('m.org.search'), closeLabel: t('m.common.close'), emptyLabel: t('m.common.noResults') };

  function chooseCountry(value: string) {
    setCountry(value);
    const suggestion = regionSuggestion(value);
    if (suggestion) {
      if (suggestion.currency) setCurrency(suggestion.currency);
      setTimezone(suggestion.timeZone);
    }
  }

  function open(id: string) {
    selectOrganization(id);
    router.dismissAll();
    router.replace('/');
  }

  async function submit() {
    setError(null);
    if (!displayName.trim()) return setError(t('m.org.nameRequired'));
    setBusy(true);
    try {
      const org = await api.client.createOrganization({
        displayName: displayName.trim(),
        ...(legalName.trim() ? { legalName: legalName.trim() } : {}),
        baseCurrency: currency,
        locale: locale as 'tr' | 'en',
        timezone,
        country: country || null,
      });
      let templateFailed = false;
      if (template) await api.client.applyTemplate(org.id, template).catch(() => { templateFailed = true; });
      await queries.invalidateQueries({ queryKey: ['me'] });
      // Şirket artık var: ikinci kez oluşturulmasın diye form kapanır.
      if (templateFailed) setCreated(org.id);
      else open(org.id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <Screen>
        <Banner message={t('m.org.templateFailed')} />
        <Button label={t('m.org.continue')} onPress={() => open(created)} />
      </Screen>
    );
  }

  return (
    <Screen footer={<Button label={t('org.create.submit')} onPress={() => void submit()} loading={busy} />}>
      <TextField label={t('org.create.displayName')} value={displayName} onChangeText={setDisplayName} maxLength={200} />
      <TextField label={t('org.create.legalName')} value={legalName} onChangeText={setLegalName} maxLength={300} />
      <SelectField {...select} label={t('m.org.country')} value={country || null} options={countries} onChange={chooseCountry} />
      <SelectField {...select} label={t('m.org.currency')} value={currency} options={currencies} onChange={setCurrency} />
      <SelectField {...select} label={t('m.org.timezone')} value={timezone} options={zones} onChange={setTimezone} />
      <SelectField {...select} label={t('m.org.language')} value={locale} options={[{ value: 'tr', label: 'Türkçe' }, { value: 'en', label: 'English' }]} onChange={setLocale} />
      <SelectField
        {...select}
        label={t('m.org.template')}
        value={template || 'none'}
        options={[{ value: 'none', label: t('m.org.templateNone') }, ...(templates.data ?? []).map((x) => ({ value: x.key, label: x.name[lang] }))]}
        onChange={(v) => setTemplate(v === 'none' ? '' : v)}
      />
      <Text variant="caption" tone="muted">{t('org.countryPack.none')}</Text>
      <Text variant="caption" tone="muted">{t('org.create.settingsWarning')}</Text>
      {error ? <Banner tone="negative" message={error} /> : null}
    </Screen>
  );
}
