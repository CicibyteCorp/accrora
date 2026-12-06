// Şirket profili ve ekranlar (K147–K149): saat dilimi önerisi (ülke + eyalet), şehir/eyalet/ülke/IANA/UTC farkıyla
// arama, adres alanları, organizasyon listesi kartları ve erişilebilir "Yeni şirket" penceresi, genel bakışta davet
// formu olmaması ve ekip sayfası. Satır içi stil veya betik yok (CSP).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import * as core from '@accrora/core';
import { catalogs } from '@accrora/i18n';

const web = new URL('../', import.meta.url);
const read = (p: string) => readFile(new URL(p, web), 'utf8');
type Core = Record<string, unknown> & typeof core;
const c = core as Core;
const fn = <T extends (...a: never[]) => unknown>(name: string): T => {
  const f = c[name];
  assert.equal(typeof f, 'function', `@accrora/core exports ${name}`);
  return f as T;
};
const zones = (): string[] => fn<(keep?: readonly string[]) => string[]>('availableTimeZones')();

test('the picker lists canonical IANA names (Asia/Kolkata, Europe/Kyiv), not legacy runtime aliases; a stored old name is kept', () => {
  const list = zones();
  assert.equal(list[0], 'UTC');
  for (const z of ['Asia/Kolkata', 'Europe/Kyiv', 'America/New_York', 'Europe/Istanbul']) assert.ok(list.includes(z), z);
  for (const z of ['Asia/Calcutta', 'Europe/Kiev', 'Asia/Saigon']) assert.ok(!list.includes(z), z);
  assert.equal(new Set(list).size, list.length);
  assert.ok(fn<(keep?: readonly string[]) => string[]>('availableTimeZones')(['Europe/Kiev']).includes('Europe/Kiev'));
});

test('country + state suggests the zone: US + DE gives America/New_York; the country default stays for others', () => {
  const suggest = fn<(country: string, region?: string | null) => string | null>('suggestTimeZone');
  const cases: [string, string | null, string][] = [
    ['US', 'DE', 'America/New_York'], ['US', 'Delaware', 'America/New_York'], ['US', 'california', 'America/Los_Angeles'],
    ['US', 'TX', 'America/Chicago'], ['US', 'AZ', 'America/Phoenix'], ['US', 'HI', 'Pacific/Honolulu'], ['US', null, 'America/New_York'],
    ['CA', 'BC', 'America/Vancouver'], ['CA', 'Québec', 'America/Toronto'], ['AU', 'WA', 'Australia/Perth'], ['AU', 'Queensland', 'Australia/Brisbane'],
    ['BR', 'AM', 'America/Manaus'], ['MX', 'BCN', 'America/Tijuana'], ['RU', 'Novosibirsk', 'Asia/Novosibirsk'],
    ['TR', null, 'Europe/Istanbul'], ['TR', 'İstanbul', 'Europe/Istanbul'], ['JP', 'Osaka', 'Asia/Tokyo'], ['US', 'Atlantis', 'America/New_York'],
  ];
  for (const [country, region, zone] of cases) assert.equal(suggest(country, region), zone, `${country} ${region}`);
  assert.equal(suggest('ZZ', null), null);
});

test('every US state and DC has a zone; every table and alias zone is a valid IANA name', () => {
  const subs = fn<(country: string) => readonly { code: string; zone: string }[]>('subdivisionsOf');
  const us = subs('US');
  assert.equal(us.length, 51);
  for (const country of ['US', 'CA', 'AU', 'BR', 'MX', 'RU']) {
    assert.ok(subs(country).length > 0, country);
    for (const s of subs(country)) assert.ok(core.isValidTimeZone(s.zone), `${country}-${s.code} ${s.zone}`);
  }
  const aliases = c.timeZoneAliases as readonly { name: string; zone: string }[];
  assert.ok(Array.isArray(aliases) && aliases.length > 150);
  for (const a of aliases) assert.ok(core.isValidTimeZone(a.zone), `${a.name} ${a.zone}`);
});

