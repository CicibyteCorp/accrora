// Kabul: kayıt → organizasyon → gider + fiş → defter → rapor → dışa aktarma (masaüstü ve mobil genişlik).
// M4 kabulü (ikinci test, aynı kullanıcı): satış faturası kes → PDF → kısmi tahsilat → yaşlandırma;
// tedarikçi faturası (İngilizce arayüz) → ek → ödeme → borç yaşlandırma.
import { expect, test, type Cookie, type Page } from '@playwright/test';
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

// Testler sırayla koşar; ikinci test birincinin oturum çerezini kullanır (kayıt hız sınırı).
test.describe.configure({ mode: 'serial' });
const session: { cookies: Cookie[] } = { cookies: [] };

/**
 * Yan menüden bir sayfaya gider (K99). Dar ekranda menü daraltılmıştır: önce "Menü" düğmesiyle açılır (hidrasyon
 * bitene kadar tıklama yinelenir), sonra bağlantıya tıklanır.
 */
async function openNav(page: Page, name: string) {
  const toggle = page.getByRole('button', { name: 'Menü', exact: true });
  if (await toggle.isVisible()) {
    await expect(async () => {
      if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
    }).toPass();
  }
  await page.getByRole('navigation', { name: 'Uygulama menüsü', exact: true }).getByRole('link', { name, exact: true }).click();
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
  // Bağlantı tek başına doğrulamaz: kayıtta seçilen parola (K114).
  await page.getByLabel('Parola', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'E-postayı doğrula' }).click();
  await expect(page).toHaveURL(/\/tr\/sign-in\?verified=1/);

  // Giriş
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Parola').fill(PASSWORD);
  await page.getByRole('button', { name: 'Giriş yap' }).last().click();
  await expect(page).toHaveURL(/\/tr\/organizations$/);
  session.cookies = await page.context().cookies();

  // Organizasyon: kurulum formu "Yeni şirket" penceresinde (K148)
  await page.getByRole('button', { name: 'Yeni şirket' }).click();
  await page.getByLabel('Görünen ad').fill(`E2E ${info.project.name}`);
  await page.getByLabel('Ana para birimi').selectOption('TRY');
  await page.getByRole('dialog').getByRole('button', { name: 'Oluştur' }).click();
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
  await expect(page.getByRole('cell', { name: '1.250,50' }).first()).toBeVisible();

  // Raporlar
  await page.goto(`${orgUrl}/reports`);
  await page.getByTestId('report-from').fill('2026-01-01');
  await page.getByTestId('report-to').fill('2026-12-31');
  await expect(page.getByTestId('net-income')).toHaveText('-1.250,50');
  await page.getByTestId('tab-balance-sheet').click();
  await page.getByTestId('report-asof').fill('2026-12-31');
  await expect(page.getByTestId('total-assets')).toHaveText('-1.250,50');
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

/** Yeni organizasyon ve basit hesap planı (şablon yalnız onayla). */
async function organize(page: Page, orgName: string): Promise<string> {
  await page.goto('/tr/organizations');
  await page.getByRole('button', { name: 'Yeni şirket' }).click();
  await page.getByLabel('Görünen ad').fill(orgName);
  await page.getByLabel('Ana para birimi').selectOption('TRY');
  await page.getByRole('dialog').getByRole('button', { name: 'Oluştur' }).click();
  await expect(page).toHaveURL(/\/tr\/organizations\/[0-9a-f-]{36}$/);
  const orgUrl = page.url();
  // Bağlantıyla gidilir (sayfa hidrasyonu tamamlanmış olur), düğme etkinleşmeden tıklanmaz.
  await openNav(page, 'Hesap planı');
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
  // Hız sınırı (kayıt 5/dk, vekil arkasında tek kova) için yeni kayıt açılmaz: önceki testin oturumu kullanılır.
  expect(session.cookies.length, 'the bookkeeping test signs in first').toBeGreaterThan(0);
  await page.context().addCookies(session.cookies);
  const orgUrl = await organize(page, `Fatura ${info.project.name}`);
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
  await expect(page.getByTestId('inv-total')).toContainText('2.400,00');

  // Kes: numara burada verilir
  await page.getByTestId('inv-issue').click();
  await expect(page.getByTestId('inv-status')).toContainText('Kesildi');
  await expect(page.getByTestId('inv-number')).toHaveText('INV-000001');

  // PDF (sunucuda üretilir, indirme olarak gelir)
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByTestId('inv-pdf').click()]);
  expect(pdf.suggestedFilename()).toBe('INV-000001.pdf');
  const bytes = await readFile((await pdf.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');

  // Ekranda tutarlar Türkçe biçimde (K106); indirilen CSV ve API ham ondalık metni kullanır (aşağıda).
  // Kısmi tahsilat (yalnız kayıt)
  await page.getByTestId('pay-amount').fill('1000');
  await page.getByTestId('pay-account').selectOption({ label: '1010 Banka hesabı' });
  await page.getByTestId('pay-save').click();
  await expect(page.getByTestId('inv-status')).toContainText('Kısmen ödendi');
  await expect(page.getByTestId('inv-open')).toHaveText('1.400,00');
  await expect(page.getByTestId('inv-payments')).toContainText('1.000,00');

  // Yaşlandırma: 2026-12-31 itibarıyla 46 gün → 31–60; defterle fark yok
  await page.goto(`${orgUrl}/aging`);
  await page.getByTestId('aging-asof').fill('2026-12-31');
  await expect(page.getByTestId('aging-days_31_60')).toHaveText('1.400,00');
  await expect(page.getByTestId('aging-total')).toHaveText('1.400,00');
  await expect(page.getByTestId('aging-ledger')).toHaveText('1.400,00');
  await expect(page.getByTestId('aging-difference')).toHaveText('0,00');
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
