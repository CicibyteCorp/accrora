// Tanıtım sitesi (DECISIONS K80–K84): sayfalar, gerçekten var olan özellikler, yasaklı ifadeler, yasal bağlantılar,
// üretim / üretim dışı dizinleme davranışı. Sayfaların gerçekten 200 döndüğünü duman testi (scripts/smoke/check.mjs),
// tarayıcıda gezinmeyi ve erişilebilirliği Playwright (apps/e2e/tests/site.spec.ts) denetler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { catalogs, locales } from '@accrora/i18n';

const seo = () => import('../lib/site/seo.ts');
const features = () => import('../lib/site/features.ts');
const content = () => import('../lib/site/content.ts');
const company = () => import('../lib/site/company.ts');

const repo = new URL('../../../', import.meta.url);
const PROD = 'https://accrora.cicibyte.com';

// Kodda doğrulanmış özellikler (görev tanımındaki liste; her biri features.ts'te kanıt dosyasıyla).
const EXPECTED_FEATURES = [
  'ledger', 'chart-of-accounts', 'journal-approval', 'period-lock', 'contacts', 'income-expense-receipts',
  'sales-invoices', 'credit-notes', 'supplier-bills', 'payments', 'pdf-invoices', 'aging', 'reports',
  'csv-export', 'teams', 'two-factor', 'languages',
];
const MARKETING = ['', 'features', 'about', 'contact', 'privacy', 'terms', 'cookies', 'account-deletion'];

// Fiyat, sertifika/uyumluluk, e-belge, vergi beyanı ve banka bağlantısı iddiası yok (görev tanımı, K57, K65).
const APPROVED_NO_FEE = { tr: 'Accrora aracı değildir, ücret veya komisyon almaz.', en: 'Accrora is not an intermediary and takes no fee or commission.' } as const;
const FORBIDDEN = [
  /\bprice/i, /\bpricing/i, /fiyat/i, /ücret/i, /\bfree\b/i, /ücretsiz/i, /\bcertif/i, /sertifika/i,
  /e-?fatura/i, /e-?invoice/i, /e-?arşiv/i, /e-?defter/i, /\bcomplian/i, /uyumlu/i, /uyumluluk/i,
  /beyanname/i, /tax filing/i, /bank (feed|connection|sync)/i, /banka (bağlantı|entegrasyon)/i,
  /testimonial/i, /\b\d[\d.,]*\+? (users|customers|kullanıcı|müşteri)/i,
];

test('only the production origin is indexable', async () => {
  const { isIndexable, PRODUCTION_ORIGIN } = await seo();
  assert.equal(PRODUCTION_ORIGIN, PROD);
  assert.equal(isIndexable(PROD), true);
  assert.equal(isIndexable(`${PROD}/`), true);
  for (const other of [undefined, '', 'http://127.0.0.1:8060', 'http://100.83.19.28:8062', 'http://accrora.cicibyte.com', 'https://staging.accrora.cicibyte.com', `${PROD}.evil.example`]) {
    assert.equal(isIndexable(other), false, String(other));
  }
});

test('X-Robots-Tag: non-production never indexed; production indexes only marketing pages', async () => {
  const { robotsTag } = await seo();
  for (const locale of locales) {
    for (const slug of MARKETING) {
      const path = slug ? `/${locale}/${slug}` : `/${locale}`;
      assert.equal(robotsTag(path, false), 'noindex, nofollow', path);
      assert.equal(robotsTag(path, true), null, path);
      assert.equal(robotsTag(`${path}/`, true), null, `${path}/`);
    }
    for (const app of ['sign-in', 'sign-up', 'organizations', 'organizations/x/journal', 'account/security', 'reset-password', 'invitations/accept', 'features/x']) {
      assert.equal(robotsTag(`/${locale}/${app}`, true), 'noindex', app);
      assert.equal(robotsTag(`/${locale}/${app}`, false), 'noindex, nofollow', app);
    }
  }
});