test('search finds the founder address zone by city or state, and zones by country, IANA name and UTC offset', () => {
  const search = fn<(q: string, z: readonly string[], o?: object) => { zone: string; city: string; country: string | null; offset: string; alias?: string }[]>('searchTimeZones');
  const all = zones();
  const names = (cc: string) => ['tr', 'en'].map((l) => new Intl.DisplayNames([l], { type: 'region' }).of(cc) ?? cc);
  const first = (q: string) => search(q, all, { countryNames: names })[0];
  assert.equal(first('Wilmington')?.zone, 'America/New_York');
  assert.equal(first('Wilmington')?.alias, 'Wilmington');
  assert.equal(first('delaware')?.zone, 'America/New_York');
  assert.equal(first('İstanbul')?.zone, 'Europe/Istanbul');
  assert.equal(first('istanbul')?.zone, 'Europe/Istanbul');
  assert.equal(first('America/New_York')?.zone, 'America/New_York');
  assert.equal(first('new york')?.zone, 'America/New_York');
  assert.ok(search('Japonya', all, { countryNames: names }).some((o) => o.zone === 'Asia/Tokyo'));
  assert.ok(search('Japan', all, { countryNames: names }).some((o) => o.zone === 'Asia/Tokyo'));
  const at = new Date('2026-01-15T12:00:00Z');
  const plus9 = search('UTC+9', all, { at });
  assert.ok(plus9.some((o) => o.zone === 'Asia/Tokyo'));
  assert.ok(plus9.every((o) => o.offset === 'UTC+09:00'));
  assert.ok(search('-05:00', all, { at }).some((o) => o.zone === 'America/New_York'));
  assert.ok(search('GMT+5:30', all, { at }).some((o) => o.zone === 'Asia/Kolkata'));
  const ny = search('America/New_York', all, { at })[0]!;
  assert.deepEqual([ny.city, ny.country, ny.offset], ['New York', 'US', 'UTC-05:00']);
  assert.equal(search('', all).length, all.length);
  assert.equal(search('zzzz-no-such-place', all).length, 0);
});

test('the time zone picker is searchable and shows city, country, IANA name and UTC offset; the address has its own fields', async () => {
  const src = await read('components/region-fields.tsx');
  assert.match(src, /searchTimeZones/);
  assert.match(src, /suggestTimeZone/);
  assert.match(src, /type="search"/);
  assert.match(src, /aria-controls=/);
  for (const name of ['line1', 'line2', 'city', 'region', 'postalCode']) assert.match(src, new RegExp(`name="address\\.${name}"`), name);
  assert.match(src, /autoComplete="address-line1"/);
  assert.match(src, /autoComplete="postal-code"/);
  assert.doesNotMatch(src, /style=\{|dangerouslySetInnerHTML|<script/);
});

test('organizations list: cards with initials, role and currency; the create form opens in an accessible dialog', async () => {
  const src = await read('components/organizations.tsx');
  assert.match(src, /RegionFields/);
  assert.match(src, /<Dialog\b/);
  assert.match(src, /aria-haspopup="dialog"/);
  assert.match(src, /returnFocus=\{newButton\}/);
  const dialog = await read('components/app/dialog.tsx');
  assert.match(dialog, /role="dialog"/);
  assert.match(dialog, /aria-modal="true"/);
  assert.match(dialog, /aria-labelledby=/);
  assert.match(dialog, /'Escape'/);
  assert.match(dialog, /'Tab'/);
  assert.doesNotMatch(dialog, /style=\{|dangerouslySetInnerHTML/);
  assert.match(src, /OrgAvatar/);
  assert.doesNotMatch(src, /style=\{|dangerouslySetInnerHTML/);
  const avatar = await read('components/app/org-avatar.tsx');
  assert.match(avatar, /initials/);
  assert.doesNotMatch(avatar, /style=\{|dangerouslySetInnerHTML/);
});

test('overview has no invite form; the team page owns invitations and is in the side menu', async () => {
  const overview = await read('components/organization-detail.tsx');
  assert.doesNotMatch(overview, /createInvitation|onInvite|org\.invite\.submit/);
  // Tek, salt okunur özet ucu: genel bakış API'ye ekran başına iki istek atar (organizasyon + özet); hız sınırı kovası korunur.
  assert.match(overview, /api\.overview\(/);
  const calls = overview.match(/api\.[a-zA-Z]+\(/g) ?? [];
  assert.deepEqual([...new Set(calls)].sort(), ['api.getOrganization(', 'api.overview(']);
  assert.doesNotMatch(overview, /style=\{|dangerouslySetInnerHTML/);
  await stat(new URL('app/[locale]/(app)/organizations/[id]/team/page.tsx', web));
  const team = await read('components/organization-team.tsx');
  assert.match(team, /createInvitation/);
  assert.match(team, /const invitable = \['admin', 'accountant', 'member', 'viewer'\]/);
  const nav = await read('lib/app/nav.ts');
  assert.match(nav, /\['team', '\/team', 'app\.nav\.team', 'team'\]/);
});

test('new texts exist in both languages', () => {
  const keys = ['app.nav.team', 'org.new.button', 'org.new.close', 'org.address.title', 'org.address.line1', 'org.address.line2',
    'org.address.city', 'org.address.region', 'org.address.postalCode', 'org.region.timezoneSearch', 'org.region.timezoneSuggestedState',
    'org.region.timezoneNoMatch', 'org.overview.status', 'org.overview.approvals', 'org.overview.drafts', 'org.overview.lock',
    'org.overview.receivables', 'org.overview.payables', 'org.overview.cash', 'org.overview.pl', 'org.overview.activity',
    'org.overview.allClear', 'org.overview.lockNone', 'org.overview.noCash', 'org.overview.noActivity'];
  for (const l of ['tr', 'en'] as const) {
    const cat = catalogs[l] as Record<string, string>;
    for (const k of keys) assert.ok(cat[k], `${l} ${k}`);
  }
});
