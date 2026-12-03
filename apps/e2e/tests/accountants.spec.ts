// G2 muhasebeci ve mali müşavir (DECISIONS K153–K160), masaüstü ve mobil:
//  - kayıt formunda kullanıcı türü seçimi (kendi işletmem / muhasebeci / mali müşavir); tür yetki vermez notu
//  - müşteri paneli: yalnız üye olunan organizasyonlar, rol, onay bekleyen sayısı; yeni müşteri organizasyonu
//  - profil düzenleme ve açık rızayla yayın; herkese açık rehber listesi, süzgeçler, "doğrulanmamıştır" işareti,
//    "Bildir" bağlantısı directory:<kimlik>; yayından kaldırınca hemen kaybolur
//  - CSP ihlali yok, axe 0, 375 px'te yatay kaydırma yok; bozuk yüzde kodlu adres 400
//  - ekran görüntüleri: kayıt türü, müşteri paneli, rehber listesi, profil düzenleme (TR masaüstü, EN mobil)
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'accountants spec password 2026';
const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.52' : '198.51.100.51' });
  },
});

function watchCsp(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to (execute|load|apply)/i.test(m.text())) violations.push(m.text()); });
  page.on('pageerror', (e) => violations.push(`pageerror: ${e.message}`));
  return violations;
}

async function noOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `horizontal overflow on ${page.url()}`).toBeLessThanOrEqual(0);
}

