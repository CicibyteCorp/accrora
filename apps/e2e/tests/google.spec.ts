// Google ile kayıt / giriş (masaüstü ve mobil), sahte OIDC sağlayıcısıyla (scripts/e2e/fake-oidc.mjs, 127.0.0.1:3399).
// Gerçek Google'a hiçbir istek gitmez. Denetlenenler: marka kurallarına uygun düğme (yerel "G" SVG, onaylı metin),
// tam sayfa yönlendirme (açılır pencere/dış betik yok), CSP nonce'u, hata durumları (iptal, doğrulanmamış e-posta,
// bağlama reddi), 2FA'lı kullanıcıda ikinci adım ve giriş sonrası çerezler.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const FAKE = process.env.E2E_FAKE_OIDC ?? 'http://127.0.0.1:3399';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const PASSWORD = 'google spec password 2026';
let sub = Date.now();

async function nextIdentity(request: APIRequestContext, identity: Record<string, unknown>) {
  const r = await request.post(`${FAKE}/__next`, { data: { sub: String(sub++), email_verified: true, ...identity } });
  expect(r.ok()).toBe(true);
}

function watch(page: Page) {
  const problems: string[] = [];
  const external: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to (execute|load|apply)/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('popup', () => problems.push('popup opened'));
  page.on('request', (r) => {
    const u = new URL(r.url());
    // Sağlayıcıya yalnız tam sayfa gezinme gider; sayfa hiçbir dış kaynak yüklemez.
    if (u.origin !== BASE && !(u.origin === FAKE && r.isNavigationRequest())) external.push(`${r.resourceType()} ${u.origin}${u.pathname}`);
  });
  return { problems, external };
}

