// G1 küresel temel (K125–K132): organizasyon kurulumu ve ayarlarda ülke, para birimi, saat dilimi ve dil seçicileri;
// tarayıcıdan sessiz çıkarım yok; ülke paketi notu; biçimlendirme çekirdekten (tek yer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { catalogs } from '@accrora/i18n';

const web = new URL('../', import.meta.url);
const read = (p: string) => readFile(new URL(p, web), 'utf8');

test('the region fields offer country, base currency, time zone and language as native, labelled selects', async () => {
  const src = await read('components/region-fields.tsx');
  for (const name of ['country', 'baseCurrency', 'timezone', 'locale']) assert.match(src, new RegExp(`name="${name}"`), name);
  assert.match(src, /countryCodes/);
  assert.match(src, /supportedCurrencies/);
  assert.match(src, /regionSuggestion/);
  assert.doesNotMatch(src, /style=\{|dangerouslySetInnerHTML|<script/);
  // Tarayıcının saat dilimi sessizce kullanılmaz: önce görünür seçici, sonra ülke önerisi.
  assert.doesNotMatch(src, /resolvedOptions\(\)\.timeZone/);
});

test('organization create (onboarding) and settings use the region fields and show the country pack note', async () => {
  const create = await read('components/organizations.tsx');
  assert.match(create, /RegionFields/);
  assert.doesNotMatch(create, /resolvedOptions\(\)\.timeZone/);
  const settings = await read('components/organization-settings.tsx');
  assert.match(settings, /RegionFields/);
  assert.match(settings, /baseCurrencyLocked/);
  assert.match(settings, /updateOrganizationSettings/);
  assert.match(await read('components/ledger/ledger-settings.tsx'), /OrganizationSettingsPanel/);
  for (const src of [create, settings]) {
    assert.match(src, /org\.countryPack\.none/);
    assert.doesNotMatch(src, /style=\{|dangerouslySetInnerHTML/);
  }
});

test('texts exist in both languages and never claim verified expert rules', () => {
  const keys = ['org.region.country', 'org.region.countryNone', 'org.region.timezone', 'org.region.language', 'org.region.suggested',
    'org.countryPack.none', 'org.settings.title', 'org.settings.currencyLocked', 'org.settings.saved', 'error.base_currency_locked',
    'audit.action.organization.settings_changed'] as const;
  for (const locale of ['tr', 'en'] as const) {
    const cat = catalogs[locale] as Record<string, string>;
    for (const k of keys) assert.ok(cat[k], `${locale} ${k}`);
    for (const [k, v] of Object.entries(cat)) {
      assert.doesNotMatch(v, /verified expert|uzman(lar)? tarafından doğrulanmış|doğrulanmış uzman/i, `${locale} ${k}`);
    }
  }
  assert.match(catalogs.tr['org.countryPack.none' as keyof typeof catalogs.tr] as string, /doğrulanmadı/);
  assert.match(catalogs.en['org.countryPack.none' as keyof typeof catalogs.en] as string, /not verified/);
});

test('amounts on screen come from the single core formatter', async () => {
  const src = await read('lib/app/format.ts');
  assert.match(src, /@accrora\/core/);
  const { formatAmount } = await import('../lib/app/format.ts');
  assert.equal(formatAmount('tr', '1500.00'), '1.500,00');
  assert.equal(formatAmount('en', '1500.000'), '1,500.000');
});

test('audit times are shown in the organization time zone', async () => {
  const src = await read('components/organization-detail.tsx');
  assert.match(src, /formatInstant\([^)]*org\.timezone/);
});
