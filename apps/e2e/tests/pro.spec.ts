// Profesyonel cila (K147–K149), masaüstü ve mobil, TR ve EN:
//  - organizasyon listesi kart olarak; "Yeni şirket" penceresi erişilebilir (odak tuzağı, Esc kapatır, odak düğmeye döner)
//  - saat dilimi şehir ("Wilmington"), eyalet ("Delaware"), ülke, IANA adı ve UTC farkıyla aranır; ülke + eyalet önerir
//  - adres alanları kaydedilir; eski (adressiz) organizasyon geçerli
//  - genel bakışta davet formu yok; durum özeti ve boş durumlar; davetler ekip sayfasında
//  - axe 0 ihlal, 375 px'te yatay kaydırma yok, ekran görüntüleri (TR masaüstü, EN mobil; pro-*.png)
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Cookie, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'pro polish password 2026';

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.92' : '198.51.100.91' });
  },
});
test.describe.configure({ mode: 'serial' });

interface Seed { cookies: Cookie[]; org: string; empty: string; email: string }
const seeds = new Map<string, Seed>();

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

async function call<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
  const r = await page.request.fetch(`/api${path}`, { method, headers: { origin: BASE }, ...(data === undefined ? {} : { data }) });
  expect(r.ok(), `${method} ${path}: ${r.status()} ${await r.text()}`).toBe(true);
  return (await r.json()) as T;
}

async function signUpVerified(page: Page, email: string, name: string) {
  const api = page.request;
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name } })).ok()).toBe(true);
  const link = new URL(await mailLink(email, /https?:\/\/\S+verify-email\S+/));
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
}