test('robots.txt: production allows the marketing pages and lists the sitemap; elsewhere everything is disallowed', async () => {
  const { robotsRules } = await seo();
  const prod = robotsRules(PROD);
  const rules = Array.isArray(prod.rules) ? prod.rules : [prod.rules];
  assert.equal(rules.length, 1);
  const allow = ([] as string[]).concat(rules[0]!.allow ?? []);
  for (const locale of locales) {
    for (const slug of MARKETING) assert.ok(allow.includes(slug ? `/${locale}/${slug}` : `/${locale}$`), `${locale}/${slug}`);
  }
  assert.ok(allow.includes('/_next/static/'));
  assert.deepEqual(([] as string[]).concat(rules[0]!.disallow ?? []), ['/']);
  assert.equal(prod.sitemap, `${PROD}/sitemap.xml`);

  for (const other of [undefined, 'http://127.0.0.1:8060']) {
    const r = robotsRules(other);
    const rr = Array.isArray(r.rules) ? r.rules : [r.rules];
    assert.deepEqual(([] as string[]).concat(rr[0]!.disallow ?? []), ['/']);
    assert.deepEqual(([] as string[]).concat(rr[0]!.allow ?? []), []);
    assert.equal(r.sitemap, undefined);
  }
});

test('sitemap lists every marketing page in both languages with hreflang alternates', async () => {
  const { sitemapEntries } = await seo();
  const entries = sitemapEntries(PROD);
  // Tanıtım sayfaları + rehber dizini ve 13 rehber (K143) + muhasebeci/mali müşavir rehberi (K159).
  assert.equal(entries.length, (MARKETING.length + 1 + 13 + 1) * locales.length);
  for (const locale of locales) {
    for (const slug of MARKETING) {
      const url = `${PROD}/${locale}${slug ? `/${slug}` : ''}`;
      const e = entries.find((x) => x.url === url);
      assert.ok(e, url);
      assert.deepEqual(e.alternates?.languages, {
        tr: `${PROD}/tr${slug ? `/${slug}` : ''}`,
        en: `${PROD}/en${slug ? `/${slug}` : ''}`,
        'x-default': `${PROD}/tr${slug ? `/${slug}` : ''}`,
      });
    }
  }
});

test('page alternates: canonical and hreflang for TR, EN and x-default', async () => {
  const { pageAlternates } = await seo();
  assert.deepEqual(pageAlternates('http://127.0.0.1:8060', 'en', 'features'), {
    canonical: 'http://127.0.0.1:8060/en/features',
    languages: { tr: 'http://127.0.0.1:8060/tr/features', en: 'http://127.0.0.1:8060/en/features', 'x-default': 'http://127.0.0.1:8060/tr/features' },
  });
  assert.equal(pageAlternates(PROD, 'tr', '').canonical, `${PROD}/tr`);
});

test('every feature on the features page was verified in the code (evidence file and marker)', async () => {
  const { verifiedFeatures } = await features();
  assert.deepEqual(verifiedFeatures.map((f) => f.id), EXPECTED_FEATURES);
  for (const f of verifiedFeatures) {
    assert.ok(f.evidence.length >= 2, `${f.id}: at least one API/DB and one screen evidence`);
    for (const e of f.evidence) {
      const src = await readFile(new URL(e.file, repo), 'utf8');
      assert.ok(src.includes(e.includes), `${f.id}: ${e.file} does not contain ${e.includes}`);
    }
  }
  const { siteContent } = await content();
  for (const locale of locales) {
    assert.deepEqual(Object.keys(siteContent[locale].features.items), EXPECTED_FEATURES, locale);
    for (const id of EXPECTED_FEATURES) {
      const item = siteContent[locale].features.items[id as keyof typeof siteContent.tr.features.items];
      assert.ok(item.title.trim() && item.text.trim(), `${locale}:${id}`);
    }
  }
});

test('no pricing, certification, e-invoice, tax filing, bank connection or fake social proof wording', async () => {
  const { siteContent } = await content();
  const siteKeys = (l: (typeof locales)[number]) =>
    Object.entries(catalogs[l]).filter(([k]) => k.startsWith('site.') || k.startsWith('nav.') || k.startsWith('footer.')).map(([, v]) => v);
  for (const locale of locales) {
    // Tek istisna: gizlilik politikasının rehber bölümündeki kurucu onaylı olumsuz cümle (K170; "ücret veya komisyon
    // almaz"). Yalnız bu tam cümle çıkarılır; başka her yerde yasak sözcükler aranmaya devam eder.
    const text = (JSON.stringify(siteContent[locale]) + '\n' + siteKeys(locale).join('\n')).replace(APPROVED_NO_FEE[locale], '');
    for (const word of FORBIDDEN) assert.doesNotMatch(text, word, `${locale}: ${word}`);
  }
});

