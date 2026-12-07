// Google ile giriş — web tarafı (DECISIONS K86–K93): marka kurallarına uygun düğme (yerel "G" SVG, onaylı metin),
// tam sayfa yönlendirme, hata kodlarının çevirisi, yasal metinlerde Google bölümü ve durum çerezi (yalnız açıkken).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { catalogs, locales, t } from '@accrora/i18n';

const content = () => import('../lib/site/content.ts');
const providers = () => import('../lib/site/providers.ts');

test('button wording is the approved Google wording in both languages', () => {
  assert.equal(t('tr', 'auth.google.continue'), 'Google ile devam et');
  assert.equal(t('en', 'auth.google.continue'), 'Continue with Google');
  for (const key of ['auth.google.or', 'auth.google.error.cancelled', 'auth.google.error.unverified', 'auth.google.error.linkRefused',
    'auth.google.error.invalidEmail', 'auth.google.error.generic', 'auth.google.error.busy', 'auth.google.twoFactor']) {
    for (const locale of locales) assert.ok(key in catalogs[locale], `${locale}: ${key}`);
  }
});

test('the official "G" logo is a local SVG with the four brand colours and nothing active', async () => {
  const svg = await readFile(new URL('../public/google-g.svg', import.meta.url), 'utf8');
  for (const colour of ['#EA4335', '#4285F4', '#FBBC05', '#34A853']) assert.match(svg, new RegExp(colour, 'i'), colour);
  assert.doesNotMatch(svg, /<script|on\w+=|href=|<image|<foreignObject/i);
  assert.equal([...svg.matchAll(/https?:\/\/[^"']+/g)].map((m) => m[0]).filter((u) => u !== 'http://www.w3.org/2000/svg').length, 0);
});

test('the button is a plain top-level navigation: no Google script, popup or iframe', async () => {
  const src = await readFile(new URL('../components/google-button.tsx', import.meta.url), 'utf8');
  assert.match(src, /\/google-g\.svg/);
  assert.match(src, /window\.location\.assign\(/);
  assert.match(src, /disableRedirect: true/);
  assert.doesNotMatch(src, /window\.open|<iframe|<script|accounts\.google\.com|gsi\/client/);
  const files = (await readdir(new URL('../', import.meta.url), { recursive: true }))
    .filter((f) => /\.(ts|tsx)$/.test(f) && !f.startsWith('node_modules') && !f.startsWith('.next') && !f.startsWith('test'));
  for (const f of files) {
    const text = await readFile(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /accounts\.google\.com\/gsi|apis\.google\.com|gstatic\.com/, f);
  }
  const css = await readFile(new URL('../app/globals.css', import.meta.url), 'utf8');
  // Google'ın açık ve koyu düğme renkleri.
  for (const c of ['#ffffff', '#747775', '#1f1f1f', '#131314', '#8e918f', '#e3e3e3']) assert.match(css.toLowerCase(), new RegExp(c), c);
});

test('sign-in and sign-up show the button only when the API reports Google as enabled', async () => {
  for (const page of ['sign-in', 'sign-up']) {
    const src = await readFile(new URL(`../app/[locale]/(site)/${page}/page.tsx`, import.meta.url), 'utf8');
    assert.match(src, /authProviders\(\)/, page);
  }
  const lib = await readFile(new URL('../lib/auth-providers.ts', import.meta.url), 'utf8');
  assert.match(lib, /\/v1\/auth\/providers/);
  assert.match(lib, /google: false/, 'falls back to disabled when the API cannot be reached');
});

test('callback error codes map to the four error states', async () => {
  const { googleErrorKey } = await import('../lib/google-errors.ts');
  assert.equal(googleErrorKey('access_denied'), 'auth.google.error.cancelled');
  assert.equal(googleErrorKey('email_not_verified'), 'auth.google.error.unverified');
  assert.equal(googleErrorKey('account_not_linked'), 'auth.google.error.linkRefused');
  assert.equal(googleErrorKey('unable_to_link_account'), 'auth.google.error.linkRefused');
  assert.equal(googleErrorKey('invalid_email'), 'auth.google.error.invalidEmail');
  assert.equal(googleErrorKey('concurrent_change'), 'auth.google.error.busy');
  assert.equal(googleErrorKey('state_mismatch'), 'auth.google.error.generic');
  assert.equal(googleErrorKey('<script>'), 'auth.google.error.generic');
  assert.equal(googleErrorKey(null), null);
});

test('privacy policy names the Google data, Google as independent controller and its policy (both languages)', async () => {
  const { siteContent } = await content();
  for (const locale of locales) {
    const google = siteContent[locale].privacy.sections.filter((s) => s.requires === 'google');
    assert.equal(google.length, 1, locale);
    const text = JSON.stringify(google[0]);
    assert.match(text, /https:\/\/policies\.google\.com\/privacy/, locale);
    assert.match(text, locale === 'tr' ? /bağımsız veri sorumlusu/ : /independent controller/, locale);
    assert.match(text, /\bsub\b/, locale);
    for (const word of locale === 'tr' ? [/ad/, /e-posta adres/, /doğrulan/, /Google hesap kimliği/] : [/name/, /email address/, /verified/, /Google account ID/]) {
      assert.match(text, word, `${locale}: ${word}`);
    }
    assert.match(text, locale === 'tr' ? /profil fotoğrafı.*saklanmaz|saklanmaz.*profil fotoğrafı/ : /profile picture.*not stored|not stored.*profile picture/i, locale);
  }
});

test('cookie notice lists the OAuth state cookie as strictly necessary, only when Google is enabled', async () => {
  const { siteContent } = await content();
  const { cookieRows, docFor } = await providers();
  for (const locale of locales) {
    const rows = siteContent[locale].cookies.cookieTable;
    assert.deepEqual(cookieRows(rows, { google: false }).map((r) => r.name), ['session_token', 'two_factor', 'accrora_invite'], locale);
    assert.deepEqual(cookieRows(rows, { google: true }).map((r) => r.name), ['session_token', 'two_factor', 'state', 'accrora_invite'], locale);
    const state = rows.find((r) => r.name === 'state')!;
    assert.match(state.duration, /5/, locale);
    assert.match(state.purpose, /Google/, locale);
    const off = docFor(siteContent[locale].privacy, { google: false });
    assert.equal(off.sections.some((s) => s.requires === 'google'), false);
    const on = docFor(siteContent[locale].privacy, { google: true });
    assert.equal(on.sections.some((s) => s.requires === 'google'), true);
    const cookiesText = JSON.stringify(siteContent[locale].cookies);
    assert.match(cookiesText, locale === 'tr' ? /kesinlikle gerekli/ : /strictly necessary/, locale);
  }
  for (const page of ['privacy', 'cookies']) {
    const src = await readFile(new URL(`../app/[locale]/(site)/${page}/page.tsx`, import.meta.url), 'utf8');
    assert.match(src, /authProviders\(\)/, page);
  }
});
