// G4 çoklu para birimi (K179–K186): defter ayarlarında kur farkı hesabı, USD satış faturası (elle kur, TRY karşılığı görünür),
// farklı kurla tahsilat (gerçekleşen kur farkı görünür), raporlarda gerçekleşmemiş kur farkı (girilen kurla, kayda alınmaz).
// TR ve EN; axe-core (WCAG 2.0/2.1 A ve AA) 0 ihlal; 375 px'te yatay kaydırma yok; CSP ihlali yok. Ekran görüntüleri
// (E2E_SHOTS_DIR): fx-settings-*, fx-invoice-*, fx-unrealized-* (TR masaüstü ve EN mobil).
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
  // Kayıt sahte Google sağlayıcısıyla (doğrulama e-postası yok: uçtan uca koşunun genel e-posta sınırını tüketmez).
  const email = `fx-${project}-${locale}-${Date.now()}@gmail.test`;
  const api = page.request;
  const h = { headers: { origin: BASE } };
  expect((await api.post(`${FAKE}/__next`, { data: { sub: `fx-${project}-${locale}-${Date.now()}`, email_verified: true, email, name: 'Fx Owner' } })).ok()).toBe(true);
  await page.goto(`/${locale}/sign-up`);
  await page.getByRole('button', { name: locale === 'tr' ? 'Google ile devam et' : 'Continue with Google' }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/organizations`));
  const r = await api.post('/api/v1/organizations', { ...h, data: { displayName: `Fx ${project}`, baseCurrency: 'TRY', locale, timezone: 'Europe/Istanbul', country: 'TR' } });
  const id = ((await r.json()) as { id: string }).id;
  const accounts = (await (await api.post(`/api/v1/organizations/${id}/accounts/apply-template`, { ...h, data: { templateKey: 'service', confirm: true } })).json()) as { id: string; code: string }[];
  const acc = Object.fromEntries(accounts.map((a) => [a.code, a.id]));
  const contact = ((await (await api.post(`/api/v1/organizations/${id}/contacts`, { ...h, data: { kind: 'customer', name: 'Acme Inc' } })).json()) as { id: string }).id;
  return { id, acc, contact, h };
}

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.map((v) => `${label}: ${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
const noScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);

const TEXT = {
  tr: {
    fxAccount: '4800 Diğer gelirler', saved: 'Kaydedildi.', base: '3.450,00', rate: '34,5', gain: '50,00',
    unrealized: 'Gerçekleşmemiş kur farkı', booked: 'kayda alınmaz',
  },
  en: {
    fxAccount: '4800 Other income', saved: 'Saved.', base: '3,450.00', rate: '34.5', gain: '50.00',
    unrealized: 'Unrealised exchange differences', booked: 'not booked',
  },
} as const;

const shoot = (locale: string, project: string) => (locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile');

for (const locale of ['tr', 'en'] as const) {
  test(`multi-currency: USD invoice at an entered rate, receipt with a realised difference, unrealised report (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const csp: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    const { id, acc, contact, h } = await setup(page, info.project.name, locale);
    const L = TEXT[locale];

    // Defter ayarları: kur farkı hesabı.
    await page.goto(`/${locale}/organizations/${id}/ledger-settings`);
    await page.getByTestId('fx-account').selectOption({ label: L.fxAccount });
    await page.getByTestId('fx-account-save').click();
    await expect(page.getByTestId('fx-account-status')).toHaveText(L.saved);
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'settings');
    if (shoot(locale, info.project.name)) {
      await mkdir(shots, { recursive: true });
      await page.screenshot({ path: join(shots, `fx-settings-${locale}-${info.project.name}.png`), fullPage: true });
    }

    // USD satış faturası: para birimi ve kur; TRY karşılığı formda ve faturada görünür.
    await page.goto(`/${locale}/organizations/${id}/invoices/new?kind=sales`);
    await page.getByTestId('inv-contact').selectOption(contact);
    await page.getByTestId('inv-issue-date').fill('2026-11-01');
    await page.getByTestId('inv-due-date').fill('2026-11-30');
    await page.getByTestId('inv-currency').selectOption('USD');
    await page.getByTestId('inv-rate').fill('34.5');
    await page.getByTestId('line-desc-0').fill(locale === 'tr' ? 'Danışmanlık' : 'Consulting');
    await page.getByTestId('line-account-0').selectOption(acc['4000']!);
    await page.getByTestId('line-price-0').fill('100');
    await expect(page.getByTestId('inv-form-base-total')).toContainText(L.base);
    await page.getByTestId('inv-save').click();
    await expect(page.getByTestId('inv-base-total')).toContainText(L.base);
    await expect(page.getByTestId('inv-rate-view')).toContainText(L.rate);
    await page.getByTestId('inv-issue').click();
    await expect(page.getByTestId('inv-number')).toHaveText('INV-000001');

    // Tahsilat 35'ten: gerçekleşen kur farkı +50.
    await page.getByTestId('pay-date').fill('2026-11-20');
    await page.getByTestId('pay-amount').fill('100');
    await page.getByTestId('pay-rate').fill('35');
    await page.getByTestId('pay-account').selectOption(acc['1010']!);
    await page.getByTestId('pay-save').click();
    await expect(page.getByTestId('inv-payments')).toContainText(L.gain);
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'invoice');
    if (shoot(locale, info.project.name)) await page.screenshot({ path: join(shots, `fx-invoice-${locale}-${info.project.name}.png`), fullPage: true });

    // Gerçekleşmemiş kur farkı: açık ikinci fatura, girilen kurla değerlenir, kayda alınmaz.
    const second = (await (await page.request.post(`/api/v1/organizations/${id}/invoices`, { ...h, data: {
      kind: 'sales', contactId: contact, issueDate: '2026-11-02', dueDate: '2026-12-02', currency: 'USD', exchangeRate: '34.5',
      lines: [{ accountId: acc['4000'], quantity: 1, unitPrice: '100.00' }] } })).json()) as { id: string };
    expect((await page.request.post(`/api/v1/organizations/${id}/invoices/${second.id}/post`, h)).ok()).toBe(true);
    await page.goto(`/${locale}/organizations/${id}/reports?tab=fx&asOf=2026-11-30`);
    await expect(page.getByRole('heading', { name: L.unrealized })).toBeVisible();
    await expect(page.getByTestId('fx-note')).toContainText(L.booked);
    await page.getByTestId('fx-rate-USD').fill('35');
    await page.getByTestId('fx-apply').click();
    await expect(page.getByTestId('fx-total-difference')).toContainText(L.gain);
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'unrealized');
    if (shoot(locale, info.project.name)) await page.screenshot({ path: join(shots, `fx-unrealized-${locale}-${info.project.name}.png`), fullPage: true });
    expect(csp, 'no CSP violations').toEqual([]);
  });
}
