// Türkiye ülke paketi (K187–K193): önizleme ve uyarı, açık kabul, KDV oranı ve hesap planı önerilerini benimseme (şirketin
// kendi kaydı olur), kaynak bağlantısı, "Bu kural yanlış mı?" düzeltme talebi bağlantısı (paket ve öğe kimliğiyle).
// TR ve EN; axe-core (WCAG 2.0/2.1 A ve AA) 0 ihlal; 375 px'te yatay kaydırma yok; CSP ihlali yok. Ekran görüntüleri
// (E2E_SHOTS_DIR): pack-preview-*, pack-adopted-* (TR masaüstü ve EN mobil).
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
  // Kayıt sahte Google sağlayıcısıyla (doğrulama e-postası yok: uçtan uca koşunun genel e-posta sınırını tüketmez).
  const stamp = `${project}-${locale}-${Date.now()}`;
  const api = page.request;
  const h = { headers: { origin: BASE } };
  expect((await api.post(`${FAKE}/__next`, { data: { sub: `pack-${stamp}`, email_verified: true, email: `pack-${stamp}@gmail.test`, name: 'Pack Owner' } })).ok()).toBe(true);
  await page.goto(`/${locale}/sign-up`);
  await page.getByRole('button', { name: locale === 'tr' ? 'Google ile devam et' : 'Continue with Google' }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/organizations`));
  const r = await api.post('/api/v1/organizations', { ...h, data: { displayName: `Paket ${project}`, baseCurrency: 'TRY', locale, timezone: 'Europe/Istanbul', country: 'TR' } });
  return { id: ((await r.json()) as { id: string }).id, h };
}

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.map((v) => `${label}: ${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
const noScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);
const shoot = (locale: string, project: string) => (locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile');

const TEXT = {
  tr: { title: 'Ülke paketi', notice: /mali müşavir/i, adopted: 'Benimsendi', vatAccount: '391' },
  en: { title: 'Country pack', notice: /accountant/i, adopted: 'Adopted', vatAccount: '391' },
} as const;

for (const locale of ['tr', 'en'] as const) {
  test(`country pack: preview, explicit acceptance, adopt accounts and a VAT rate, correction link (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const csp: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    const { id } = await setup(page, info.project.name, locale);
    const L = TEXT[locale];

    // Defter ayarlarından giriş kartı.
    await page.goto(`/${locale}/organizations/${id}/ledger-settings`);
    await page.getByTestId('pack-entry').getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/organizations/${id}/country-pack`));
    await expect(page.getByRole('heading', { level: 1, name: L.title })).toBeVisible();
    await expect(page.getByTestId('pack-notice')).toContainText(L.notice);
    await expect(page.getByTestId('pack-preview')).toBeVisible();
    // Her öğede kaynak ve düzeltme talebi bağlantısı.
    const wrong = page.getByTestId('pack-wrong-vat-general');
    await expect(wrong).toHaveAttribute('href', new RegExp(`^/${locale}/support/new\\?type=correction&ref=rule%3Atr\\.[0-9.]+\\.vat-general`));
    await expect(page.getByTestId('pack-source-vat-general')).toHaveAttribute('href', /^https:\/\/www\.resmigazete\.gov\.tr\//);
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'preview');
    if (shoot(locale, info.project.name)) {
      await mkdir(shots, { recursive: true });
      await page.screenshot({ path: join(shots, `pack-preview-${locale}-${info.project.name}.png`), fullPage: true });
    }

    // Açık kabul, sonra hesapları ve KDV oranını benimseme.
    await page.getByTestId('pack-accept').click();
    await expect(page.getByTestId('pack-current')).toBeVisible();
    for (const code of ['100', '102', '191', '391']) await page.getByTestId(`pack-account-${code}`).check();
    await page.getByTestId('pack-adopt-accounts').click();
    await expect(page.getByTestId('pack-status-account-391')).toHaveText(L.adopted);
    const select = page.getByTestId('pack-vat-account-vat-general');
    const option = await select.locator('option', { hasText: new RegExp(`^${L.vatAccount} `) }).getAttribute('value');
    await select.selectOption(option!);
    await page.getByTestId('pack-vat-adopt-vat-general').click();
    await expect(page.getByTestId('pack-status-vat-general')).toHaveText(L.adopted);
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'adopted');
    if (shoot(locale, info.project.name)) await page.screenshot({ path: join(shots, `pack-adopted-${locale}-${info.project.name}.png`), fullPage: true });

    // Benimsenen oran şirketin oran sayfasında, kendi kaydı olarak.
    await page.goto(`/${locale}/organizations/${id}/tax-rates`);
    await expect(page.getByTestId('tax-rates-table')).toContainText('2023-07-10');
    expect(csp, 'no CSP violations').toEqual([]);
  });
}
