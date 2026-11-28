// M4 kabulü (masaüstü ve mobil genişlik): satış faturası kes → PDF → kısmi tahsilat → yaşlandırma;
// tedarikçi faturası (İngilizce arayüz) → ek → ödeme → borç yaşlandırma.
import { expect, test, type Page } from '@playwright/test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const PASSWORD = 'uçtan uca parola 2026!';

async function verificationLink(email: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const files = (await readdir(outbox).catch(() => [])).sort();
    for (const f of files.reverse()) {
      const mail = JSON.parse(await readFile(join(outbox, f), 'utf8')) as { to: string; text: string };
      if (mail.to === email) {
        const link = mail.text.match(/https?:\/\/\S+verify-email\S+/)?.[0];
        if (link) return link;
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no verification mail for ${email}`);
}

async function signUpAndOrganize(page: Page, email: string, orgName: string): Promise<string> {
  await page.goto('/tr/sign-up');
  await page.getByLabel('Ad soyad').fill('Fatura Testi');
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Parola').fill(PASSWORD);
  await page.getByRole('button', { name: 'Hesap oluştur' }).click();
  await expect(page.getByRole('status')).toContainText(email);
  await page.goto(await verificationLink(email));
  await expect(page).toHaveURL(/\/tr\/sign-in\?verified=1/);
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Parola').fill(PASSWORD);
  await page.getByRole('button', { name: 'Giriş yap' }).last().click();
  await expect(page).toHaveURL(/\/tr\/organizations$/);
  await page.getByLabel('Görünen ad').fill(orgName);
  await page.getByLabel('Ana para birimi').selectOption('TRY');
  await page.getByRole('button', { name: 'Oluştur' }).click();
  await expect(page).toHaveURL(/\/tr\/organizations\/[0-9a-f-]{36}$/);
  const orgUrl = page.url();
  // Bağlantıyla gidilir (sayfa hidrasyonu tamamlanmış olur), düğme etkinleşmeden tıklanmaz.
  await page.getByRole('link', { name: 'Hesap planı', exact: true }).first().click();
  const apply = page.getByRole('button', { name: 'Şablonu uygula' });
  await expect(apply).toBeDisabled();
  await page.locator('select').first().selectOption('simple');
  await page.getByLabel('Bu hesapların oluşturulmasını onaylıyorum').check();
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(page.getByRole('link', { name: 'Alıcılar' })).toBeVisible();
  return orgUrl;
}

async function addContact(page: Page, orgUrl: string, name: string, kind: 'customer' | 'vendor') {
  await page.goto(`${orgUrl}/contacts`);
  await page.getByTestId('contact-name').fill(name);
  await page.getByTestId('contact-kind').selectOption(kind);
  await page.getByTestId('contact-create').click();
  await expect(page.getByRole('cell', { name })).toBeVisible();
}

test('issue a sales invoice, download its PDF, record a partial receipt and see it in aging', async ({ page }, info) => {
  const orgUrl = await signUpAndOrganize(page, `inv-${info.project.name}-${Date.now()}@example.test`, `Fatura ${info.project.name}`);
  await addContact(page, orgUrl, 'Müşteri Ağ Şirketi', 'customer');

  // Fatura bilgileri (PDF'te görünür)
  await page.goto(`${orgUrl}/ledger-settings`);
  await page.getByTestId('profile-legalName').fill('Fatura Testi Limited Şirketi');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('invoice-profile').getByRole('status')).toHaveText('Kaydedildi.');

  // Taslak fatura: numara yok
  await page.goto(`${orgUrl}/invoices`);
  await page.getByTestId('new-invoice').click();
  await page.getByTestId('inv-contact').selectOption({ label: 'Müşteri Ağ Şirketi' });
  await page.getByTestId('inv-issue-date').fill('2026-11-01');
  await page.getByTestId('inv-due-date').fill('2026-11-15');
  await page.getByTestId('line-desc-0').fill('Danışmanlık hizmeti — Kasım');
  await page.getByTestId('line-account-0').selectOption({ label: '4000 Satış gelirleri' });
  await page.getByTestId('line-qty-0').fill('2');
  await page.getByTestId('line-price-0').fill('1000,00');
  await page.getByTestId('line-add-tax').click();
  await page.getByTestId('line-desc-1').fill('KDV');
  await page.getByTestId('line-account-1').selectOption({ label: '2300 Ödenecek vergiler' });
  await page.getByTestId('line-price-1').fill('400');
  await page.getByTestId('inv-save').click();
  await expect(page.getByTestId('inv-status')).toContainText('Taslak');
  await expect(page.getByTestId('inv-number')).toHaveText('Numara kesilince verilir');
  await expect(page.getByTestId('inv-total')).toContainText('2400.00');

  // Kes: numara burada verilir
  await page.getByTestId('inv-issue').click();
  await expect(page.getByTestId('inv-status')).toContainText('Kesildi');
  await expect(page.getByTestId('inv-number')).toHaveText('INV-000001');

  // PDF (sunucuda üretilir, indirme olarak gelir)
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByTestId('inv-pdf').click()]);
  expect(pdf.suggestedFilename()).toBe('INV-000001.pdf');
  const bytes = await readFile((await pdf.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');

  // Kısmi tahsilat (yalnız kayıt)
  await page.getByTestId('pay-amount').fill('1000');
  await page.getByTestId('pay-account').selectOption({ label: '1010 Banka hesabı' });
  await page.getByTestId('pay-save').click();
  await expect(page.getByTestId('inv-status')).toContainText('Kısmen ödendi');
  await expect(page.getByTestId('inv-open')).toHaveText('1400.00');
  await expect(page.getByTestId('inv-payments')).toContainText('1000.00');

  // Yaşlandırma: 2026-12-31 itibarıyla 46 gün → 31–60; defterle fark yok
  await page.goto(`${orgUrl}/aging`);
  await page.getByTestId('aging-asof').fill('2026-12-31');
  await expect(page.getByTestId('aging-days_31_60')).toHaveText('1400.00');
  await expect(page.getByTestId('aging-total')).toHaveText('1400.00');
  await expect(page.getByTestId('aging-ledger')).toHaveText('1400.00');
  await expect(page.getByTestId('aging-difference')).toHaveText('0.00');
  await expect(page.getByTestId('aging-inconsistent')).toHaveCount(0);
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('aging-csv').click()]);
  expect(csv.suggestedFilename()).toBe('ar-aging-2026-12-31.csv');
  const text = (await readFile((await csv.path())!, 'utf8')).replace(/^﻿/, '');
  expect(text).toContain('"Müşteri Ağ Şirketi","0.00","0.00","1400.00","0.00","0.00","1400.00"');
  expect(text).toContain('"DIFFERENCE WITH LEDGER","","","","","","0.00"');

  // Tedarikçi faturası → ek → ödeme (İngilizce arayüz)
  await addContact(page, orgUrl, 'Cloud Supplier', 'vendor');
  const en = orgUrl.replace('/tr/', '/en/');
  await page.goto(`${en}/bills`);
  await page.getByTestId('new-bill').click();
  await page.getByTestId('inv-contact').selectOption({ label: 'Cloud Supplier' });
  await page.getByTestId('inv-supplier-ref').fill('TF-77');
  await page.getByTestId('inv-issue-date').fill('2026-11-02');
  await page.getByTestId('inv-due-date').fill('2026-12-02');
  await page.getByTestId('line-desc-0').fill('Hosting');
  await page.getByTestId('line-account-0').selectOption({ label: '6000 Yazılım ve SaaS' });
  await page.getByTestId('line-price-0').fill('500');
  await page.getByTestId('inv-save').click();
  await expect(page.getByTestId('inv-status')).toContainText('Draft');
  await page.getByTestId('inv-file').setInputFiles({ name: 'fatura.png', mimeType: 'image/png', buffer: PNG });
  await page.getByTestId('inv-upload').click();
  await expect(page.getByTestId('inv-attachments').getByRole('link', { name: 'fatura.png' })).toBeVisible();
  await page.getByTestId('inv-issue').click();
  await expect(page.getByTestId('inv-status')).toContainText('Issued');
  await expect(page.getByTestId('inv-number')).toHaveText('TF-77');
  await page.getByTestId('pay-account').selectOption({ label: '1010 Banka hesabı' });
  await page.getByTestId('pay-save').click();
  await expect(page.getByTestId('inv-status')).toContainText('Paid');
  await expect(page.getByTestId('inv-open')).toHaveText('0.00');

  await page.goto(`${en}/aging`);
  await page.getByTestId('tab-payable').click();
  await page.getByTestId('aging-asof').fill('2026-12-31');
  await expect(page.getByTestId('aging-total')).toHaveText('0.00');
  await expect(page.getByTestId('aging-difference')).toHaveText('0.00');
});