test('company details are on the contact page, in the privacy policy (controller) and the terms', async () => {
  const { company: c } = await company();
  assert.equal(c.name, 'CiciByte Technology, Inc.');
  assert.equal(c.address, '2810 N Church St STE 91955, Wilmington, DE 19802, US');
  assert.equal(c.email, 'info@cicibyte.com');
  assert.equal(c.phone, '+90 535 489 50 50');
  assert.equal(c.phoneHref, 'tel:+905354895050');
  const { siteContent } = await content();
  for (const locale of locales) {
    for (const page of ['privacy', 'terms'] as const) {
      const text = JSON.stringify(siteContent[locale][page]);
      assert.ok(text.includes('{company}') || text.includes(c.name), `${locale}:${page} company`);
      assert.ok(text.includes('{email}') || text.includes(c.email), `${locale}:${page} email`);
    }
  }
  const contactPage = await readFile(new URL('../app/[locale]/(site)/contact/page.tsx', import.meta.url), 'utf8');
  for (const k of ['c.email', 'c.phoneHref', 'c.address', 'mailto:']) assert.ok(contactPage.includes(k) || contactPage.includes(k.replace('c.', 'company.')), k);
  assert.doesNotMatch(contactPage, /<form\b/, 'no contact form that sends email');
});

test('privacy policy covers the required topics in both languages', async () => {
  const { siteContent } = await content();
  for (const locale of locales) {
    const ids = siteContent[locale].privacy.sections.map((s) => s.id);
    for (const id of ['controller', 'data', 'purposes', 'retention', 'processors', 'transfers', 'rights', 'cookies', 'changes']) {
      assert.ok(ids.includes(id), `${locale}: privacy section ${id}`);
    }
    const text = JSON.stringify(siteContent[locale].privacy);
    for (const word of [/KVKK|6698/, /GDPR|2016\/679/, /Cloudflare/, /rate.limit|hız sınır/i]) assert.match(text, word, `${locale}: ${word}`);
    const terms = siteContent[locale].terms.sections.map((s) => s.id);
    for (const id of ['service', 'as-is', 'responsibility', 'no-advice', 'acceptable-use', 'termination', 'law', 'contact']) {
      assert.ok(terms.includes(id), `${locale}: terms section ${id}`);
    }
  }
});

test('account deletion page (Google Play) says how to ask, the reply time and what is kept (TR and EN)', async () => {
  const { siteContent } = await content();
  const expected = {
    tr: [/Accrora/, /uygulamadan istek açın/, /info@cicibyte\.com/, /30 gün içinde yanıtlarız/, /Kesinleşmiş muhasebe kayıtları saklanır/],
    en: [/Accrora/, /request in the app/, /info@cicibyte\.com/, /reply within 30 days/, /Posted accounting records are kept/],
  };
  for (const locale of locales) {
    const text = JSON.stringify(siteContent[locale].accountDeletion);
    for (const phrase of expected[locale]) assert.match(text, phrase, `${locale}: ${phrase}`);
  }
});

test('cookie notice lists exactly the strictly necessary auth cookies; nothing else sets cookies', async () => {
  const { siteContent } = await content();
  const { cookieRows } = await import('../lib/site/providers.ts');
  for (const locale of locales) {
    // Google ile giriş kapalıyken oturum, 2FA ve bekleyen davet çerezi (K151); açıkken durum çerezi de (test/google.test.ts).
    assert.deepEqual(cookieRows(siteContent[locale].cookies.cookieTable, { google: false }).map((c) => c.name), ['session_token', 'two_factor', 'accrora_invite'], locale);
  }
  const auth = await readFile(new URL('apps/api/src/auth.ts', repo), 'utf8');
  assert.match(auth, /cookieCache: \{ enabled: false \}/, 'no session_data cookie');
  assert.doesNotMatch(auth, /trustDevice|rememberMe/);
  // Web uygulaması çerez veya tarayıcı deposu kullanmaz.
  const { readdir } = await import('node:fs/promises');
  const files = (await readdir(new URL('../', import.meta.url), { recursive: true }))
    .filter((f) => /\.(ts|tsx)$/.test(f) && !f.startsWith('node_modules') && !f.startsWith('.next') && !f.startsWith('test'));
  for (const f of files) {
    const src = await readFile(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /document\.cookie|localStorage|sessionStorage|cookies\(\)\.set|trustDevice|rememberMe/, f);
  }
});

