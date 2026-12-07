// Sahiplik devri (K171): ekip sayfasında yalnız sahip, kabul edilmiş üye satırında "Sahipliği devret" düğmesini görür;
// açılan pencere açık onay kutusu ve parolayla yeniden kimlik doğrulama ister. Yanlış parola hata gösterir, doğru
// parola devreder (eski sahip yönetici olur). TR/EN, masaüstü ve mobil (375 px): axe 0, yatay kaydırma yok, ekran görüntüleri.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'ownership transfer password 2026';

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.131' : '198.51.100.130' });
  },
});

async function mailLink(email: string, pattern: RegExp): Promise<string> {
  for (let i = 0; i < 50; i++) {
    for (const f of (await readdir(outbox).catch(() => [])).sort().reverse()) {
      const mail = JSON.parse(await readFile(join(outbox, f), 'utf8')) as { to: string; text: string };
      const link = mail.to === email ? mail.text.match(pattern)?.[0] : undefined;
      if (link) return link;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no mail for ${email}`);
}

async function signUpVerified(api: APIRequestContext, email: string, name: string) {
  expect((await api.post(`${BASE}/api/auth/sign-up/email`, { headers: { origin: BASE }, data: { email, password: PASSWORD, name } })).ok()).toBe(true);
  const link = new URL(await mailLink(email, /https?:\/\/\S+verify-email\S+/));
  expect((await api.post(`${BASE}/api/auth/verify-email`, { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post(`${BASE}/api/auth/sign-in/email`, { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
}

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.map((v) => `${label}: ${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
const noHScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);
async function shot(page: Page, name: string, locale: string, project: string) {
  if (!((locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile'))) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: join(shots, `ownership-${name}-${locale}-${project}.png`), fullPage: true });
}

const T = {
  tr: { transfer: 'Sahipliği devret', title: 'Sahipliği devret', confirm: 'Anladım', password: 'Parolanız', submit: 'Sahipliği devret', owner: 'Sahip', admin: 'Yönetici', done: 'Sahiplik devredildi' },
  en: { transfer: 'Transfer ownership', title: 'Transfer ownership', confirm: 'I understand', password: 'Your password', submit: 'Transfer ownership', owner: 'Owner', admin: 'Admin', done: 'Ownership transferred' },
} as const;

for (const locale of ['tr', 'en'] as const) {
  test(`ownership transfer dialog: confirmation + re-auth, wrong password, success (${locale})`, async ({ page, browser }, info) => {
    test.setTimeout(180_000);
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const stamp = `${info.project.name}-${locale}-${Date.now()}`;
    const ownerEmail = `owner-${stamp}@example.test`;
    const memberEmail = `member-${stamp}@example.test`;
    await signUpVerified(page.request, ownerEmail, 'Ayşe Owner');
    const org = (await (await page.request.post('/api/v1/organizations', { headers: { origin: BASE }, data: { displayName: 'Devir Ltd', baseCurrency: 'USD', locale, timezone: 'UTC' } })).json()).id as string;
    expect((await page.request.post(`/api/v1/organizations/${org}/invitations`, { headers: { origin: BASE }, data: { email: memberEmail, role: 'member' } })).status()).toBe(201);
    const ctx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.133' : '198.51.100.132' } });
    try {
      await signUpVerified(ctx.request, memberEmail, 'Mehmet Member');
      const link = new URL(await mailLink(memberEmail, /https?:\/\/\S+invitations\/accept\S+/));
      const token = link.searchParams.get('token') ?? new URLSearchParams(link.hash.slice(1)).get('token');
      expect((await ctx.request.post(`${BASE}/api/v1/invitations/accept`, { headers: { origin: BASE }, data: { token } })).ok()).toBe(true);
    } finally {
      await ctx.close();
    }

    await page.goto(`/${locale}/organizations/${org}/team`);
    const row = page.locator('tr', { hasText: memberEmail });
    await expect(row).toBeVisible();
    // Sahibin kendi satırında düğme yok.
    await expect(page.locator('tr', { hasText: ownerEmail }).getByRole('button', { name: T[locale].transfer })).toHaveCount(0);
    await row.getByRole('button', { name: T[locale].transfer }).click();
    const dialog = page.getByRole('dialog', { name: T[locale].title });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(memberEmail);
    const submit = dialog.getByRole('button', { name: T[locale].submit });
    // Onay kutusu işaretlenmeden gönderilemez.
    await expect(submit).toBeDisabled();
    await noHScroll(page);
    await axe(page, `${locale} transfer dialog`);
    await shot(page, 'dialog', locale, info.project.name);

    await dialog.getByLabel(T[locale].confirm).check();
    await dialog.getByLabel(T[locale].password).fill('this is not my password');
    await submit.click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(row.locator('.za-badge')).toHaveText(locale === 'tr' ? 'Üye' : 'Member');
    await axe(page, `${locale} transfer dialog wrong password`);
    await noHScroll(page);

    await dialog.getByLabel(T[locale].password).fill(PASSWORD);
    await submit.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('status')).toContainText(T[locale].done);
    await expect(row.locator('.za-badge')).toHaveText(T[locale].owner);
    await expect(page.locator('tr', { hasText: ownerEmail }).locator('.za-badge')).toHaveText(T[locale].admin);
    await expect(page.getByRole('button', { name: T[locale].transfer })).toHaveCount(0);
    await noHScroll(page);
    await axe(page, `${locale} after transfer`);
    await shot(page, 'done', locale, info.project.name);
  });
}
