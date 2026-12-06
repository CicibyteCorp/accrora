// Şirket profili: herkes görür; değişiklik yalnız sahip/yönetici (sunucu ayrıca uygular).
import { useState } from 'react';
import { Image, View } from 'react-native';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { countryCodes } from '../../../../../packages/core/src/region.ts';
import { supportedCurrencies } from '../../../../../packages/core/src/money.ts';
import { availableTimeZones } from '../../../../../packages/core/src/timezones.ts';
import type { OrganizationSettings } from '../../../../../packages/api-client/src/contract.ts';
import { API_URL } from '../../api/config.ts';
import { useOrganization, useOrgMutation, useOrgQuery, type CurrentOrganization } from '../../api/hooks.ts';
import { useSession } from '../../api/session.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { countryName } from '../../lib/countries.ts';
import { Banner, Button, Card, Field, Screen, SectionHeader, SelectField, space, Text, TextField } from '../../ui/index.tsx';
import { QueryView, useConfirm } from '../../ui/query.tsx';

export default function Company() {
  const organization = useOrganization();
  const settings = useOrgQuery(['settings'], (client, id) => client.organizationSettings(id));
  if (!organization) return null;
  return (
    <Screen>
      <QueryView query={settings}>
        {(data) => (
          <>
            <Logo organization={organization} />
            <Profile organization={organization} />
            <Region key={organization.id} organization={organization} settings={data} />
          </>
        )}
      </QueryView>
    </Screen>
  );
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function Logo({ organization }: { organization: CurrentOrganization }) {
  const { t, errorText } = useI18n();
  const confirm = useConfirm();
  const queries = useQueryClient();
  const { api } = useSession();
  const logoId = organization.logoId;
  const logo = useQuery({
    queryKey: ['org', organization.id, 'logo', logoId],
    enabled: !!logoId,
    queryFn: async () => {
      const response = await api.fetch(`${API_URL}/v1/organizations/${encodeURIComponent(organization.id)}/logo`);
      if (!response.ok) throw new Error(`logo ${response.status}`);
      const type = response.headers.get('content-type') ?? 'image/png';
      return `data:${type};base64,${base64(new Uint8Array(await response.arrayBuffer()))}`;
    },
  });
  const refresh = () => queries.invalidateQueries({ queryKey: ['me'] });
  const upload = useOrgMutation((client, id, uri: string) => client.uploadOrganizationLogo(id, new File(uri) as unknown as Blob));
  const remove = useOrgMutation((client, id, _: null) => client.removeOrganizationLogo(id));

  const choose = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return;
    remove.reset();
    upload.mutate(asset.uri, { onSuccess: () => void refresh() });
  };
  const error = upload.error ?? remove.error;

  if (!organization.canManage && !logoId) return null;
  return (
    <>
      <SectionHeader title={t('m.company.logo')} />
      <Card>
        {logoId && logo.data ? (
          <Image source={{ uri: logo.data }} resizeMode="contain" accessibilityLabel={`${organization.displayName} ${t('m.company.logo')}`} style={{ height: 96, alignSelf: 'stretch' }} />
        ) : null}
        {error ? <Banner tone="negative" message={errorText(error)} /> : null}
        {organization.canManage ? (
          <View style={{ gap: space.sm }}>
            <Button kind="secondary" icon="image-outline" label={t('m.company.logoChoose')} loading={upload.isPending} onPress={() => void choose()} />
            {logoId ? (
              <Button
                kind="ghost"
                label={t('m.company.logoRemove')}
                loading={remove.isPending}
                onPress={() => void confirm(t('m.company.logoRemove'), t('m.company.logoRemoveBody'), t('m.company.logoRemove'), true)
                  .then((ok) => { if (ok) { upload.reset(); remove.mutate(null, { onSuccess: () => void refresh() }); } })}
              />
            ) : null}
            <Text variant="caption" tone="faint">{t('m.company.logoHint')}</Text>
          </View>
        ) : null}
      </Card>
    </>
  );
}

function Profile({ organization }: { organization: CurrentOrganization }) {
  const { t, errorText } = useI18n();
  const queries = useQueryClient();
  const [displayName, setDisplayName] = useState(organization.displayName);
  const [legalName, setLegalName] = useState(organization.legalName ?? '');
  const save = useOrgMutation((client, id, body: { displayName: string; legalName: string | null }) => client.updateOrganization(id, body));
  const manage = organization.canManage;
  return (
    <>
      <SectionHeader title={t('m.company.profile')} />
      <Card>
        {manage ? (
          <>
            <TextField label={t('org.create.displayName')} value={displayName} onChangeText={setDisplayName} maxLength={200} error={displayName.trim() ? null : t('m.common.required')} />
            <TextField label={t('org.create.legalName')} value={legalName} onChangeText={setLegalName} maxLength={300} />
            {save.error ? <Banner tone="negative" message={errorText(save.error)} /> : null}
            {save.isSuccess ? <Banner tone="positive" icon="checkmark-circle-outline" message={t('org.settings.saved')} /> : null}
            <Button
              label={t('m.common.save')}
              loading={save.isPending}
              disabled={!displayName.trim()}
              onPress={() => save.mutate({ displayName: displayName.trim(), legalName: legalName.trim() || null }, { onSuccess: () => void queries.invalidateQueries({ queryKey: ['me'] }) })}
            />
          </>
        ) : (
          <>
            <Field label={t('org.create.displayName')} value={organization.displayName} />
            <Field label={t('org.create.legalName')} value={organization.legalName ?? '—'} />
          </>
        )}
      </Card>
    </>
  );
}

