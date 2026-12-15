// Delaware C Corp (K211, K212): Şirket ve uyum sayfasında franchise vergisi hesaplayıcısı iki yöntemi yan yana gösterir
// (CiciByte örneği: 85.165 USD'ye karşı 400 USD, düşük olan seçilir); ülke paketi ekranında şirket türüne uyan form grubu
// (Form 1120, Schedule L) önce gelir, diğer formlar katlanır ve "tümünü seç" yalnız uygun formları seçer.
// TR ve EN; axe 0; 375 px'te yatay kaydırma yok. Ekran görüntüleri: company-us-*, us-pack-groups-*.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const FAKE = process.env.E2E_FAKE_OIDC ?? 'http://127.0.0.1:3399';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.98' : '198.51.100.97' });
  },
});

async function setup(page: Page, project: string, locale: string) {
  const stamp = `${project}-${locale}-${Date.now()}`;
  const api = page.request;
  const h = { headers: { origin: BASE } };
  expect((await api.post(`${FAKE}/__next`, { data: { sub: `corp-${stamp}`, email_verified: true, email: `corp-${stamp}@gmail.test`, name: 'Corp Owner' } })).ok()).toBe(true);
  await page.goto(`/${locale}/sign-up`);
  await page.getByRole('button', { name: locale === 'tr' ? 'Google ile devam et' : 'Continue with Google' }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/organizations`));
  const r = await api.post('/api/v1/organizations', { ...h, data: { displayName: `Corp ${project}`, baseCurrency: 'USD', locale, timezone: 'America/New_York', country: 'US' } });
  const id = ((await r.json()) as { id: string }).id;
  const p = await api.put(`/api/v1/organizations/${id}/company-profile`, {
    ...h, data: { entityType: 'c_corp', formationJurisdiction: 'US-DE', formationDate: '2026-10-12', foreignOwned: true },
  });
  expect(p.ok(), await p.text()).toBe(true);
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
  tr: { par: '0,00001', authorized: '85.165,00 USD', lesser: '400,00 USD', title: 'Delaware franchise vergisi hesaplayıcısı', yours: 'Şirket türünüze göre' },
  en: { par: '0.00001', authorized: '85,165.00 USD', lesser: '400.00 USD', title: 'Delaware franchise tax calculator', yours: 'For your entity type' },
} as const;

for (const locale of ['tr', 'en'] as const) {
  test(`Delaware C corp: franchise tax calculator and Form 1120 suggestions first (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const csp: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    const id = await setup(page, info.project.name, locale);
    const L = TEXT[locale];

    await page.goto(`/${locale}/organizations/${id}/company`);
    await expect(page.getByRole('heading', { level: 2, name: L.title })).toBeVisible();
    await page.getByTestId('franchise-shares-0').fill('10000000');
    await page.getByTestId('franchise-par-0').fill(L.par);
    await page.getByTestId('franchise-issued').fill('9000000');
    await page.getByTestId('franchise-assets').fill('90');
    await page.getByTestId('franchise-compute').click();
    await expect(page.getByTestId('franchise-authorized')).toContainText(L.authorized);
    await expect(page.getByTestId('franchise-apvc')).toContainText(L.lesser);
    await expect(page.getByTestId('franchise-result')).toContainText(L.lesser);
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'company');
    if (shoot(locale, info.project.name)) {
      await mkdir(shots, { recursive: true });
      await page.screenshot({ path: join(shots, `company-us-${locale}-${info.project.name}.png`), fullPage: true });
    }

    await page.goto(`/${locale}/organizations/${id}/country-pack`);
    await expect(page.getByTestId('pack-group-f1120')).toContainText(L.yours);
    await expect(page.getByTestId('pack-group-f1120-sch-l')).toContainText(L.yours);
    await expect(page.getByTestId('pack-group-others')).toBeVisible();
    await expect(page.getByTestId('pack-info-us-corporate-income-tax-rate')).toContainText('21');
    await page.getByTestId('pack-accept').click();
    await expect(page.getByTestId('pack-current')).toBeVisible();
    await page.getByRole('button', { name: locale === 'tr' ? 'Uygun olanların hepsini seç' : 'Select all available' }).click();
    await expect(page.getByTestId('pack-account-L-19')).toBeChecked();
    await expect(page.getByTestId('pack-account-1120-13')).toBeChecked();
    // Diğer formlar (Schedule C) seçilmez.
    await page.getByTestId('pack-group-others').locator('summary').click();
    await expect(page.getByTestId('pack-account-C-08')).not.toBeChecked();
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'pack groups');
    if (shoot(locale, info.project.name)) await page.screenshot({ path: join(shots, `us-pack-groups-${locale}-${info.project.name}.png`), fullPage: true });
    expect(csp, 'no CSP violations').toEqual([]);
  });
}
