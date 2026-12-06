// G1 küresel temel (K127, K131, K132): organizasyon kurulumu ve ayarlarında ülke, para birimi, saat dilimi ve dil.
//  - ülke seçilince para birimi ve saat dilimi önerisi görünür biçimde dolar (tarayıcıdan sessiz çıkarım yok)
//  - kayıt olan organizasyonda ana para birimi kilitli ve açıklaması görünür; saat dilimi değişir ve kaydedilir
//  - ülke paketi notu; yatay kaydırma yok
//  - ekran görüntüleri: kurulum ve ayarlar, TR masaüstü ve EN mobil (E2E_SHOTS_DIR, g1-*.png)
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'global settings password 2026';

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.82' : '198.51.100.81' });
  },
});

const seeds = new Map<string, { locked: string; cookies: Awaited<ReturnType<ReturnType<Page['context']>['cookies']>> }>();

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

async function call<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
  const r = await page.request.fetch(`/api${path}`, { method, headers: { origin: BASE }, ...(data === undefined ? {} : { data }) });
  expect(r.ok(), `${method} ${path}: ${r.status()} ${await r.text()}`).toBe(true);
  return (await r.json()) as T;
}

/** Kullanıcı ve kayıt girilmiş (para birimi kilitli) bir organizasyon. */
async function ensureSeed(page: Page, project: string) {
  const have = seeds.get(project);
  if (have) {
    await page.context().addCookies(have.cookies);
    return have;
  }
  const email = `global-${project}-${Date.now()}@example.test`;
  const api = page.request;
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name: 'Global Settings' } })).ok()).toBe(true);
  const link = new URL(await verificationLink(email));
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
  const locked = (await call<{ id: string }>(page, 'POST', '/v1/organizations', { displayName: `Global ${project}`, baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul', country: 'TR' })).id;
  const accounts = await call<{ id: string; code: string }[]>(page, 'POST', `/v1/organizations/${locked}/accounts/apply-template`, { templateKey: 'service', confirm: true });
  const by = (code: string) => accounts.find((a) => a.code === code)!.id;
  await call(page, 'POST', `/v1/organizations/${locked}/journal-entries`, { date: '2026-11-20', lines: [{ accountId: by('1000'), amount: '1.00' }, { accountId: by('4000'), amount: '-1.00' }] });
  const s = { locked, cookies: await page.context().cookies() };
  seeds.set(project, s);
  return s;
}

const TEXT = {
  tr: { create: 'Oluştur', saved: 'Ayarlar kaydedildi.', locked: 'Kayıt veya belge olduğu için ana para birimi değiştirilemez.', pack: 'yasal uyumluluk doğrulanmadı' },
  en: { create: 'Create', saved: 'Settings saved.', locked: 'The base currency cannot change because entries or documents exist.', pack: 'legal compliance not verified' },
} as const;

const shoot = (locale: string, project: string) => (locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile');

for (const locale of ['tr', 'en'] as const) {
  test(`organization create: country suggests currency and time zone (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    await ensureSeed(page, info.project.name);
    await page.goto(`/${locale}/organizations`);
    await page.waitForLoadState('networkidle');
    // Kurulum formu "Yeni şirket" penceresinde (K148).
    await page.getByRole('button', { name: locale === 'tr' ? 'Yeni şirket' : 'New company' }).click();
    const form = page.getByRole('dialog').locator('form');
    await expect(form.locator('select[name="timezone"]')).toHaveValue('UTC');
    await expect(form.getByText(TEXT[locale].pack)).toBeVisible();
    await form.locator('input[name="displayName"]').fill(`Kaisha ${locale}`);
    await form.locator('select[name="country"]').selectOption('JP');
    await expect(form.locator('select[name="baseCurrency"]')).toHaveValue('JPY');
    await expect(form.locator('select[name="timezone"]')).toHaveValue('Asia/Tokyo');
    await form.locator('select[name="country"]').selectOption('KW');
    await expect(form.locator('select[name="baseCurrency"]')).toHaveValue('KWD');
    await expect(form.locator('select[name="timezone"]')).toHaveValue('Asia/Kuwait');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);
    if (shoot(locale, info.project.name)) {
      await mkdir(shots, { recursive: true });
      await form.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, `g1-org-create-${locale}-${info.project.name}.png`), fullPage: true });
    }
    await form.getByRole('button', { name: TEXT[locale].create }).click();
    await page.waitForURL(/\/organizations\/[0-9a-f-]{36}$/);
    const id = page.url().split('/').pop()!;
    const s = await call<{ country: string; baseCurrency: string; timezone: string }>(page, 'GET', `/v1/organizations/${id}/settings`);
    expect([s.country, s.baseCurrency, s.timezone]).toEqual(['KW', 'KWD', 'Asia/Kuwait']);
  });

  test(`organization settings: currency locked after entries, time zone changes (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const s = await ensureSeed(page, info.project.name);
    await page.goto(`/${locale}/organizations/${s.locked}/ledger-settings`);
    await page.waitForLoadState('networkidle');
    const form = page.locator('form').filter({ has: page.locator('select[name="country"]') });
    await expect(form.locator('select[name="baseCurrency"]')).toBeDisabled();
    await expect(form.getByText(TEXT[locale].locked)).toBeVisible();
    await expect(form.getByText(TEXT[locale].pack)).toBeVisible();
    await form.locator('select[name="timezone"]').selectOption(locale === 'tr' ? 'Europe/Istanbul' : 'UTC');
    await form.locator('button[type="submit"]').click();
    await expect(form.getByText(TEXT[locale].saved)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);
    if (shoot(locale, info.project.name)) {
      await mkdir(shots, { recursive: true });
      await page.screenshot({ path: join(shots, `g1-settings-${locale}-${info.project.name}.png`), fullPage: true });
    }
  });
}
