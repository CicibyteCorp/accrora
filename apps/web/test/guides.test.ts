// Rehberler (DECISIONS K141–K146): modül başına TR/EN yardım sayfaları, yalnız bugün çalışan özellikler.
//  - her rehberin iki dilde başlığı, özeti ve adımları var; iki dilin bölüm/adım yapısı aynı
//  - rehberin andığı her ekran rotası (app/[locale]/… page.tsx) ve her özellik (features.ts kanıtı) gerçekten var
//  - adımlarda geçen her arayüz etiketi ({{anahtar}}) iki katalogda var ve bir ekran dosyasında gerçekten kullanılıyor
//  - yasaklı ifade yok (fiyat, uyumluluk, sertifika, "doğrulanmış" iddiası…)
//  - "Bu rehber yanlış/eksik mi? Bildir" bağlantısı geçerli destek referansı (guide:<kimlik>) kurar
//  - üretimde rehberler dizinlenir: X-Robots-Tag yok, robots.txt izin verir, site haritasında hreflang ile
//  - uygulamanın yan menüsünde "Yardım" bölümü: rehberler, destek talebi, web sitesi
// Sayfaların gerçekten 200 döndüğünü duman testi (scripts/smoke/site-check.mjs), tarayıcıda gezinmeyi, CSP'yi, axe'ı ve
// 375 px'i Playwright (apps/e2e/tests/guides.spec.ts) denetler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readdir, readFile } from 'node:fs/promises';
import { catalogs, locales, type MessageKey } from '@accrora/i18n';
import { isSupportRef } from '@accrora/core';

const T = { timeout: 15_000 };
const web = new URL('../', import.meta.url);
const repo = new URL('../../../', import.meta.url);
const PROD = 'https://accrora.cicibyte.com';
const guidesLib = () => import('../lib/guides/index.ts');

const EXPECTED = [
  'getting-started', 'chart-of-accounts', 'journal-approval', 'period-lock', 'contacts', 'income-expenses',
  'invoices-payments', 'reports-csv', 'data-export', 'import', 'team-roles', 'security-2fa', 'support-tickets',
];

// Site listesi (site.test.ts, K80) + rehbere özgü iddialar: doğrulanmış/garantili, yasal/vergi uygunluğu.
const FORBIDDEN = [
  /\bprice/i, /\bpricing/i, /fiyat/i, /ücret/i, /\bfree\b/i, /ücretsiz/i, /\bcertif/i, /sertifika/i,
  /e-?fatura/i, /e-?invoice/i, /e-?arşiv/i, /e-?defter/i, /\bcomplian/i, /uyumlu/i, /uyumluluk/i,
  /beyanname/i, /tax filing/i, /bank (feed|connection|sync)/i, /banka (bağlantı|entegrasyon)/i,
  /testimonial/i, /\bverified\b/i, /doğrulanmış/i, /guarantee/i, /garanti/i, /legally/i, /yasal olarak/i,
  /\bforum\b/i,
];

async function walk(dir: URL): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const u = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
    if (e.isDirectory()) out.push(...await walk(u));
    else if (/\.tsx?$/.test(e.name)) out.push(await readFile(u, 'utf8'));
  }
  return out;
}

test('there is a guide for every working module, in TR and EN, with the same structure', T, async () => {
  const { guideIds, guideContent } = await guidesLib();
  assert.deepEqual([...guideIds], EXPECTED);
  for (const id of EXPECTED) {
    const [tr, en] = locales.map((l) => guideContent[l][id as (typeof guideIds)[number]]);
    for (const [l, g] of [['tr', tr], ['en', en]] as const) {
      assert.ok(g, `${l}:${id}`);
      assert.ok(g.title.trim().length >= 3 && g.summary.trim().length >= 20, `${l}:${id} title/summary`);
      assert.ok(g.sections.length >= 1, `${l}:${id} sections`);
      for (const s of g.sections) assert.ok(s.heading.trim() && s.steps.length >= 1, `${l}:${id} ${s.heading}`);
    }
    assert.deepEqual(tr!.sections.map((s) => s.steps.length), en!.sections.map((s) => s.steps.length), `${id}: TR and EN steps`);
  }
});

test('every screen a guide mentions exists as a route, every feature has code evidence', T, async () => {
  const { guideMeta } = await guidesLib();
  const { verifiedFeatures } = await import('../lib/site/features.ts');
  const known = new Set<string>(verifiedFeatures.map((f) => f.id));
  assert.deepEqual(guideMeta.map((g) => g.id), EXPECTED);
  for (const g of guideMeta) {
    assert.ok(g.routes.length >= 1, `${g.id}: at least one screen`);
    for (const r of g.routes) {
      assert.doesNotMatch(r, /^\/|\.\./, `${g.id}: ${r}`);
      const page = (group: string) => access(new URL(`app/[locale]/${group}/${r ? `${r}/` : ''}page.tsx`, web)).then(() => true, () => false);
      assert.ok(await page('(app)') || await page('(site)'), `${g.id}: route ${r} has no page`);
    }
    for (const f of g.features) assert.ok(known.has(f), `${g.id}: feature ${f} is not in features.ts`);
    for (const e of g.evidence) {
      const src = await readFile(new URL(e.file, repo), 'utf8');
      assert.ok(src.includes(e.includes), `${g.id}: ${e.file} does not contain ${e.includes}`);
    }
  }
});

