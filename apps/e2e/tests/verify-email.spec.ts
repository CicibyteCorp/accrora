// Doğrulama sayfası kayıtta seçilen parolayı ister (K114): bağlantı tek başına doğrulamaz. Masaüstünde TR,
// mobilde EN. CSP ihlali yok, axe (WCAG 2.1 A/AA) ihlali yok; ekran görüntüleri E2E_SHOTS_DIR altına.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const PASSWORD = 'verify page password 2026';

// Kendi istemci adresi: başka dosyaların giriş/kayıt kovalarıyla paylaşılmaz.
test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.72' : '198.51.100.71' });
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

function watchCsp(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to (execute|load|apply)/i.test(m.text())) violations.push(m.text()); });
  page.on('pageerror', (e) => violations.push(`pageerror: ${e.message}`));
  return violations;
}

const TEXT = {
  tr: { password: 'Parola', submit: 'E-postayı doğrula', wrong: /parola yanlış/i, done: /doğrulandı/i, forgot: 'Parolanızı mı unuttunuz?' },
  en: { password: 'Password', submit: 'Verify email', wrong: /password is incorrect/i, done: /verified/i, forgot: 'Forgot your password?' },
} as const;

test('the verification link opens a password page; only the sign-up password verifies', async ({ page }, info) => {
  const locale = info.project.name === 'mobile' ? 'en' : 'tr';
  const x = TEXT[locale];
  const email = `verify-page-${info.project.name}-${Date.now()}@e2e.test`;
  const violations = watchCsp(page);
  expect((await page.request.post('/api/auth/sign-up/email', {
    headers: { origin: BASE, 'accept-language': locale }, data: { email, password: PASSWORD, name: 'Verify Page' },
  })).ok()).toBe(true);
  const link = await verificationLink(email);
  expect(new URL(link).pathname).toBe(`/${locale}/verify-email`);
  expect(new URL(link).search).toBe('');

  await page.goto(link);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/${locale}/verify-email$`), { timeout: 5000 });
  await expect(page.getByRole('link', { name: x.forgot })).toBeVisible();
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: join(shots, `verify-email-${locale}-${info.project.name}.png`), fullPage: true });

  // Yanlış parola doğrulamaz.
  await page.getByLabel(x.password, { exact: true }).fill('not my password at all 1');
  await page.getByRole('button', { name: x.submit }).click();
  await expect(page.locator('p.error[role=alert]')).toContainText(x.wrong);
  const blocked = await page.request.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } });
  expect(blocked.status(), 'still unverified').toBe(403);

  // Doğru parola doğrular; oturum açılmaz, giriş sayfasına gider.
  await page.getByLabel(x.password, { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: x.submit }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in\\?verified=1`));
  await expect(page.getByRole('status').first()).toContainText(x.done);
  expect((await page.request.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).status()).toBe(200);
  expect(violations).toEqual([]);
});

test.describe('accessibility', () => {
  test.use({ bypassCSP: true });
  test('verify-email page (TR and EN, light and dark): no axe violations', async ({ page }) => {
    const found: string[] = [];
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const locale of ['tr', 'en']) {
        await page.goto(`/${locale}/verify-email#token=placeholder.token.value`);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
        for (const v of result.violations) found.push(`${locale} ${scheme}: ${v.id} (${v.impact}) ×${v.nodes.length}`);
      }
    }
    console.log(`axe verify-email: ${found.length} violations`);
    expect(found).toEqual([]);
  });
});
