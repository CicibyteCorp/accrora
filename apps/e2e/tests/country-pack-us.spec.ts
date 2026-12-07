// ABD ülke paketi (K195–K200): önizlemede yerel oranların kapsam dışı olduğu açıkça yazılır, satış vergisi olmayan
// eyaletler yalnız bilgidir, eyalet oranının kaynağı resmî .gov sayfasıdır; açık kabul, eyalet satış vergisi oranını
// benimseme (şirketin kendi oranı olur), "Bu kural yanlış mı?" bağlantısı. TR ve EN; axe 0; 375 px'te yatay kaydırma yok.
// Ekran görüntüleri (E2E_SHOTS_DIR): us-pack-preview-*, us-pack-adopted-* (TR masaüstü ve EN mobil).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const FAKE = process.env.E2E_FAKE_OIDC ?? 'http://127.0.0.1:3399';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.96' : '198.51.100.95' });
  },
});

async function setup(page: Page, project: string, locale: string) {
  // Kayıt sahte Google sağlayıcısıyla (doğrulama e-postası yok: genel e-posta sınırını tüketmez).
  const stamp = `${project}-${locale}-${Date.now()}`;
  const api = page.request;
  const h = { headers: { origin: BASE } };
  expect((await api.post(`${FAKE}/__next`, { data: { sub: `uspack-${stamp}`, email_verified: true, email: `uspack-${stamp}@gmail.test`, name: 'US Pack Owner' } })).ok()).toBe(true);
  await page.goto(`/${locale}/sign-up`);
  await page.getByRole('button', { name: locale === 'tr' ? 'Google ile devam et' : 'Continue with Google' }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/organizations`));
  const r = await api.post('/api/v1/organizations', { ...h, data: { displayName: `US Pack ${project}`, baseCurrency: 'USD', locale, timezone: 'America/Chicago', country: 'US' } });
  const id = ((await r.json()) as { id: string }).id;
  // Satış vergisi borç hesabı şirketin kendi hesabıdır (paket önermez: resmî kaynağı yok).
  expect((await api.post(`/api/v1/organizations/${id}/accounts`, { ...h, data: { code: '2200', name: 'Sales tax payable', type: 'liability', subtype: 'tax_payable' } })).ok()).toBe(true);
  return id;
}

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.map((v) => `${label}: ${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
const noScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);
const shoot = (locale: string, project: string) => (locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile');

const TEXT = {
  tr: { title: 'Ülke paketi', local: /yerel/i, adopted: 'Benimsendi', rates: /satış vergisi/i },
  en: { title: 'Country pack', local: /local/i, adopted: 'Adopted', rates: /sales tax/i },
} as const;

for (const locale of ['tr', 'en'] as const) {
  test(`US country pack: local rates out of scope, explicit acceptance, adopt a state sales tax rate (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const csp: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    const id = await setup(page, info.project.name, locale);
    const L = TEXT[locale];

    await page.goto(`/${locale}/organizations/${id}/country-pack`);
    await expect(page.getByRole('heading', { level: 1, name: L.title })).toBeVisible();
    await expect(page.getByTestId('pack-preview')).toBeVisible();
    await expect(page.getByTestId('pack-scope-notes')).toContainText(L.local);
    await expect(page.getByRole('heading', { level: 2, name: L.rates }).first()).toBeVisible();
    await expect(page.getByTestId('pack-info')).toBeVisible();
    await expect(page.getByTestId('pack-source-sales-tax-tx')).toHaveAttribute('href', /^https:\/\/[a-z0-9.-]+\.gov\//);
    await expect(page.getByTestId('pack-wrong-sales-tax-tx'))
      .toHaveAttribute('href', new RegExp(`^/${locale}/support/new\\?type=correction&ref=rule%3Aus\\.[0-9.]+\\.sales-tax-tx`));
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'preview');
    if (shoot(locale, info.project.name)) {
      await mkdir(shots, { recursive: true });
      await page.screenshot({ path: join(shots, `us-pack-preview-${locale}-${info.project.name}.png`), fullPage: true });
    }

    await page.getByTestId('pack-accept').click();
    await expect(page.getByTestId('pack-current')).toBeVisible();
    const select = page.getByTestId('pack-vat-account-sales-tax-tx');
    const option = await select.locator('option', { hasText: /^2200 / }).getAttribute('value');
    await select.selectOption(option!);
    await page.getByTestId('pack-vat-adopt-sales-tax-tx').click();
    await expect(page.getByTestId('pack-status-sales-tax-tx')).toHaveText(L.adopted);
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'adopted');
    if (shoot(locale, info.project.name)) await page.screenshot({ path: join(shots, `us-pack-adopted-${locale}-${info.project.name}.png`), fullPage: true });

    await page.goto(`/${locale}/organizations/${id}/tax-rates`);
    await expect(page.getByTestId('tax-rates-table')).toContainText(/6[.,]25/);
    expect(csp, 'no CSP violations').toEqual([]);
  });
}
