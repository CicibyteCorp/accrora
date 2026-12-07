// M5 banka ekstresi ve mutabakat (K201–K208): defter ayarlarından giriş, hesap seçimi, CSV yükleme (sentetik TR biçimli
// ekstre), sütun eşleme ve algılanan biçim, önizleme, uygulama, öneriyi onaylayarak eşleştirme, eşleşmeyen satırdan kayıt,
// mutabakat farkı ve kilit. TR ve EN; axe-core (WCAG 2.0/2.1 A ve AA) 0 ihlal; 375 px'te yatay kaydırma yok; CSP ihlali yok.
// Ekran görüntüleri (E2E_SHOTS_DIR): bank-preview-*, bank-reconcile-* (TR masaüstü ve EN mobil).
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
  // Kayıt sahte Google sağlayıcısıyla (doğrulama e-postası yok: genel e-posta sınırını tüketmez).
  const stamp = `${project}-${locale}-${Date.now()}`;
  const api = page.request;
  const h = { headers: { origin: BASE } };
  expect((await api.post(`${FAKE}/__next`, { data: { sub: `bank-${stamp}`, email_verified: true, email: `bank-${stamp}@gmail.test`, name: 'Bank Owner' } })).ok()).toBe(true);
  await page.goto(`/${locale}/sign-up`);
  await page.getByRole('button', { name: locale === 'tr' ? 'Google ile devam et' : 'Continue with Google' }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/organizations`));
  const r = await api.post('/api/v1/organizations', { ...h, data: { displayName: `Bank ${project}`, baseCurrency: 'TRY', locale, timezone: 'Europe/Istanbul', country: 'TR' } });
  const id = ((await r.json()) as { id: string }).id;
  const acc = async (code: string, name: string, type: string, subtype: string) => {
    const a = await api.post(`/api/v1/organizations/${id}/accounts`, { ...h, data: { code, name, type, subtype } });
    expect(a.ok()).toBe(true);
    return ((await a.json()) as { id: string }).id;
  };
  const bank = await acc('1010', locale === 'tr' ? 'Vadesiz hesap' : 'Current account', 'asset', 'cash_bank');
  await acc('6800', locale === 'tr' ? 'Banka masrafları' : 'Bank fees', 'expense', 'bank_fees');
  const sales = await acc('6000', locale === 'tr' ? 'Satışlar' : 'Sales', 'income', 'sales');
  const equity = await acc('5000', locale === 'tr' ? 'Açılış' : 'Opening', 'equity', 'opening_balance');
  const entry = async (date: string, amount: string, other: string, description: string) => {
    const e = await api.post(`/api/v1/organizations/${id}/journal-entries`, { ...h, data: { date, description, post: true,
      lines: [{ accountId: bank, amount }, { accountId: other, amount: `-${amount}` }] } });
    expect(e.ok()).toBe(true);
  };
  await entry('2026-10-31', '1000.00', equity, locale === 'tr' ? 'Açılış bakiyesi' : 'Opening balance');
  await entry('2026-11-03', '500.00', sales, locale === 'tr' ? 'Tahsilat Ahmet' : 'Receipt Ahmet');
  return id;
}

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.map((v) => `${label}: ${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
const noScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);
const shoot = (locale: string, project: string) => (locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile');

// Sentetik ekstre (gerçek banka verisi değil): TR sayı ve tarih biçimi, bakiye sütunu.
const STATEMENT = ['İşlem Tarihi;Açıklama;Tutar;Bakiye', '04.11.2026;EFT AHMET;500,00;1.500,00', '30.11.2026;Hesap işletim ücreti;-15,00;1.485,00'].join('\r\n');

const TEXT = {
  tr: { entry: 'Banka mutabakatını aç', title: 'Banka mutabakatı', format: '1.234,56', applied: 'Tamamlandı: 2 kayıt aktarıldı, 0 atlandı.', locked: 'Kilitli' },
  en: { entry: 'Open bank reconciliation', title: 'Bank reconciliation', format: '1.234,56', applied: 'Done: 2 records imported, 0 skipped.', locked: 'Locked' },
} as const;

for (const locale of ['tr', 'en'] as const) {
  test(`bank statement import, matching and reconciliation lock (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const csp: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    const id = await setup(page, info.project.name, locale);
    const L = TEXT[locale];

    await page.goto(`/${locale}/organizations/${id}/ledger-settings`);
    await page.getByRole('link', { name: L.entry }).click();
    await page.waitForURL(/\/bank$/);
    await expect(page.getByRole('heading', { level: 1, name: L.title })).toBeVisible();
    await page.getByTestId('bank-account-1010').click();
    await page.waitForURL(/\/bank\/[0-9a-f-]{36}$/);
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'account');

    await page.getByTestId('bank-file').setInputFiles({ name: 'ekstre.csv', mimeType: 'text/csv', buffer: Buffer.from(STATEMENT, 'utf8') });
    await page.getByTestId('bank-upload').click();
    await expect(page.getByTestId('bank-mapping')).toBeVisible();
    await expect(page.getByTestId('bank-map-date')).toHaveValue('0');
    await expect(page.getByTestId('bank-map-amount')).toHaveValue('2');
    await page.getByTestId('bank-preview').click();
    await expect(page.getByTestId('bank-preview-result')).toBeVisible();
    await expect(page.getByTestId('bank-number-format-detected')).toContainText(L.format);
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'preview');
    if (shoot(locale, info.project.name)) {
      await mkdir(shots, { recursive: true });
      await page.screenshot({ path: join(shots, `bank-preview-${locale}-${info.project.name}.png`), fullPage: true });
    }
    await page.getByTestId('bank-apply').click();
    await expect(page.getByTestId('bank-notice')).toHaveText(L.applied);

    // Öneri: aynı hesap, aynı tutar, ±7 gün; kullanıcı onaylar.
    await page.getByTestId('bank-suggestion-confirm').first().click();
    await expect(page.getByTestId('bank-suggestions')).not.toContainText('EFT AHMET');
    // Eşleşmeyen masraf satırından kayıt (belge yolu).
    const fee = page.getByTestId('bank-line').filter({ hasText: locale === 'tr' ? 'Hesap işletim ücreti' : 'Hesap işletim ücreti' });
    await fee.getByTestId('bank-line-create').click();
    const category = page.getByTestId('bank-doc-category');
    await category.selectOption({ label: locale === 'tr' ? '6800 Banka masrafları' : '6800 Bank fees' });
    await page.getByTestId('bank-doc-submit').click();
    await expect(page.getByTestId('bank-notice')).toBeVisible();

    // Mutabakat: 30.11.2026, kapanış 1.485,00, ekstre açılışı 1.000,00 → fark 0.
    await page.getByTestId('bank-rec-date').fill('2026-11-30');
    await page.getByTestId('bank-rec-balance').fill('1485.00');
    await page.getByTestId('bank-rec-opening').fill('1000.00');
    await page.getByTestId('bank-rec-compute').click();
    await expect(page.getByTestId('bank-rec-result')).toBeVisible();
    await expect(page.getByTestId('bank-rec-unexplained')).toContainText('0');
    await page.getByTestId('bank-rec-lock').click();
    await expect(page.getByTestId('bank-rec-history')).toContainText(L.locked);
    await page.waitForLoadState('networkidle');
    await noScroll(page);
    await axe(page, 'reconciled');
    if (shoot(locale, info.project.name)) {
      await page.screenshot({ path: join(shots, `bank-reconcile-${locale}-${info.project.name}.png`), fullPage: true });
    }
    expect(csp).toEqual([]);
  });
}
