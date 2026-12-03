// İçe aktarma sihirbazı (K134–K138): defter ayarlarından giriş, CSV yükleme, sütun eşleme, hatalı satır listesi,
// düzeltilmiş dosyayla uygulama ve geri alma. axe-core (WCAG 2.0/2.1 A ve AA) 0 ihlal, 375 px'te yatay kaydırma yok,
// CSP ihlali yok. Ekran görüntüleri: eşleme ve hatalı önizleme, TR masaüstü ve EN mobil (E2E_SHOTS_DIR, import-*.png).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'import wizard password 2026';

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.92' : '198.51.100.91' });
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

async function owner(page: Page, project: string, locale: string): Promise<string> {
  const email = `import-${project}-${locale}-${Date.now()}@example.test`;
  const api = page.request;
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name: 'Import Owner' } })).ok()).toBe(true);
  const link = new URL(await verificationLink(email));
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
  const r = await api.post('/api/v1/organizations', { headers: { origin: BASE }, data: { displayName: `Import ${project}`, baseCurrency: 'TRY', locale, timezone: 'Europe/Istanbul', country: 'TR' } });
  expect(r.ok()).toBe(true);
  return ((await r.json()) as { id: string }).id;
}

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.map((v) => `${label}: ${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

const BAD = [
  'Kod;Ad;Tür;Alt tür',
  '1000;Kasa;varlık;cash_bank',
  '1010;Banka;varlık;cash_bank',
  '1020;"=HYPERLINK(""http://evil.test"")";planet;',
  '1010;Tekrar;varlık;',
  ';Kodsuz;gider;',
  '6000;Yazılım;gider;software',
].join('\r\n');
const GOOD = ['Kod;Ad;Tür;Alt tür', '1000;Kasa;varlık;cash_bank', '1010;Banka;varlık;cash_bank', '6000;Yazılım;gider;software'].join('\r\n');

const TEXT = {
  tr: { entry: 'İçe aktarma sihirbazını aç', upload: 'Yükle ve devam et', check: 'Satırları denetle', errors: 'Hatalı satırlar', apply: '3 kaydı içe aktar', done: 'Tamamlandı: 3 kayıt aktarıldı, 0 atlandı.', undo: 'Geri al', undone: 'İçe aktarma geri alındı: 3 kaldırıldı, 0 arşivlendi.' },
  en: { entry: 'Open the import wizard', upload: 'Upload and continue', check: 'Check rows', errors: 'Rows with errors', apply: 'Import 3 records', done: 'Done: 3 records imported, 0 skipped.', undo: 'Undo', undone: 'Import undone: 3 removed, 0 archived.' },
} as const;

const shoot = (locale: string, project: string) => (locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile');

for (const locale of ['tr', 'en'] as const) {
  test(`import wizard: mapping, bad rows, apply and undo (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const csp: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    const id = await owner(page, info.project.name, locale);
    await page.goto(`/${locale}/organizations/${id}/ledger-settings`);
    await page.getByRole('link', { name: TEXT[locale].entry }).click();
    await page.waitForURL(/\/import$/);
    await page.waitForLoadState('networkidle');
    await axe(page, 'upload');

    await page.getByTestId('import-file').setInputFiles({ name: 'hesap-plani.csv', mimeType: 'text/csv', buffer: Buffer.from(BAD, 'utf8') });
    await page.getByRole('button', { name: TEXT[locale].upload }).click();
    const mapping = page.getByTestId('import-mapping');
    await expect(mapping).toBeVisible();
    await expect(page.getByTestId('import-map-code')).toHaveValue('0');
    await expect(page.getByTestId('import-map-type')).toHaveValue('2');
    await expect(mapping.getByText('=HYPERLINK("http://evil.test")')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);
    await axe(page, 'mapping');
    if (shoot(locale, info.project.name)) {
      await mkdir(shots, { recursive: true });
      await page.screenshot({ path: join(shots, `import-mapping-${locale}-${info.project.name}.png`), fullPage: true });
    }

    await page.getByRole('button', { name: TEXT[locale].check }).click();
    const errors = page.getByTestId('import-errors');
    await expect(errors).toBeVisible();
    await expect(errors.locator('tbody tr')).toHaveCount(3);
    await expect(errors.locator('tbody tr').first().locator('td').first()).toHaveText('4');
    await expect(page.getByTestId('import-apply')).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);
    await axe(page, 'preview');
    if (shoot(locale, info.project.name)) {
      await page.getByRole('heading', { name: TEXT[locale].errors }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, `import-preview-errors-${locale}-${info.project.name}.png`), fullPage: true });
    }

    // Düzeltilmiş dosya: yeni yükleme, uygulama ve geri alma.
    await page.goto(`/${locale}/organizations/${id}/import`);
    await page.getByTestId('import-file').setInputFiles({ name: 'hesap-plani.csv', mimeType: 'text/csv', buffer: Buffer.from(GOOD, 'utf8') });
    await page.getByRole('button', { name: TEXT[locale].upload }).click();
    await page.getByRole('button', { name: TEXT[locale].check }).click();
    await page.getByRole('button', { name: TEXT[locale].apply }).click();
    await expect(page.getByTestId('import-notice')).toHaveText(TEXT[locale].done);
    await expect(page.getByTestId('import-history')).toBeVisible();
    await axe(page, 'applied');
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: TEXT[locale].undo }).first().click();
    await expect(page.getByTestId('import-notice')).toHaveText(TEXT[locale].undone);
    expect(csp, 'no CSP violations').toEqual([]);
  });
}