async function axe(page: Page, found: string[]) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  for (const v of result.violations) found.push(`${page.url()}: ${v.id} (${v.impact}) ×${v.nodes.length} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
}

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

async function register(page: Page, email: string, accountType: string) {
  const api = page.request;
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name: 'Ayşe Defter', accountType } })).ok()).toBe(true);
  const link = new URL(await verificationLink(email));
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
}

const shotFor = (locale: string, project: string) => (locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile');

test('sign-up offers the three account types and says the type grants no permissions', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
  const violations = watchCsp(page);
  const found: string[] = [];
  await mkdir(shots, { recursive: true });
  const L = { tr: ['Kendi işletmem', 'Muhasebeci', 'Mali müşavir'], en: ['My own business', 'Accountant', 'Financial advisor'] } as const;
  for (const locale of ['tr', 'en'] as const) {
    await page.goto(`/${locale}/sign-up`);
    const group = page.getByRole('radiogroup');
    for (const label of L[locale]) await expect(group.getByRole('radio', { name: label })).toBeVisible();
    await expect(page.locator('[data-account-type-note]')).toBeVisible();
    await noOverflow(page);
    await axe(page, found);
    if (shotFor(locale, info.project.name)) await page.screenshot({ path: join(shots, `g2-signup-type-${locale}-${info.project.name}.png`), fullPage: true });
  }
  expect(found, found.join('\n')).toEqual([]);
  expect(violations, violations.join('\n')).toEqual([]);
});

test('client panel, profile edit, publish, public directory with filters, unpublish', async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
  const violations = watchCsp(page);
  const found: string[] = [];
  await mkdir(shots, { recursive: true });
  const stamp = `${info.project.name}-${Date.now()}`;
  await register(page, `g2-${stamp}@example.test`, 'accountant');
  const org = await page.request.post('/api/v1/organizations', { headers: { origin: BASE }, data: { displayName: `Client ${stamp}`, baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul', country: 'TR' } });
  expect(org.status()).toBe(201);
  const orgId = (await org.json()).id as string;

  for (const locale of ['tr', 'en'] as const) {
    await page.goto(`/${locale}/clients`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const row = page.locator(`[data-client="${orgId}"]`);
    await expect(row).toBeVisible();
    await expect(row).toContainText(`Client ${stamp}`);
    await expect(row).toContainText('TRY');
    await expect(row.locator('[data-client-pending]')).toHaveText('0');
    await expect(page.locator('[data-client]')).toHaveCount(1);
    await expect(row.getByRole('link').first()).toHaveAttribute('href', `/${locale}/organizations/${orgId}`);
    await expect(row.locator('[data-client-avatar]')).toBeVisible();
    await expect(row.locator('[data-client-invite]')).toHaveAttribute('href', `/${locale}/organizations/${orgId}/team`);
    await expect(page.locator('[data-new-client]')).toBeVisible();
    // Yeni müşteri: mevcut "Yeni şirket" penceresi açılır.
    await page.locator('[data-new-client]').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('dialog').locator('input[name="displayName"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await noOverflow(page);
    await axe(page, found);
    if (shotFor(locale, info.project.name)) await page.screenshot({ path: join(shots, `g2-clients-${locale}-${info.project.name}.png`), fullPage: true });
  }

  // Profil düzenleme ve yayın (TR masaüstünde / EN mobilde görüntü).
  const locale = info.project.name === 'mobile' ? 'en' : 'tr';
  await page.goto(`/${locale}/account/profile`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const form = page.locator('form[data-directory-form]');
  await form.locator('select[name="kind"]').selectOption('accountant');
  await form.locator('input[name="displayName"]').fill(`Ayşe ${stamp}`);
  await form.locator('select[name="country"]').selectOption('TR');
  await form.locator('input[name="city"]').fill('İzmir');
  await form.locator('input[name="languages"]').fill('tr, en');
  await form.locator('input[name="title"]').fill('Serbest muhasebeci');
  await form.locator('input[name="email"]').fill(`ayse-${stamp}@example.test`);
  await form.locator('input[name="website"]').fill('https://example.test');
  await form.locator('button[type="submit"]').click();
  await expect(page.locator('[data-directory-saved]')).toBeVisible();
  await page.locator('[data-directory-publish]').click();
  await expect(page.locator('[data-directory-status="published"]')).toBeVisible();
  await noOverflow(page);
  await axe(page, found);
  await page.screenshot({ path: join(shots, `g2-profile-${locale}-${info.project.name}.png`), fullPage: true });

  // Herkese açık liste: oturumsuz ziyaretçi.
  const anon = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.54' : '198.51.100.53' }, ...(info.project.name === 'mobile' ? { viewport: { width: 375, height: 812 } } : {}) });
  const visitor = await anon.newPage();
  const vv = watchCsp(visitor);
  for (const l of ['tr', 'en'] as const) {
    const r = await visitor.goto(`/${l}/directory?kind=accountant&country=TR&language=en`);
    expect(r?.status()).toBe(200);
    const entry = visitor.locator('[data-directory-entry]').filter({ hasText: `Ayşe ${stamp}` });
    await expect(entry).toBeVisible();
    await expect(entry.locator('[data-directory-unverified]')).toHaveText(l === 'tr' ? 'Bilgiler doğrulanmamıştır' : 'Information not verified');
    await expect(entry.locator('[data-directory-report]')).toHaveAttribute('href', new RegExp(`^/${l}/support/new\\?type=correction&ref=directory%3A[0-9a-f-]{36}$`));
    await noOverflow(visitor);
    await axe(visitor, found);
    if (shotFor(l, info.project.name)) await visitor.screenshot({ path: join(shots, `g2-directory-${l}-${info.project.name}.png`), fullPage: true });
    await visitor.goto(`/${l}/directory?kind=advisor`);
    await expect(visitor.locator('[data-directory-entry]').filter({ hasText: `Ayşe ${stamp}` })).toHaveCount(0);
  }

  // Yayından kaldırma hemen gizler.
  await page.locator('[data-directory-unpublish]').click();
  await expect(page.locator('[data-directory-status="hidden"]')).toBeVisible();
  await visitor.goto(`/${locale}/directory`);
  await expect(visitor.locator('[data-directory-list]')).toBeVisible();
  await expect(visitor.locator('[data-directory-entry]').filter({ hasText: `Ayşe ${stamp}` })).toHaveCount(0);
  await anon.close();

  expect(found, found.join('\n')).toEqual([]);
  expect([...violations, ...vv], [...violations, ...vv].join('\n')).toEqual([]);
});

test('a malformed percent-encoded address is 400, not 500', async ({ request }) => {
  for (const p of ['/tr/privacy/%E0%A4%A', '/en/%E0%A4%A', '/tr/guides/%ZZ']) {
    const r = await request.get(p, { maxRedirects: 0 });
    expect(r.status(), p).toBe(400);
  }
});