const addressKeys = [
  ['line1', 'm.company.line1', 200],
  ['line2', 'm.company.line2', 200],
  ['city', 'm.company.city', 100],
  ['region', 'm.company.regionName', 100],
  ['postalCode', 'm.company.postalCode', 20],
] as const;

function Region({ organization, settings }: { organization: CurrentOrganization; settings: OrganizationSettings }) {
  const { t, lang, errorText } = useI18n();
  const queries = useQueryClient();
  const [country, setCountry] = useState(settings.country);
  const [timezone, setTimezone] = useState(settings.timezone);
  const [locale, setLocale] = useState<'tr' | 'en'>(settings.locale === 'en' ? 'en' : 'tr');
  const [currency, setCurrency] = useState(settings.baseCurrency);
  const [address, setAddress] = useState(() => Object.fromEntries(addressKeys.map(([k]) => [k, settings.address?.[k] ?? ''])) as Record<(typeof addressKeys)[number][0], string>);
  const save = useOrgMutation((client, id, _: null) => client.updateOrganizationSettings(id, {
    country,
    timezone: timezone.trim(),
    locale,
    ...(settings.baseCurrencyLocked ? {} : { baseCurrency: currency }),
    address: Object.values(address).some((v) => v.trim())
      ? { line1: address.line1.trim() || null, line2: address.line2.trim() || null, city: address.city.trim() || null, region: address.region.trim() || null, postalCode: address.postalCode.trim() || null }
      : null,
  }));
  const manage = organization.canManage;
  // Cihaz saat dilimi listesini veremiyorsa (bazı Hermes sürümleri) alan elle yazılır.
  const zones = availableTimeZones([settings.timezone]);
  const common = { placeholder: t('m.common.choose'), searchLabel: t('m.common.search'), closeLabel: t('m.common.close'), emptyLabel: t('m.common.noResults') };

  if (!manage) {
    return (
      <>
        <SectionHeader title={t('m.company.region')} />
        <Card>
          <Field label={t('org.region.country')} value={settings.country ? countryName(settings.country, lang) : '—'} />
          <Field label={t('org.region.timezone')} value={settings.timezone} />
          <Field label={t('org.region.language')} value={t(`m.company.language.${locale}`)} />
          <Field label={t('org.create.baseCurrency')} value={settings.baseCurrency} />
          {addressKeys.map(([k, label]) => (settings.address?.[k] ? <Field key={k} label={t(label)} value={settings.address[k]!} /> : null))}
          <Banner tone="info" message={t('org.settings.readOnly')} />
        </Card>
      </>
    );
  }

  return (
    <>
      <SectionHeader title={t('m.company.region')} />
      <Card>
        <SelectField {...common} label={t('org.region.country')} value={country} onChange={setCountry}
          options={countryCodes.map((c) => ({ value: c, label: countryName(c, lang), detail: c })).sort((a, b) => a.label.localeCompare(b.label, lang))} />
        {zones.length > 10
          ? <SelectField {...common} label={t('org.region.timezone')} value={timezone} onChange={setTimezone} options={zones.map((z) => ({ value: z, label: z }))} />
          : <TextField label={t('org.region.timezone')} value={timezone} onChangeText={setTimezone} autoCapitalize="none" autoCorrect={false} maxLength={64} />}
        <SelectField {...common} label={t('org.region.language')} value={locale} onChange={(v) => setLocale(v as 'tr' | 'en')}
          options={[{ value: 'tr', label: t('m.company.language.tr') }, { value: 'en', label: t('m.company.language.en') }]} />
        {settings.baseCurrencyLocked ? (
          <>
            <Field label={t('org.create.baseCurrency')} value={settings.baseCurrency} />
            <Text variant="caption" tone="faint">{t('org.settings.currencyLocked')}</Text>
          </>
        ) : (
          <>
            <SelectField {...common} label={t('org.create.baseCurrency')} value={currency} onChange={setCurrency} options={supportedCurrencies.map((c) => ({ value: c, label: c }))} />
            <Text variant="caption" tone="faint">{t('org.region.currencyHint')}</Text>
          </>
        )}
        <Text variant="caption" tone="muted">{t('org.countryPack.none')}</Text>
      </Card>

      <SectionHeader title={t('m.company.address')} />
      <Card>
        {addressKeys.map(([k, label, max]) => (
          <TextField key={k} label={t(label)} value={address[k]} maxLength={max} onChangeText={(v) => setAddress((a) => ({ ...a, [k]: v }))} />
        ))}
      </Card>

      {save.error ? <Banner tone="negative" message={(save.error as { code?: string }).code === 'base_currency_locked' ? t('error.base_currency_locked') : errorText(save.error)} /> : null}
      {save.isSuccess ? <Banner tone="positive" icon="checkmark-circle-outline" message={t('org.settings.saved')} /> : null}
      <Button label={t('org.settings.save')} loading={save.isPending} onPress={() => save.mutate(null, { onSuccess: () => void queries.invalidateQueries({ queryKey: ['me'] }) })} />
    </>
  );
}
