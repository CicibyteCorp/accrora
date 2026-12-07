// G3 vergi oranları (K172–K178): defter ayarlarından "Vergi oranları" sayfası (not metni, oran ekleme), faturada oran seçimi
// (hesaplanan vergi görünür, değiştirilebilir), raporlarda vergi özeti. TR ve EN; axe-core (WCAG 2.0/2.1 A ve AA) 0 ihlal;
// 375 px'te yatay kaydırma yok; CSP ihlali yok. Ekran görüntüleri (E2E_SHOTS_DIR): tax-rates-*, tax-invoice-*, tax-summary-*
// (TR masaüstü ve EN mobil).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'tax rates password 2026';

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.94' : '198.51.100.93' });
  },
});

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

async function setup(page: Page, project: string, locale: string) {
  const email = `tax-${project}-${locale}-${Date.now()}@example.test`;
  const api = page.request;
  const h = { headers: { origin: BASE } };
  expect((await api.post('/api/auth/sign-up/email', { ...h, data: { email, password: PASSWORD, name: 'Tax Owner' } })).ok()).toBe(true);
  const link = new URL(await verificationLink(email));
  expect((await api.post('/api/auth/verify-email', { ...h, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { ...h, data: { email, password: PASSWORD } })).ok()).toBe(true);
  const r = await api.post('/api/v1/organizations', { ...h, data: { displayName: `Tax ${project}`, baseCurrency: 'TRY', locale, timezone: 'Europe/Istanbul', country: 'TR' } });
  const id = ((await r.json()) as { id: string }).id;
  const accounts = (await (await api.post(`/api/v1/organizations/${id}/accounts/apply-template`, { ...h, data: { templateKey: 'service', confirm: true } })).json()) as { id: string; code: string }[];
  const acc = Object.fromEntries(accounts.map((a) => [a.code, a.id]));
  const contact = ((await (await api.post(`/api/v1/organizations/${id}/contacts`, { ...h, data: { kind: 'customer', name: 'Müşteri A' } })).json()) as { id: string }).id;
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
    entry: 'Vergi oranları', title: 'Vergi oranları', note: 'Oranları siz tanımlarsınız; doğruluğunu mali müşavirinizle denetleyin.',
    add: 'Oran ekle', saved: 'Kaydedildi.', tax: '200,00', total: '1.200,00', summary: 'Vergi özeti', account: '2300 Ödenecek vergiler',
  },
  en: {
    entry: 'Tax rates', title: 'Tax rates', note: 'You define the rates; check them with your accountant.',
    add: 'Add rate', saved: 'Saved.', tax: '200.00', total: '1,200.00', summary: 'Tax summary', account: '2300 Taxes payable',
  },
} as const;

const shoot = (locale: string, project: string) => (locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile');

for (const locale of ['tr', 'en'] as const) {
  test(`tax rates: define, use on an invoice, see the summary (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const csp: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    const { id, acc, contact, h } = await setup(page, info.project.name, locale);
    const L = TEXT[locale];

    // Oranlar sayfası: defter ayarlarından giriş, not metni, oran ekleme.
    await page.goto(`/${locale}/organizations/${id}/ledger-settings`);
    await page.getByRole('link', { name: L.entry }).click();
    await page.waitForURL(/\/tax-rates$/);
    await expect(page.getByRole('heading', { name: L.title, level: 1 })).toBeVisible();
    await expect(page.getByTestId('tax-note')).toHaveText(L.note);
    await page.getByTestId('tax-rate-name').fill(locale === 'tr' ? 'KDV %20' : 'VAT 20%');
    await page.getByTestId('tax-rate-rate').fill('20');
    await page.getByTestId('tax-rate-account').selectOption({ label: L.account });
    await page.getByTestId('tax-rate-from').fill('2026-01-01');
    await page.getByRole('button', { name: L.add }).click();
    await expect(page.getByTestId('tax-rates-table').locator('tbody tr')).toHaveCount(1);
    await expect(page.getByTestId('tax-rates-table')).toContainText('20');
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'tax-rates');
    if (shoot(locale, info.project.name)) {
      await mkdir(shots, { recursive: true });
      await page.screenshot({ path: join(shots, `tax-rates-${locale}-${info.project.name}.png`), fullPage: true });
    }

    // Fatura: oran seçilince vergi hesaplanır ve görünür; tutar değiştirilebilir alandır.
    await page.goto(`/${locale}/organizations/${id}/invoices/new?kind=sales`);
    await page.getByTestId('inv-contact').selectOption(contact);
    await page.getByTestId('inv-issue-date').fill('2026-11-01');
    await page.getByTestId('inv-due-date').fill('2026-11-30');
    await page.getByTestId('line-desc-0').fill(locale === 'tr' ? 'Danışmanlık' : 'Consulting');
    await page.getByTestId('line-account-0').selectOption(acc['4000']!);
    await page.getByTestId('line-price-0').fill('1000');
    await page.getByTestId('line-tax-rate-0').selectOption({ index: 1 });
    await expect(page.getByTestId('line-tax-amount-0')).toHaveValue(L.tax);
    await expect(page.getByTestId('inv-form-total')).toContainText(L.total);
    await page.getByTestId('inv-save').click();
    await expect(page.getByTestId('inv-total')).toContainText(L.total);
    await expect(page.getByTestId('inv-lines')).toContainText(L.tax);
    await page.getByTestId('inv-issue').click();
    await expect(page.getByTestId('inv-number')).toHaveText('INV-000001');
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'invoice');
    if (shoot(locale, info.project.name)) await page.screenshot({ path: join(shots, `tax-invoice-${locale}-${info.project.name}.png`), fullPage: true });

    // Vergi özeti: defterden; tahsil edilen 200.
    await page.goto(`/${locale}/organizations/${id}/reports?tab=tax&from=2026-11-01&to=2026-11-30`);
    await expect(page.getByRole('heading', { name: L.summary })).toBeVisible();
    await expect(page.getByTestId('tax-summary-collected')).toContainText(L.tax);
    await expect(page.getByTestId('tax-summary-difference')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'summary');
    if (shoot(locale, info.project.name)) await page.screenshot({ path: join(shots, `tax-summary-${locale}-${info.project.name}.png`), fullPage: true });
    expect((await page.request.get(`/api/v1/organizations/${id}/tax-rates`, h)).ok()).toBe(true);
    expect(csp, 'no CSP violations').toEqual([]);
  });
}
