// M6 planlar ve haklar (K209–K214): defter ayarlarındaki "Plan ve kullanım" kartı. Yeni organizasyon Pro denemesiyle
// başlar (14 gün); kart planı, deneme süresini, hakları ve kullanımı gösterir ve zorlamanın kapalı olduğunu söyler (uçtan
// uca API varsayılanla, zorlama kapalı çalışır). Fiyat gösterilmez. TR ve EN; axe-core (WCAG 2.0/2.1 A ve AA) 0 ihlal;
// 375 px'te yatay kaydırma yok; CSP ihlali yok. Ekran görüntüleri (E2E_SHOTS_DIR): plans-card-* (TR masaüstü, EN mobil).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const FAKE = process.env.E2E_FAKE_OIDC ?? 'http://127.0.0.1:3399';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.102' : '198.51.100.101' });
  },
});

async function setup(page: Page, project: string, locale: string) {
  // Kayıt sahte Google sağlayıcısıyla (doğrulama e-postası yok: genel e-posta sınırını tüketmez).
  const stamp = `${project}-${locale}-${Date.now()}`;
  expect((await page.request.post(`${FAKE}/__next`, { data: { sub: `plans-${stamp}`, email_verified: true, email: `plans-${stamp}@gmail.test`, name: 'Plan Owner' } })).ok()).toBe(true);
  await page.goto(`/${locale}/sign-up`);
  await page.getByRole('button', { name: locale === 'tr' ? 'Google ile devam et' : 'Continue with Google' }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/organizations`));
  const r = await page.request.post('/api/v1/organizations', { headers: { origin: BASE }, data: { displayName: `Plan ${project}`, baseCurrency: 'USD', locale, timezone: 'UTC' } });
  expect(r.ok()).toBe(true);
  return ((await r.json()) as { id: string }).id;
}

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.map((v) => `${label}: ${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
const noScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);
const shoot = (locale: string, project: string) => (locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile');

const TEXT = {
  tr: { title: 'Plan ve kullanım', status: 'Deneme', days: '14 gün kaldı', off: 'Sınırlar henüz uygulanmıyor', members: 'Kullanıcılar', invoices: 'Bu ay satış faturası', unlimited: 'Sınırsız', bank: 'Banka mutabakatı' },
  en: { title: 'Plan and usage', status: 'Trial', days: '14 days left', off: 'Limits are not enforced yet', members: 'Users', invoices: 'Sales invoices this month', unlimited: 'Unlimited', bank: 'Bank reconciliation' },
} as const;

for (const locale of ['tr', 'en'] as const) {
  test(`plan and usage card on the settings page (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const csp: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    const id = await setup(page, info.project.name, locale);
    const L = TEXT[locale];

    await page.goto(`/${locale}/organizations/${id}/ledger-settings`);
    const card = page.getByTestId('plan-card');
    await expect(card.getByRole('heading', { name: L.title })).toBeVisible();
    await expect(card.getByTestId('plan-name')).toHaveText('Pro');
    await expect(card.getByTestId('plan-status')).toContainText(L.status);
    await expect(card.getByTestId('plan-trial')).toContainText(L.days);
    await expect(card.getByTestId('plan-enforcement')).toContainText(L.off);
    await expect(card.getByTestId('plan-usage-members')).toContainText(L.members);
    await expect(card.getByTestId('plan-usage-members')).toContainText('1 / 5');
    await expect(card.getByTestId('plan-usage-salesInvoicesPerMonth')).toContainText(L.invoices);
    await expect(card.getByTestId('plan-usage-salesInvoicesPerMonth')).toContainText(L.unlimited);
    await expect(card.getByTestId('plan-feature-bankReconciliation')).toContainText(L.bank);
    // Fiyat uygulamada gösterilmez.
    await expect(card).not.toContainText('$');
    await expect(card).not.toContainText('USD');
    await noScroll(page);
    await axe(page, `plans ${locale}`);
    if (shoot(locale, info.project.name)) {
      await mkdir(shots, { recursive: true });
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, `plans-card-${locale}-${info.project.name}.png`), fullPage: false });
    }
    expect(csp).toEqual([]);
  });
}