test('every interface label a guide names exists in both catalogs and is rendered by a screen', T, async () => {
  const { guideContent, guideIds, labelKeys } = await guidesLib();
  const screens = (await Promise.all([walk(new URL('components/', web)), walk(new URL('app/', web)), walk(new URL('lib/app/', web))])).flat().join('\n');
  const used = new Set<string>();
  for (const l of locales) {
    for (const id of guideIds) {
      const g = guideContent[l][id];
      for (const text of [g.summary, ...g.sections.flatMap((s) => [s.heading, ...s.steps, ...(s.note ? [s.note] : [])])]) {
        for (const key of labelKeys(text)) used.add(key);
        assert.doesNotMatch(text.replace(/\{\{[a-zA-Z0-9_.]+\}\}/g, ''), /\{\{|\}\}/, `${l}:${id} broken label token`);
      }
    }
  }
  assert.ok(used.size >= 40, `labels referenced: ${used.size}`);
  for (const key of used) {
    for (const l of locales) assert.ok(key in catalogs[l], `${l}: ${key} missing in catalog`);
    // Ekranda sabit anahtar ya da son bölümü değişken olan şablon (ör. `doc.category.${docKind}`).
    const dynamic = '`' + key.slice(0, key.lastIndexOf('.') + 1) + '${';
    assert.ok(screens.includes(`'${key}'`) || screens.includes(`"${key}"`) || screens.includes(dynamic), `${key} is not used by any screen`);
  }
});

test('no pricing, compliance, certification or "verified" claims; forum stays deferred', T, async () => {
  const { guideContent, guideText } = await guidesLib();
  for (const l of locales) {
    const keys = Object.entries(catalogs[l]).filter(([k]) => k.startsWith('guides.') || k.startsWith('help.')).map(([, v]) => v);
    const text = Object.values(guideContent[l]).map((g) => [g.title, g.summary, ...g.sections.flatMap((s) => [s.heading, ...s.steps, s.note ?? ''])]
      .map((x) => guideText(l, x)).join('\n')).join('\n') + '\n' + keys.join('\n');
    for (const word of FORBIDDEN) assert.doesNotMatch(text, word, `${l}: ${word}`);
  }
});

test('"Is this guide wrong or incomplete? Report it" opens a correction ticket with a valid guide reference', T, async () => {
  const { guideIds, guideReportHref } = await guidesLib();
  const { newTicketPrefill } = await import('../lib/support.ts');
  for (const l of locales) {
    for (const id of guideIds) {
      const href = guideReportHref(l, id);
      const url = new URL(href, 'http://x');
      assert.equal(url.pathname, `/${l}/support/new`);
      assert.equal(url.searchParams.get('type'), 'correction');
      assert.equal(url.searchParams.get('ref'), `guide:${id}`);
      assert.ok(isSupportRef(`guide:${id}`), id);
      assert.deepEqual(newTicketPrefill(Object.fromEntries(url.searchParams)), { type: 'correction', ref: `guide:${id}`, from: null });
    }
  }
  assert.equal(newTicketPrefill({ ref: 'guide:../x' }).ref, null);
  assert.match(catalogs.tr['support.new.refGuide' as MessageKey], /\{ref\}/);
  const page = await readFile(new URL('app/[locale]/(site)/guides/[slug]/page.tsx', web), 'utf8');
  assert.match(page, /guideReportHref/);
  assert.match(page, /guides\.report/);
});

test('production indexes the guides: no X-Robots-Tag, robots.txt allows them, sitemap with hreflang', T, async () => {
  const { robotsTag, robotsRules, sitemapEntries, guidePath } = await import('../lib/site/seo.ts');
  const { guideIds } = await guidesLib();
  const entries = sitemapEntries(PROD);
  const allow = ([] as string[]).concat(robotsRules(PROD).rules.allow ?? []);
  for (const l of locales) {
    assert.equal(robotsTag(`/${l}/guides`, true), null);
    assert.equal(robotsTag(`/${l}/guides`, false), 'noindex, nofollow');
    assert.equal(robotsTag(`/${l}/guides/no-such-guide`, true), 'noindex');
    assert.ok(allow.includes(`/${l}/guides`), `${l} allow`);
    for (const id of [null, ...guideIds]) {
      const p = guidePath(l, id);
      assert.equal(p, id ? `/${l}/guides/${id}` : `/${l}/guides`);
      assert.equal(robotsTag(p, true), null, p);
      const e = entries.find((x) => x.url === PROD + p);
      assert.ok(e, `sitemap ${p}`);
      assert.deepEqual(e.alternates.languages, { tr: PROD + guidePath('tr', id), en: PROD + guidePath('en', id), 'x-default': PROD + guidePath('tr', id) });
    }
  }
  const dev = robotsRules('http://127.0.0.1:8060');
  assert.deepEqual(dev.rules.allow, []);
});

test('the app side menu has a Help section: guides, support request, website (TR and EN)', T, async () => {
  const { appNav } = await import('../lib/app/nav.ts');
  for (const l of locales) {
    for (const path of [`/${l}/organizations`, `/${l}/account/security`, `/${l}/organizations/0f8fad5b-d9cb-469f-a165-70867728950e/journal`]) {
      const nav = appNav(l, path);
      assert.deepEqual(nav.help.map((i) => [i.key, i.href]), [['guides', `/${l}/guides`], ['newRequest', `/${l}/support/new`], ['website', `/${l}`]], path);
      for (const i of nav.help) assert.ok(catalogs[l][i.label].trim(), `${l}: ${i.label}`);
    }
  }
  assert.equal(catalogs.tr['help.guides' as MessageKey], 'Rehberler');
  assert.equal(catalogs.en['help.guides' as MessageKey], 'Guides');
  const side = await readFile(new URL('components/app/side-nav.tsx', web), 'utf8');
  assert.match(side, /help/);
  // Sitenin üst menüsünde de rehberler.
  const header = await readFile(new URL('components/site/header.tsx', web), 'utf8');
  assert.match(header, /\/guides/);
});