test('footer legal links point to existing pages; sign-up links to terms and privacy', async () => {
  const { legalLinks } = await seo();
  assert.deepEqual(legalLinks, ['privacy', 'terms', 'cookies']);
  for (const slug of MARKETING.filter(Boolean)) {
    await access(new URL(`../app/[locale]/(site)/${slug}/page.tsx`, import.meta.url));
  }
  // Tanıtım sayfalarında Zümrüt alt bilgisi, uygulama ekranlarında eski alt bilgi; ikisi de yasal bağlantıları taşır.
  for (const f of ['../components/site-footer.tsx', '../components/site/footer.tsx']) {
    const footer = await readFile(new URL(f, import.meta.url), 'utf8');
    assert.match(footer, /legalLinks/, f);
  }
  const site = await readFile(new URL('../app/[locale]/(site)/layout.tsx', import.meta.url), 'utf8');
  assert.match(site, /<ZmFooter\b/);
  assert.match(site, /<LanguageSwitcher\b/);
  const app = await readFile(new URL('../app/[locale]/(app)/layout.tsx', import.meta.url), 'utf8');
  assert.match(app, /<SiteFooter\b/);
  assert.match(app, /<LanguageSwitcher\b/);
  const layout = await readFile(new URL('../app/[locale]/layout.tsx', import.meta.url), 'utf8');
  assert.match(layout, /href="#main"/, 'skip link');
  const signUp = await readFile(new URL('../components/sign-up-form.tsx', import.meta.url), 'utf8');
  assert.match(signUp, /\/terms`/);
  assert.match(signUp, /\/privacy`/);
});

test('site UI strings exist in both languages', () => {
  for (const key of ['nav.features', 'nav.about', 'nav.contact', 'nav.skip', 'footer.legal', 'footer.privacy', 'footer.terms', 'footer.cookies', 'site.signUpLegal']) {
    for (const locale of locales) assert.ok(key in catalogs[locale], `${locale}: ${key}`);
  }
});

test('page responses are not transformed by intermediaries (Cache-Control: no-transform)', async () => {
  const { securityHeaders } = await import('../lib/csp.ts');
  for (const https of [true, false]) {
    const cc = (securityHeaders({ https }) as Record<string, string>)['Cache-Control'] ?? '';
    assert.match(cc, /\bno-transform\b/, String(https));
    assert.match(cc, /\bno-store\b/, 'dynamic, per-request nonce pages are never cached');
  }
  const proxy = await readFile(new URL('../proxy.ts', import.meta.url), 'utf8');
  assert.match(proxy, /securityHeaders\(/);
});

test('the mail server is described accurately: operated by us, hosted by Hostinger (privacy and about, TR and EN)', async () => {
  const { siteContent } = await content();
  for (const locale of locales) {
    const privacy = siteContent[locale].privacy;
    const processors = JSON.stringify(privacy.sections.find((s) => s.id === 'processors'));
    assert.match(processors, /Hostinger/, `${locale}: Hostinger listed as processor`);
    assert.match(JSON.stringify(privacy.sections.find((s) => s.id === 'transfers')), /Hostinger/, `${locale}: Hostinger in transfers`);
    assert.match(JSON.stringify(siteContent[locale].about), /Hostinger/, `${locale}: about page`);
    const all = JSON.stringify(siteContent[locale]);
    for (const claim of [/kendi posta sunucumuz/i, /kendi işlettiğimiz posta sunucusu/i, /our own mail server/i, /mail server we operate ourselves/i]) {
      assert.doesNotMatch(all, claim, `${locale}: ${claim}`);
    }
  }
});

test('the account menu reads only whether the session cookie exists (both cookie names); it never sets one', async () => {
  const { hasSessionCookie } = await import('../lib/session-cookie.ts');
  assert.equal(hasSessionCookie(['__Host-accrora.session_token']), true);
  assert.equal(hasSessionCookie(['better-auth.session_token']), true);
  assert.equal(hasSessionCookie([]), false);
  assert.equal(hasSessionCookie(['__Host-accrora.two_factor', 'session_token', 'x.session_token']), false);
  for (const group of ['(site)', '(app)']) {
    const layout = await readFile(new URL(`../app/[locale]/${group}/layout.tsx`, import.meta.url), 'utf8');
    assert.match(layout, /hasSessionCookie\(/, group);
    assert.doesNotMatch(layout, /\.set\(|\.delete\(/, group);
  }
});

test('footer copyright line has no doubled period after "Inc." (TR and EN)', async () => {
  const { copyrightLine, company: info } = await company();
  for (const locale of locales) {
    const line = copyrightLine(locale, 2026);
    assert.doesNotMatch(line, /\.\./, `${locale}: ${line}`);
    assert.ok(line.includes(info.name), `${locale}: company name kept`);
    assert.match(line, /^© 2026 CiciByte Technology, Inc\. \S/, locale);
  }
  const footer = await readFile(new URL('../components/site-footer.tsx', import.meta.url), 'utf8');
  assert.match(footer, /copyrightLine\(/);
});
