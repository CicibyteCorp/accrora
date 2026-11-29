// Platform paneli web tarafı (DECISIONS K106–K108): menüde ayrı "Platform" bölümü yalnız API erişim yoklaması 200
// dönerse; panel kapalıyken (ACCRORA_PLATFORM_ADMINS boş) veya yönetici değilken bölüm yok ve sayfalar 404. Yoklama
// yalnız oturum çerezini ve tarayıcı adını iletir, önbelleğe almaz. Üretim yığını: API platform.env dosyasını
// isteğe bağlı okur (dosya yoksa panel kapalı).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { catalogs, locales, type MessageKey } from '@accrora/i18n';

const web = new URL('../', import.meta.url);
const root = new URL('../../../', import.meta.url);
const read = (p: string) => readFile(new URL(p, web), 'utf8');
const T = { timeout: 15_000 };

test('side menu: a separate Platform section only when the API says the viewer may see it', T, async () => {
  const { appNav } = await import('../lib/app/nav.ts');
  assert.equal(appNav('en', '/en/organizations').platform, null, 'no section by default');
  assert.equal(appNav('en', '/en/organizations', { platform: false }).platform, null);
  const nav = appNav('en', '/en/platform/users', { platform: true });
  assert.deepEqual(nav.platform?.map((i) => i.href), ['/en/platform/organizations', '/en/platform/users', '/en/platform/health', '/en/platform/support']);
  assert.deepEqual(nav.platform?.filter((i) => i.current).map((i) => [i.key, i.current]), [['users', 'page']]);
  // Genel bölüm değişmez.
  assert.deepEqual(nav.general.map((i) => i.href), ['/en/organizations', '/en/account/security']);
  for (const locale of locales) {
    assert.ok('app.nav.platform' in catalogs[locale]);
    for (const item of appNav(locale, `/${locale}/platform/health`, { platform: true }).platform ?? []) {
      assert.ok(item.label in catalogs[locale], `${locale}: ${item.label}`);
      assert.ok(item.href.startsWith(`/${locale}/platform/`));
    }
  }
  const src = await read('components/app/side-nav.tsx');
  assert.match(src, /app\.nav\.platform/);
});

test('access probe: 404 or any failure means no panel; only the cookie and user agent are forwarded', T, async () => {
  const { createPlatformClient } = await import('../lib/platform.ts');
  const calls: { url: string; init: RequestInit }[] = [];
  const reply = (status: number, body: unknown) => async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  const headers = new Headers({ cookie: 'better-auth.session_token=abc', 'user-agent': 'UA/1', 'x-forwarded-for': '203.0.113.9', authorization: 'x' });

  const missing = createPlatformClient({ origin: 'http://api.test', fetchFn: reply(404, { error: { code: 'not_found' } }) as typeof fetch });
  assert.equal(await missing.access(headers), null);
  const call = calls.at(-1)!;
  assert.equal(call.url, 'http://api.test/v1/platform/access');
  assert.equal(call.init.cache, 'no-store');
  assert.equal(call.init.redirect, 'error');
  const sent = new Headers(call.init.headers);
  assert.deepEqual([...sent.keys()].sort(), ['cookie', 'user-agent']);

  const ok = createPlatformClient({ origin: 'http://api.test', fetchFn: reply(200, { eligible: true, reasons: [] }) as typeof fetch });
  assert.deepEqual(await ok.access(headers), { eligible: true, reasons: [] });
  const not = createPlatformClient({ origin: 'http://api.test', fetchFn: reply(200, { eligible: false, reasons: ['two_factor_disabled', 'bogus'] }) as typeof fetch });
  assert.deepEqual(await not.access(headers), { eligible: false, reasons: ['two_factor_disabled'] }, 'unknown reasons are dropped');
  const down = createPlatformClient({ origin: 'http://api.test', fetchFn: (async () => { throw new Error('ECONNREFUSED'); }) as typeof fetch });
  assert.equal(await down.access(headers), null);
  const noCookie = createPlatformClient({ origin: 'http://api.test', fetchFn: reply(200, { eligible: true, reasons: [] }) as typeof fetch });
  const before = calls.length;
  assert.equal(await noCookie.access(new Headers()), null, 'no cookie, no call');
  assert.equal(calls.length, before);
});

test('every "not eligible" reason has an explanation in both languages; Google-only accounts are told to set a password', T, async () => {
  const { PLATFORM_REASONS } = await import('../lib/platform.ts');
  assert.deepEqual([...PLATFORM_REASONS], ['email_not_verified', 'password_required', 'two_factor_disabled', 'session_not_two_factor']);
  for (const locale of locales) {
    for (const r of PLATFORM_REASONS) assert.ok(`platform.reason.${r}` in catalogs[locale], `${locale}: ${r}`);
  }
  assert.match(catalogs.en['platform.reason.password_required' as MessageKey], /password/i);
  assert.match(catalogs.en['platform.reason.password_required' as MessageKey], /Google/);
  assert.match(catalogs.tr['platform.reason.password_required' as MessageKey], /parola/i);
});

test('platform pages exist, answer 404 without access and are read-only', T, async () => {
  for (const p of ['platform', 'platform/organizations', 'platform/users', 'platform/health']) {
    const file = `app/[locale]/(app)/${p}/page.tsx`;
    await access(new URL(file, web));
    const src = await read(file);
    assert.match(src, /notFound\(\)/, `${p}: 404 without access`);
    assert.doesNotMatch(src, /method=["']post|fetch\([^)]*method|DELETE|PATCH|PUT/i, `${p}: read-only`);
  }
});

test('production: the API reads the optional platform.env; the release tag is passed for the health page', T, async () => {
  const compose = await readFile(new URL('infra/prod/compose.yaml', root), 'utf8');
  const api = compose.split(/^ {2}api:$/m)[1]?.split(/^ {2}[a-z]+:$/m)[0] ?? '';
  assert.match(api, /- \{ path: "\$\{ACCRORA_SECRETS\}\/platform\.env", required: false \}/);
  assert.match(api, /ACCRORA_RELEASE: \$\{ACCRORA_IMAGE_TAG/);
  const web = compose.split(/^ {2}web:$/m)[1]?.split(/^ {2}[a-z]+:$/m)[0] ?? '';
  assert.doesNotMatch(web, /platform\.env/, 'only the API sees the admin list');
  assert.doesNotMatch(compose, /@[a-z0-9-]+\.[a-z]{2,}/i, 'no address in the repo');
});
