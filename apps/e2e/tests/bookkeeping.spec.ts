// Kabul: kayıt → organizasyon → gider + fiş → defter → rapor → dışa aktarma (masaüstü ve mobil genişlik).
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

async function openNav(page: Page, name: string) {
  await page.getByRole('link', { name, exact: true }).first().click();
}

test('register, organize, record an expense with a receipt, see it in the ledger and reports, export CSV', async ({ page }, info) => {
  const email = `e2e-${info.project.name}-${Date.now()}@example.test`;

  // Kayıt ve e-posta doğrulama
  await page.goto('/tr/sign-up');
  await page.getByLabel('Ad soyad').fill('Uçtan Uca');
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Parola').fill(PASSWORD);
  await page.getByRole('button', { name: 'Hesap oluştur' }).click();
  await expect(page.getByRole('status')).toContainText(email);
  await page.goto(await verificationLink(email));
  await expect(page).toHaveURL(/\/tr\/sign-in\?verified=1/);

  // Giriş
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Parola').fill(PASSWORD);
  await page.getByRole('button', { name: 'Giriş yap' }).last().click();
  await expect(page).toHaveURL(/\/tr\/organizations$/);

  // Organizasyon
  await page.getByLabel('Görünen ad').fill(`E2E ${info.project.name}`);
  await page.getByLabel('Ana para birimi').selectOption('TRY');
  await page.getByRole('button', { name: 'Oluştur' }).click();
  await expect(page).toHaveURL(/\/tr\/organizations\/[0-9a-f-]{36}$/);
  const orgUrl = page.url();

  // Hesap planı: şablon yalnız onayla
  await openNav(page, 'Hesap planı');
  const apply = page.getByRole('button', { name: 'Şablonu uygula' });
  await expect(apply).toBeDisabled();
  await page.locator('select').first().selectOption('service');
  await page.getByLabel('Bu hesapların oluşturulmasını onaylıyorum').check();
  await apply.click();
  await expect(page.getByRole('link', { name: 'Bulut ve barındırma' })).toBeVisible();

  // Tedarikçi
  await page.goto(`${orgUrl}/contacts`);
  await page.getByTestId('contact-name').fill('Bulut AŞ');
  await page.getByTestId('contact-kind').selectOption('vendor');
  await page.getByTestId('contact-create').click();
  await expect(page.getByRole('cell', { name: 'Bulut AŞ' })).toBeVisible();

  // Gider + fiş
  await page.goto(`${orgUrl}/documents`);
  await page.getByTestId('new-expense').click();
  await page.getByTestId('doc-date').fill('2026-11-27');
  await page.getByTestId('doc-amount').fill('1250,50');
  await page.getByTestId('doc-category').selectOption({ label: '6050 Bulut ve barındırma' });
  await page.getByTestId('doc-payment').selectOption({ label: '1010 Banka hesabı' });
  await page.getByTestId('doc-contact').selectOption({ label: 'Bulut AŞ' });
  await page.getByTestId('doc-reference').fill('FTR-2026-11');
  await page.getByTestId('doc-save').click();
  await expect(page.getByTestId('doc-status')).toContainText('Taslak');
  await page.getByTestId('doc-file').setInputFiles({ name: 'fiş kasım.png', mimeType: 'image/png', buffer: PNG });
  await page.getByTestId('doc-upload').click();
  const receipt = page.getByTestId('doc-attachments').getByRole('link', { name: 'fiş kasım.png' });
  await expect(receipt).toBeVisible();
  const [receiptDownload] = await Promise.all([page.waitForEvent('download'), receipt.click()]);
  expect(await readFile((await receiptDownload.path())!)).toEqual(PNG);
  await page.getByTestId('doc-post').click();
  await expect(page.getByTestId('doc-status')).toContainText('Kesinleşti');

  // Defter: bağlı yevmiye kaydı
  await page.getByTestId('doc-journal').click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('#1');
  await expect(page.getByRole('cell', { name: '6050 Bulut ve barındırma' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '1250.50' }).first()).toBeVisible();

  // Raporlar
  await page.goto(`${orgUrl}/reports`);
  await page.getByTestId('report-from').fill('2026-01-01');
  await page.getByTestId('report-to').fill('2026-12-31');
  await expect(page.getByTestId('net-income')).toHaveText('-1250.50');
  await page.getByTestId('tab-balance-sheet').click();
  await page.getByTestId('report-asof').fill('2026-12-31');
  await expect(page.getByTestId('total-assets')).toHaveText('-1250.50');
  await expect(page.getByTestId('unbalanced')).toHaveCount(0);

  // Dışa aktarma
  await page.getByTestId('tab-trial-balance').click();
  await page.getByTestId('report-asof').fill('2026-12-31');
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('report-csv').click()]);
  expect(csv.suggestedFilename()).toBe('trial-balance-2026-12-31.csv');
  const text = (await readFile((await csv.path())!, 'utf8')).replace(/^﻿/, '');
  expect(text).toContain('"6050","Bulut ve barındırma","expense","1250.50","0.00"');
  expect(text).toContain('"1010","Banka hesabı","asset","0.00","1250.50"');
});
