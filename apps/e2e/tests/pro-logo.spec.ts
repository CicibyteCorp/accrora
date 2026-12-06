// Şirket logosu (K150), masaüstü ve mobil, TR ve EN: sahip ayarlarda PNG yükler; organizasyon kartında ve genel bakışta
// logo görünür; kaldırınca baş harfler geri gelir; SVG seçilemez; axe 0, 375 px'te yatay kaydırma yok, ekran görüntüleri.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'pro logo password 2026';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAOklEQVR42u3OMQ0AAAgDsB14xArycUE4mlRAU9OvREhISEhISEhISEhISEhISEhISEhISEhISEjozgKg52tq1F6H/gAAAABJRU5ErkJggg==', 'base64');

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.94' : '198.51.100.93' });
  },
});

async function mailLink(email: string, pattern: RegExp): Promise<string> {
  for (let i = 0; i < 50; i++) {
    for (const f of (await readdir(outbox).catch(() => [])).sort().reverse()) {
      const mail = JSON.parse(await readFile(join(outbox, f), 'utf8')) as { to: string; text: string };
      const link = mail.to === email ? mail.text.match(pattern)?.[0] : undefined;
      if (link) return link;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no mail for ${email}`);
}

async function call<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
  const r = await page.request.fetch(`/api${path}`, { method, headers: { origin: BASE }, ...(data === undefined ? {} : { data }) });
  expect(r.ok(), `${method} ${path}: ${r.status()} ${await r.text()}`).toBe(true);
  return (await r.json()) as T;
}

async function signUpVerified(page: Page, email: string) {
  const api = page.request;
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name: 'Logo Owner' } })).ok()).toBe(true);
  const link = new URL(await mailLink(email, /https?:\/\/\S+verify-email\S+/));
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.map((v) => `${label}: ${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

const noHScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);

const T = {
  tr: { upload: 'Logoyu yükle', remove: 'Logoyu kaldır' },
  en: { upload: 'Upload logo', remove: 'Remove logo' },
} as const;

for (const locale of ['tr', 'en'] as const) {
  test(`company logo: upload in settings, shown on the card and the overview, removal brings initials back (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    await signUpVerified(page, `logo-${info.project.name}-${locale}-${Date.now()}@example.test`);
    const org = (await call<{ id: string }>(page, 'POST', '/v1/organizations', { displayName: 'Logo Works', baseCurrency: 'USD', locale, timezone: 'UTC' })).id;

    await open(page, `/${locale}/organizations/${org}/ledger-settings`);
    const panel = page.locator('[data-testid="org-logo"]');
    await expect(panel.locator('input[type="file"]')).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp');
    await expect(panel.locator('.za-avatar')).toHaveText('LW');
    await panel.locator('input[type="file"]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
    await panel.getByRole('button', { name: T[locale].upload }).click();
    await expect(panel.locator('.za-avatar img')).toBeVisible();
    expect(await panel.locator('.za-avatar img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await noHScroll(page);
    await axe(page, `${locale} logo settings`);
    if ((locale === 'tr' && info.project.name === 'desktop') || (locale === 'en' && info.project.name === 'mobile')) {
      await mkdir(shots, { recursive: true });
      await panel.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, `pro-logo-settings-${locale}-${info.project.name}.png`), fullPage: true });
    }

    await open(page, `/${locale}/organizations`);
    await expect(page.locator(`[data-org="${org}"] .za-avatar img`)).toBeVisible();
    await open(page, `/${locale}/organizations/${org}`);
    await expect(page.locator('.za-head-icon .za-avatar img')).toBeVisible();
    if ((locale === 'tr' && info.project.name === 'desktop') || (locale === 'en' && info.project.name === 'mobile')) {
      await page.screenshot({ path: join(shots, `pro-logo-overview-${locale}-${info.project.name}.png`), fullPage: true });
    }

    await open(page, `/${locale}/organizations/${org}/ledger-settings`);
    await panel.getByRole('button', { name: T[locale].remove }).click();
    await expect(panel.locator('.za-avatar img')).toHaveCount(0);
    await expect(panel.locator('.za-avatar')).toHaveText('LW');
    await open(page, `/${locale}/organizations`);
    await expect(page.locator(`[data-org="${org}"] .za-avatar img`)).toHaveCount(0);
    await expect(page.locator(`[data-org="${org}"] .za-avatar`)).toHaveText('LW');
  });
}
