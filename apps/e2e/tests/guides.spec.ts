// Rehberler (DECISIONS K141–K146), masaüstü ve mobil:
//  - rehber dizini ve her rehber TR ve EN'de açılır (h1), CSP ihlali yok, 375 px'te yatay kaydırma yok
//  - axe-core (WCAG 2.0/2.1 A ve AA): dizin ve her rehber, iki dilde, 0 ihlal
//  - "Bildir" bağlantısı düzeltme türünde, guide:<kimlik> referanslı yeni talep formunu açar (giriş yapmış kullanıcı)
//  - giriş yapmış kullanıcının yan menüsünde "Yardım" bölümü: rehberler, destek talebi, web sitesi (TR ve EN)
//  - ekran görüntüleri: dizin ve bir rehber, TR masaüstü ve EN mobil
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'guides spec password 2026';
const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const GUIDES = [
  'getting-started', 'chart-of-accounts', 'journal-approval', 'period-lock', 'contacts', 'income-expenses',
  'invoices-payments', 'reports-csv', 'data-export', 'import', 'team-roles', 'security-2fa', 'support-tickets',
];
const HELP = {
  tr: { section: 'Yardım', guides: 'Rehberler', request: 'Destek talebi', website: 'Web sitesi', menu: 'Menü' },
  en: { section: 'Help', guides: 'Guides', request: 'Support request', website: 'Website', menu: 'Menu' },
} as const;

// Kayıt ve giriş sınırları (K71) diğer spec dosyalarıyla paylaşılmasın: bu dosyanın ayrı istemci adresi.
test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.42' : '198.51.100.41' });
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

async function register(page: Page, email: string) {
  const api = page.request;
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name: 'Guide Reader' } })).ok()).toBe(true);
  const link = new URL(await verificationLink(email));
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
}

test('guide index and every guide open in TR and EN: CSP holds, axe 0, no horizontal scroll at 375 px', async ({ page }, info) => {
  test.setTimeout(240_000);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
  const violations = watchCsp(page);
  const found: string[] = [];
  await mkdir(shots, { recursive: true });
  for (const locale of ['tr', 'en'] as const) {
    await page.goto(`/${locale}/guides`);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('[data-guide]')).toHaveCount(GUIDES.length);
    expect(await page.locator('[data-guide]').evaluateAll((els) => els.map((e) => e.getAttribute('data-guide')))).toEqual(GUIDES);
    await noOverflow(page);
    await axe(page, found);
    const shotIndex = (locale === 'tr' && info.project.name === 'desktop') || (locale === 'en' && info.project.name === 'mobile');
    if (shotIndex) await page.screenshot({ path: join(shots, `guides-index-${locale}-${info.project.name}.png`), fullPage: true });
    for (const id of GUIDES) {
      const r = await page.goto(`/${locale}/guides/${id}`);
      expect(r?.status(), `${locale}/${id}`).toBe(200);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const report = page.locator('[data-guide-report]');
      await expect(report).toHaveAttribute('href', `/${locale}/support/new?type=correction&ref=guide%3A${id}`);
      // Degrade zeminde axe karşıtlığı ölçemez: düğme yazısı açık renk belirteci (#fff) olmalı, bağlantı rengine dönmemeli.
      await expect(report).toHaveCSS('color', 'rgb(255, 255, 255)');
      await noOverflow(page);
      await axe(page, found);
      if (shotIndex && id === 'journal-approval') await page.screenshot({ path: join(shots, `guide-${id}-${locale}-${info.project.name}.png`), fullPage: true });
    }
  }
  // Site menüsünden rehberlere.
  await page.goto('/tr');
  if (info.project.name === 'desktop') {
    await page.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: 'Rehberler' }).click();
    await expect(page).toHaveURL(/\/tr\/guides$/);
  }
  expect(found, found.join('\n')).toEqual([]);
  expect(violations, violations.join('\n')).toEqual([]);
});

test('signed-in users see the Help menu (TR and EN); the report link pre-fills a correction with the guide', async ({ page }, info) => {
  test.setTimeout(180_000);
  const violations = watchCsp(page);
  await register(page, `guides-${info.project.name}-${Date.now()}@example.test`);
  for (const locale of ['tr', 'en'] as const) {
    const h = HELP[locale];
    await page.goto(`/${locale}/organizations`);
    if (info.project.name === 'mobile') await page.getByRole('button', { name: new RegExp(h.menu) }).click();
    const nav = page.getByRole('navigation', { name: locale === 'tr' ? 'Uygulama menüsü' : 'App menu' });
    const help = nav.getByRole('list', { name: h.section });
    await expect(help.getByRole('link', { name: h.guides })).toHaveAttribute('href', `/${locale}/guides`);
    await expect(help.getByRole('link', { name: h.request })).toHaveAttribute('href', `/${locale}/support/new`);
    await expect(help.getByRole('link', { name: h.website })).toHaveAttribute('href', `/${locale}`);
    await expect(help.getByRole('link', { name: h.guides })).toBeVisible();
    await noOverflow(page);
  }
  await page.goto('/en/guides/import');
  await page.locator('[data-guide-report]').click();
  await expect(page).toHaveURL(/\/en\/support\/new\?type=correction&ref=guide%3Aimport$/);
  await expect(page.locator('select[name="type"]')).toHaveValue('correction');
  await expect(page.getByText('guide:import')).toBeVisible();
  expect(violations, violations.join('\n')).toEqual([]);
});
