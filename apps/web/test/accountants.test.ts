// G2 (DECISIONS K156–K163), web tarafı:
//  - rehber (dizin) sayfası herkese açık site sayfasıdır: üretimde dizinlenir (K81/K143 kuralı), robots.txt ve site
//    haritasında; üretim dışında noindex
//  - "Bildir" bağlantısı düzeltme türünde directory:<kimlik> referanslı yeni talep formu
//  - her girişte "doğrulanmamıştır" işareti iki dilde var
//  - bozuk yüzde kodlu adres (/tr/privacy/%E0%A4%A) 500 değil 400 (proxy.ts, lib/url-guard.ts)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { catalogs, t } from '@accrora/i18n';

const PROD = 'https://accrora.cicibyte.com';

test('the directory is a public, indexable site page in production only', async () => {
  const { robotsTag, robotsRules, sitemapEntries, isMarketingPath } = await import('../lib/site/seo.ts');
  for (const l of ['tr', 'en']) {
    assert.equal(isMarketingPath(`/${l}/directory`), true);
    assert.equal(robotsTag(`/${l}/directory`, true), null);
    assert.equal(robotsTag(`/${l}/directory`, false), 'noindex, nofollow');
    assert.equal(robotsTag(`/${l}/directory/x`, true), 'noindex');
    assert.ok(robotsRules(PROD).rules.allow!.includes(`/${l}/directory`));
    assert.ok(sitemapEntries(PROD).some((e) => e.url === `${PROD}/${l}/directory`));
  }
  assert.deepEqual(robotsRules('http://127.0.0.1:8060').rules.allow, []);
});

test('every directory entry carries the unverified label and a report link with directory:<id>', async () => {
  assert.equal(t('tr', 'directory.unverified'), 'Bilgiler doğrulanmamıştır');
  assert.equal(t('en', 'directory.unverified'), 'Information not verified');
  const { directoryReportHref } = await import('../lib/directory.ts');
  const id = '0b6f5c1e-8d2a-4b7e-9f3c-1a2b3c4d5e6f';
  assert.equal(directoryReportHref('tr', id), `/tr/support/new?type=correction&ref=directory%3A${id}`);
  const page = await readFile(new URL('../components/directory/directory-list.tsx', import.meta.url), 'utf8');
  assert.match(page, /directory\.unverified/);
  assert.match(page, /data-directory-report/);
  assert.match(page, /rel="nofollow noopener noreferrer ugc"/);
});

test('account type and directory texts exist in both languages; no pricing words', () => {
  const keys = ['accountType.business', 'accountType.accountant', 'accountType.advisor', 'accountType.legend', 'accountType.noPermissions',
    'clients.title', 'clients.pendingApprovals', 'clients.lastActivity', 'clients.newClient', 'directory.title', 'directory.publish',
    'directory.unpublish', 'directory.report'] as const;
  for (const k of keys) for (const l of ['tr', 'en'] as const) assert.ok((catalogs[l] as Record<string, string>)[k], `${l} ${k}`);
  for (const l of ['tr', 'en'] as const) {
    const text = Object.entries(catalogs[l]).filter(([k]) => k.startsWith('directory.') || k.startsWith('clients.')).map(([, v]) => v).join(' ');
    assert.ok(!/price|pricing|fee|commission|fiyat|ücret|komisyon/i.test(text), l);
  }
});

test('a malformed percent-encoded path is detected; valid encodings are not', async () => {
  const { malformedPath } = await import('../lib/url-guard.ts');
  for (const bad of ['/tr/privacy/%E0%A4%A', '/en/%E0%A4%A', '/%C0', '/tr/guides/%ZZ', '/tr/%']) assert.equal(malformedPath(bad), true, bad);
  for (const ok of ['/tr', '/tr/privacy', '/en/guides/import', '/tr/%C4%B0zmir', '/en/a%20b']) assert.equal(malformedPath(ok), false, ok);
  const proxy = await readFile(new URL('../proxy.ts', import.meta.url), 'utf8');
  assert.match(proxy, /malformedPath\(/);
  assert.match(proxy, /status: 400/);
});

test('directory moderation (K164–K167): admin page and support link, owner locked state in TR/EN, no reason shown to the owner', async () => {
  for (const k of ['directory.locked', 'directory.lockedHelp', 'directory.contactSupport', 'platform.directory.title', 'platform.directory.lock',
    'platform.directory.unlock', 'platform.directory.reason', 'platform.directory.locked', 'platform.directory.open'] as const) {
    for (const l of ['tr', 'en'] as const) assert.ok((catalogs[l] as Record<string, string>)[k], `${l} ${k}`);
  }
  assert.equal(t('tr', 'directory.locked'), 'Kilitlendi: destek ekibi yayından kaldırdı');
  assert.equal(t('en', 'directory.locked'), 'Locked by support');
  const editor = await readFile(new URL('../components/account-profile.tsx', import.meta.url), 'utf8');
  assert.match(editor, /data-directory-locked/);
  assert.match(editor, /support\/new/);
  assert.doesNotMatch(editor, /lockedReason|locked_reason/);
  const ticket = await readFile(new URL('../app/[locale]/(app)/platform/support/[ticketId]/page.tsx', import.meta.url), 'utf8');
  assert.match(ticket, /data-directory-admin-link/);
  const page = await readFile(new URL('../app/[locale]/(app)/platform/directory/[profileId]/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /platformGate/);
  assert.match(page, /NotEligible/);
});
