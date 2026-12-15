// Ülke paketi ekranı (K187–K193): öneriler, kaynak bağlantısı, "Bu kural yanlış mı?" (düzeltme talebi, paket ve öğe
// kimliği), açık kabul, sürüm değişikliklerinin görünmesi; uyarı metni uyumluluk iddiası taşımaz (TASLAK, kurucu onayı).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { catalogs } from '@accrora/i18n';

const web = new URL('../', import.meta.url);
const read = (p: string) => readFile(new URL(p, web), 'utf8');

const KEYS = [
  'pack.title', 'pack.notice', 'pack.noPack', 'pack.preview', 'pack.accept', 'pack.acceptHelp', 'pack.current', 'pack.update.title',
  'pack.update.accept', 'pack.update.added', 'pack.update.removed', 'pack.update.changed', 'pack.taxRates', 'pack.accounts',
  'pack.settings', 'pack.source', 'pack.validFrom', 'pack.wrong', 'pack.adopt', 'pack.adoptSelected', 'pack.status.available',
  'pack.status.adopted', 'pack.status.exists', 'pack.status.expired', 'pack.notFound', 'pack.sources', 'pack.checkedAt',
  'pack.managersOnly', 'pack.adopted', 'pack.skipped.account_code_exists', 'pack.skipped.already_adopted', 'pack.skipped.expired',
  'pack.entry.title', 'pack.entry.text', 'pack.entry.link', 'pack.mapping', 'org.countryPack.active',
  'ledger.error.country_pack_conflict', 'ledger.error.country_pack_version_mismatch', 'ledger.error.country_pack_not_active', 'ledger.error.country_pack_country_mismatch',
  'ledger.error.country_pack_not_latest', 'ledger.error.pack_item_not_adoptable', 'ledger.error.unknown_pack_item',
  'audit.action.country_pack.accepted', 'audit.action.country_pack.item_adopted',
] as const;

test('the country pack page exists, links to sources and offers a correction ticket per item', async () => {
  const page = await read('app/[locale]/(app)/organizations/[id]/country-pack/page.tsx');
  assert.match(page, /CountryPackScreen/);
  const src = await read('components/ledger/country-pack.tsx');
  assert.match(src, /supportNewTicketHref/);
  assert.match(src, /type: 'correction'/);
  assert.match(src, /item\.ref/);
  assert.match(src, /rel="noopener noreferrer"/);
  assert.match(src, /pack\.notice/);
  assert.match(src, /acceptCountryPack/);
  assert.match(src, /adoptCountryPackItems/);
  // Kabul her zaman açık: beklenen sürüm gönderilir (sessiz geçiş yok).
  assert.match(src, /expectedVersion/);
  assert.doesNotMatch(src, /style=\{|dangerouslySetInnerHTML|<script/);
});

test('the ledger settings and organization settings lead to the pack', async () => {
  assert.match(await read('components/ledger/ledger-settings.tsx'), /CountryPackEntryCard/);
  const settings = await read('components/organization-settings.tsx');
  assert.match(settings, /org\.countryPack\.none/);
  assert.match(settings, /org\.countryPack\.active/);
});

test('pack texts exist in both languages and never claim compliance', () => {
  for (const locale of ['tr', 'en'] as const) {
    const cat = catalogs[locale] as Record<string, string>;
    for (const k of KEYS) assert.ok(cat[k], `${locale} ${k}`);
    for (const [k, v] of Object.entries(cat)) {
      if (!k.startsWith('pack.') && !k.startsWith('org.countryPack')) continue;
      assert.doesNotMatch(v, /uyumlu(dur|luk sağla)|yasal uyumluluk sağlanır|garanti|compliant|ensures compliance|guarantee/i, `${locale} ${k}`);
    }
  }
  assert.match(catalogs.tr['pack.notice' as keyof typeof catalogs.tr] as string, /mali müşavir/i);
  assert.match(catalogs.en['pack.notice' as keyof typeof catalogs.en] as string, /accountant/);
});

test('K199 the screen shows pack scope notes (US: local rates out of scope), pack labels and information-only items', async () => {
  const src = await read('components/ledger/country-pack.tsx');
  assert.match(src, /state\.scopeNotes/);
  assert.match(src, /data-testid="pack-scope-notes"/);
  assert.match(src, /state\.labels\.taxRates/);
  assert.match(src, /state\.labels\.accounts/);
  assert.match(src, /state\.labels\.notice/);
  assert.match(src, /kind === 'info'/);
  assert.match(src, /data-testid="pack-info"/);
  // Giriş kartı ülkeye özgü vergi adı taşımaz (TR: KDV, US: satış vergisi).
  for (const locale of ['tr', 'en'] as const) {
    const cat = catalogs[locale] as Record<string, string>;
    assert.doesNotMatch(cat['pack.entry.text']!, /KDV|VAT/, locale);
    assert.ok(cat['pack.info'], `${locale} pack.info`);
    assert.ok(cat['pack.scopeNotes'], `${locale} pack.scopeNotes`);
  }
});

test('K212 account suggestions are grouped by form; the group matching the company entity type comes first, others fold', async () => {
  const src = await read('components/ledger/country-pack.tsx');
  assert.match(src, /state\.accountGroups/);
  assert.match(src, /state\.entityType/);
  assert.match(src, /data-testid=\{`pack-group-\$\{g\.id\}`\}/);
  assert.match(src, /data-testid="pack-group-others"/);
  for (const locale of ['tr', 'en'] as const) {
    const cat = catalogs[locale] as Record<string, string>;
    for (const k of ['pack.group.yours', 'pack.group.pickType', 'pack.group.others']) assert.ok(cat[k], `${locale} ${k}`);
  }
});

test('K212 the Delaware franchise tax calculator runs in the browser with the core function and saves nothing', async () => {
  const src = await read('components/company/franchise-tax.tsx');
  assert.match(src, /delawareFranchiseTax/);
  assert.doesNotMatch(src, /\bapi\./, 'no API call: nothing is saved or sent');
  const screen = await read('components/company/company-screen.tsx');
  assert.match(screen, /us-de\.franchise-tax/);
  for (const locale of ['tr', 'en'] as const) {
    const cat = catalogs[locale] as Record<string, string>;
    for (const code of ['no_classes', 'shares', 'par', 'issued', 'assets']) assert.ok(cat[`franchise.error.${code}`], `${locale} ${code}`);
    assert.match(cat['franchise.notes']!, /CPA/);
  }
});

test('K212 number input follows the locale (TR 1.234,56; EN 1,234.56)', async () => {
  const { normalizeNumber } = await import('../lib/app/number-input.ts');
  assert.equal(normalizeNumber('tr', '0,00001', false), '0.00001');
  assert.equal(normalizeNumber('tr', '1.234,56', false), '1234.56');
  assert.equal(normalizeNumber('en', '1,234.56', false), '1234.56');
  assert.equal(normalizeNumber('tr', '10.000.000', true), '10000000');
  assert.equal(normalizeNumber('en', '10,000,000', true), '10000000');
});