async function verificationLink(email: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    for (const f of (await readdir(outbox).catch(() => [])).sort().reverse()) {
      const mail = JSON.parse(await readFile(join(outbox, f), 'utf8')) as { to: string; text: string };
      const link = mail.to === email ? mail.text.match(/https?:\/\/\S+verify-email\S+/)?.[0] : undefined;
      if (link) return link;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no verification mail for ${email}`);
}

function totp(secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
  const h = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const offset = h[h.length - 1]! & 0x0f;
  return ((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

test('Google button follows the branding rules (TR and EN), no external script, CSP intact', async ({ page }) => {
  const w = watch(page);
  for (const [locale, label] of [['tr', 'Google ile devam et'], ['en', 'Continue with Google']] as const) {
    for (const path of ['sign-in', 'sign-up']) {
      const response = await page.goto(`/${locale}/${path}`);
      expect(response!.headers()['content-security-policy']).toMatch(/script-src [^;]*'nonce-/);
      const button = page.getByRole('button', { name: label });
      await expect(button).toBeVisible();
      const logo = button.locator('img');
      await expect(logo).toHaveAttribute('src', '/google-g.svg');
      await expect(logo).toHaveAttribute('alt', '');
      const box = await logo.boundingBox();
      expect(Math.round(box!.width)).toBeGreaterThanOrEqual(18);
      expect(Math.round(box!.width)).toBeLessThanOrEqual(20);
      const style = await button.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, border: s.borderTopColor, color: s.color, height: el.getBoundingClientRect().height };
      });
      expect(['rgb(255, 255, 255)', 'rgb(19, 19, 20)']).toContain(style.bg);
      expect(['rgb(116, 119, 117)', 'rgb(142, 145, 143)']).toContain(style.border);
      expect(['rgb(31, 31, 31)', 'rgb(227, 227, 227)']).toContain(style.color);
      expect(style.height).toBeGreaterThanOrEqual(40);
    }
  }
  const unsigned = await page.evaluate(() => [...document.querySelectorAll('script')].filter((s) => !s.hasAttribute('nonce')).length);
  expect(unsigned).toBe(0);
  const svg = await page.request.get('/google-g.svg');
  expect(svg.ok()).toBe(true);
  expect(svg.headers()['content-type']).toContain('image/svg+xml');
  expect(w.problems).toEqual([]);
  expect(w.external).toEqual([]);
});

test('sign up with Google: top-level redirect, lands signed in with only the session cookie', async ({ page }, info) => {
  const w = watch(page);
  const email = `g-new-${info.project.name}-${Date.now()}@gmail.test`;
  await nextIdentity(page.request, { email, name: 'Google Person' });
  await page.goto('/tr/sign-up');
  await page.getByRole('button', { name: 'Google ile devam et' }).click();
  await expect(page).toHaveURL(/\/tr\/organizations/);
  const me = await page.request.get('/api/v1/me');
  expect(me.ok()).toBe(true);
  expect((await me.json()).user.email).toBe(email);
  const cookies = await page.context().cookies();
  expect(cookies.map((c) => c.name.replace(/^.*\./, '')).sort()).toEqual(['session_token']);
  for (const c of cookies) expect(c.httpOnly, c.name).toBe(true);
  expect(w.problems).toEqual([]);
  expect(w.external).toEqual([]);
});

/** Hazırlık istekleri ayrı bir istemci adresinden: projelerin kayıt sınırı kovasını (K71) tüketmez. */
function setupContext(browser: import('@playwright/test').Browser, info: import('@playwright/test').TestInfo, n: number) {
  return browser.newContext({ baseURL: BASE, extraHTTPHeaders: { 'x-forwarded-for': `198.51.100.${n + (info.project.name === 'mobile' ? 1 : 0)}` } });
}

test('error states: cancelled, unverified email, link refused (TR and EN)', async ({ page, browser }, info) => {
  const w = watch(page);
  await nextIdentity(page.request, { email: `cancel-${info.project.name}@gmail.test`, cancel: true });
  await page.goto('/en/sign-in');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page).toHaveURL(/\/en\/sign-in/);
  await expect(page.locator('p.error[role="alert"]')).toContainText('Google sign-in was cancelled');

  await nextIdentity(page.request, { email: `unverified-${info.project.name}@gmail.test`, email_verified: false });
  await page.goto('/tr/sign-in');
  await page.getByRole('button', { name: 'Google ile devam et' }).click();
  await expect(page).toHaveURL(/\/tr\/sign-in/);
  await expect(page.locator('p.error[role="alert"]')).toContainText('doğrulanmamış');

  // Aynı adresle doğrulanmamış parola hesabı: bağlanmaz.
  const email = `pending-${info.project.name}-${Date.now()}@example.test`;
  const setup = await setupContext(browser, info, 21);
  const r = await setup.request.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name: 'Pending' } });
  expect(r.ok()).toBe(true);
  await setup.close();
  await nextIdentity(page.request, { email });
  await page.goto('/en/sign-in');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page).toHaveURL(/\/en\/sign-in/);
  await expect(page.locator('p.error[role="alert"]')).toContainText('could not be linked');
  expect((await page.request.get('/api/v1/me')).status()).toBe(401);
  expect(w.problems).toEqual([]);
});

test('two-factor user signing in with Google must enter the code', async ({ page, browser }, info) => {
  const email = `g-2fa-${info.project.name}-${Date.now()}@example.test`;
  // Parolalı, doğrulanmış, 2FA'lı hesap (API üzerinden, aynı köken).
  const setup = await setupContext(browser, info, 31);
  const api = setup.request;
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name: 'Two Factor' } })).ok()).toBe(true);
  const link = new URL(await verificationLink(email));
  // Bağlantı tek başına doğrulamaz: belirteç + kayıtta seçilen parola (K114).
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
  const enable = await api.post('/api/auth/two-factor/enable', { headers: { origin: BASE }, data: { password: PASSWORD } });
  const secret = new URL((await enable.json()).totpURI).searchParams.get('secret')!;
  expect((await api.post('/api/auth/two-factor/verify-totp', { headers: { origin: BASE }, data: { code: totp(secret) } })).ok()).toBe(true);
  await setup.close();

  const w = watch(page);
  await nextIdentity(page.request, { email });
  await page.goto('/en/sign-in');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page).toHaveURL(/\/en\/sign-in\?/);
  await expect(page.getByRole('heading', { name: 'Two-step verification' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('two-step verification');
  expect((await page.request.get('/api/v1/me')).status()).toBe(401);
  await page.getByLabel('6-digit code from your authenticator app').fill(totp(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page).toHaveURL(/\/en\/organizations/);
  expect((await page.request.get('/api/v1/me')).ok()).toBe(true);
  expect(w.problems).toEqual([]);
});

test('legal pages describe Google sign-in and its state cookie when it is enabled', async ({ page }) => {
  await page.goto('/en/privacy');
  await expect(page.getByRole('heading', { name: /Sign-in with Google/ })).toBeVisible();
  await expect(page.locator('main')).toContainText('policies.google.com/privacy');
  await page.goto('/tr/cookies');
  await expect(page.getByRole('rowheader', { name: 'state' })).toBeVisible();
});

// Zümrüt giriş/kayıt yerleşimi (K96): Google açıkken düğme formun en üstünde (ilk denetim), masaüstünde iki sütun
// (solda tanıtım paneli, sağda form), mobilde tek sütun ve form önce.
test('Google button sits at the top of the two-column sign-in and sign-up forms', async ({ page }, info) => {
  for (const [locale, label] of [['tr', 'Google ile devam et'], ['en', 'Continue with Google']] as const) {
    for (const path of ['sign-in', 'sign-up']) {
      await page.goto(`/${locale}/${path}`);
      const form = page.locator('.zm-auth-form form').first();
      const first = form.locator('button, input, a, select, textarea').first();
      await expect(first).toHaveAccessibleName(label);
      await expect(first).toHaveClass(/google-button/);
      const pitch = await page.locator('.zm-auth-pitch').boundingBox();
      const panel = await page.locator('.zm-auth-form').boundingBox();
      expect(pitch && panel, `${locale}/${path} both columns render`).toBeTruthy();
      if (info.project.name === 'desktop') {
        expect(pitch!.x + pitch!.width, 'pitch column on the left').toBeLessThanOrEqual(panel!.x + 1);
        expect(Math.abs(pitch!.y - panel!.y), 'side by side').toBeLessThan(2);
      } else {
        expect(panel!.y, 'form first on mobile').toBeLessThan(pitch!.y);
      }
    }
  }
});