/** Kullanıcı, verili bir organizasyon (kayıt, onay bekleyen kayıt, taslak, fatura) ve boş, adressiz bir organizasyon. */
async function ensureSeed(page: Page, project: string): Promise<Seed> {
  const have = seeds.get(project);
  if (have) {
    await page.context().addCookies(have.cookies);
    return have;
  }
  const email = `pro-${project}-${Date.now()}@example.test`;
  await signUpVerified(page, email, 'Mikail Founder');
  const org = (await call<{ id: string }>(page, 'POST', '/v1/organizations', {
    displayName: `CiciByte ${project}`, legalName: 'CiciByte Technology, Inc.', baseCurrency: 'USD', locale: 'en', timezone: 'America/New_York',
    country: 'US', address: { line1: '2810 N Church St', line2: 'STE 91955', city: 'Wilmington', region: 'DE', postalCode: '19802' },
  })).id;
  const accounts = await call<{ id: string; code: string }[]>(page, 'POST', `/v1/organizations/${org}/accounts/apply-template`, { templateKey: 'service', confirm: true });
  const by = (code: string) => accounts.find((a) => a.code === code)!.id;
  const posted = await call<{ id: string }>(page, 'POST', `/v1/organizations/${org}/journal-entries`, { date: '2026-11-20', description: 'Capital', lines: [{ accountId: by('1000'), amount: '2500.00' }, { accountId: by('3000'), amount: '-2500.00' }] });
  await call(page, 'POST', `/v1/organizations/${org}/journal-entries/${posted.id}/post`);
  await call(page, 'POST', `/v1/organizations/${org}/journal-entries`, { date: '2026-11-21', description: 'Draft entry', lines: [{ accountId: by('1000'), amount: '10.00' }, { accountId: by('4000'), amount: '-10.00' }] });
  const empty = (await call<{ id: string }>(page, 'POST', '/v1/organizations', { displayName: `Legacy ${project}`, baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul' })).id;
  const s = { cookies: await page.context().cookies(), org, empty, email };
  seeds.set(project, s);
  return s;
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

const noHScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const found = result.violations.map((v) => `${label}: ${v.id} ×${v.nodes.length} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(found).toEqual([]);
}

const shoot = (locale: string, project: string) => (locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile');
async function shot(page: Page, name: string, locale: string, project: string) {
  if (!shoot(locale, project)) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: join(shots, `pro-${name}-${locale}-${project}.png`), fullPage: true });
}

const T = {
  tr: { newCompany: 'Yeni şirket', create: 'Oluştur', team: 'Ekip', invite: 'Davet gönder', status: 'Durum özeti' },
  en: { newCompany: 'New company', create: 'Create', team: 'Team', invite: 'Send invitation', status: 'Status summary' },
} as const;

for (const locale of ['tr', 'en'] as const) {
  test(`organizations: cards and an accessible "new company" dialog; time zone search; address (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const s = await ensureSeed(page, info.project.name);
    await open(page, `/${locale}/organizations`);
    // Kartlar: baş harfler, ad, ülke/para birimi, rol; kurulum formu kapalı.
    const card = page.locator(`[data-org="${s.org}"]`);
    await expect(card).toBeVisible();
    await expect(card.locator('.za-avatar')).toHaveText('CB');
    await expect(card).toContainText('USD');
    await expect(card).toContainText(locale === 'tr' ? 'Sahip' : 'Owner');
    await expect(page.locator(`[data-org="${s.empty}"]`)).toBeVisible();
    await expect(page.locator('select[name="country"]')).toHaveCount(0);
    await noHScroll(page);
    await axe(page, `${locale} organizations`);
    await shot(page, 'organizations', locale, info.project.name);

    // Pencere: açılır, odak içeride, Tab dışarı kaçmaz, Esc kapatır ve odak düğmeye döner.
    const button = page.getByRole('button', { name: T[locale].newCompany });
    await expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    await button.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog.locator('input[name="displayName"]')).toBeFocused();
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((d) => d.contains(document.activeElement)), `focus stays in the dialog (${i})`).toBe(true);
    }
    await page.keyboard.press('Shift+Tab');
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();

    await button.click();
    await expect(dialog).toBeVisible();
    await dialog.locator('input[name="displayName"]').fill(`Delaware ${locale}`);
    await dialog.locator('select[name="country"]').selectOption('US');
    await expect(dialog.locator('select[name="baseCurrency"]')).toHaveValue('USD');
    await expect(dialog.locator('select[name="timezone"]')).toHaveValue('America/New_York');
    await dialog.locator('input[name="address.region"]').fill('CA');
    await expect(dialog.locator('select[name="timezone"]')).toHaveValue('America/Los_Angeles');
    await dialog.locator('input[name="address.region"]').fill('DE');
    await expect(dialog.locator('select[name="timezone"]')).toHaveValue('America/New_York');
    await dialog.locator('input[name="address.line1"]').fill('2810 N Church St');
    await dialog.locator('input[name="address.line2"]').fill('STE 91955');
    await dialog.locator('input[name="address.city"]').fill('Wilmington');
    await dialog.locator('input[name="address.postalCode"]').fill('19802');
    // Arama: şehir, eyalet, UTC farkı; seçenek şehir, ülke, IANA adı ve farkı gösterir.
    const search = dialog.locator('input[name="timezoneSearch"]');
    await dialog.locator('select[name="timezone"]').selectOption('UTC');
    await search.fill('Wilmington');
    await expect(dialog.locator('select[name="timezone"] option').first()).toContainText('America/New_York');
    await expect(dialog.locator('select[name="timezone"] option').first()).toContainText('UTC-0');
    await expect(dialog.locator('select[name="timezone"]')).toHaveValue('America/New_York');
    await search.fill('Delaware');
    await expect(dialog.locator('select[name="timezone"]')).toHaveValue('America/New_York');
    await search.fill('UTC+9');
    await expect(dialog.locator('select[name="timezone"] option[value="Asia/Tokyo"]')).toHaveCount(1);
    await search.fill('Wilmington');
    await expect(dialog.locator('select[name="timezone"]')).toHaveValue('America/New_York');
    await noHScroll(page);
    await axe(page, `${locale} new company dialog`);
    await shot(page, 'new-company', locale, info.project.name);
    await dialog.getByRole('button', { name: T[locale].create, exact: true }).click();
    await page.waitForURL(/\/organizations\/[0-9a-f-]{36}$/);
    const id = page.url().split('/').pop()!;
    const st = await call<{ country: string; timezone: string; address: Record<string, string | null> }>(page, 'GET', `/v1/organizations/${id}/settings`);
    expect([st.country, st.timezone]).toEqual(['US', 'America/New_York']);
    expect(st.address).toEqual({ line1: '2810 N Church St', line2: 'STE 91955', city: 'Wilmington', region: 'DE', postalCode: '19802' });
  });

  test(`overview: status summary without an invite form; team page owns invitations (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const s = await ensureSeed(page, info.project.name);
    await open(page, `/${locale}/organizations/${s.org}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`CiciByte ${info.project.name}`);
    await expect(page.locator('input[type="email"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: T[locale].invite })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: T[locale].status })).toBeVisible();
    for (const key of ['approvals', 'drafts', 'lock', 'receivables', 'payables', 'cash', 'pl', 'activity']) {
      await expect(page.locator(`[data-ov="${key}"]`), key).toBeVisible();
    }
    await expect(page.locator('[data-ov="drafts"] [data-ov-value]')).toHaveText('1');
    await expect(page.locator('[data-ov="cash"]')).toContainText(locale === 'tr' ? '2.500,00' : '2,500.00');
    await expect(page.locator('[data-ov="activity"] li').first()).toBeVisible();
    await noHScroll(page);
    await axe(page, `${locale} overview`);
    await shot(page, 'overview', locale, info.project.name);

    // Eski (adressiz, boş) organizasyon: genel bakış hatasız, boş durumlar.
    await open(page, `/${locale}/organizations/${s.empty}`);
    await expect(page.locator('[data-ov="cash"] .za-ov-empty')).toBeVisible();
    await expect(page.locator('[data-ov="approvals"] .za-ov-empty')).toBeVisible();
    await noHScroll(page);
    await axe(page, `${locale} empty overview`);
    await shot(page, 'overview-empty', locale, info.project.name);

    // Ekip sayfası: yan menüde, davet formu burada.
    await open(page, `/${locale}/organizations/${s.org}/team`);
    await expect(page.locator(`#za-side-menu a[href="/${locale}/organizations/${s.org}/team"]`)).toHaveAttribute('aria-current', 'page');
    await page.locator('input[name="email"]').fill(`teammate-${info.project.name}-${locale}@example.test`);
    await page.getByRole('button', { name: T[locale].invite }).click();
    await expect(page.getByRole('status').first()).toBeVisible();
    await noHScroll(page);
    await axe(page, `${locale} team`);
    await shot(page, 'team', locale, info.project.name);
  });
}
