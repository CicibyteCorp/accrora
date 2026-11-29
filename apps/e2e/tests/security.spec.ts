// Hesap güvenliği ve yayın başlıkları (masaüstü ve mobil):
//  - sıkı, nonce'lu CSP altında Next.js satır içi betikleri çalışır (sayfa etkileşimli, CSP ihlali yok) — K73
//  - spam klasörü notu (kayıt, parola sıfırlama) TR/EN
//  - 2FA aç (QR, yedek kodlar) → ikinci cihazda kodla giriş → oturum listesi → diğerlerini kapat → parola değiştir → 2FA kapat — K75
// E-postalar yalnız test dosya kutusundan okunur (K44/K49); gerçek e-posta gönderilmez.
import { expect, test, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const PASSWORD = 'security spec password 2026';
const NEW_PASSWORD = 'security spec new password 2026';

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

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of input.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function totp(secret: string): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
  const h = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = h[h.length - 1]! & 0x0f;
  return ((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

/** Sayfadaki CSP ihlallerini toplar (tarayıcı olayı ve konsol iletisi). */
function watchCsp(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to (execute|load|apply)/i.test(m.text())) violations.push(m.text()); });
  page.on('pageerror', (e) => violations.push(`pageerror: ${e.message}`));
  return violations;
}

test('strict nonce CSP: headers are set and Next.js scripts still run', async ({ page }) => {
  const violations = watchCsp(page);
  const response = await page.goto('/en/sign-in');
  const csp = response!.headers()['content-security-policy'] ?? '';
  expect(csp).toMatch(/script-src [^;]*'nonce-[A-Za-z0-9+/=]+'/);
  expect(csp).toContain("'strict-dynamic'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  expect(response!.headers()['x-frame-options']).toBe('DENY');
  expect(response!.headers()['x-content-type-options']).toBe('nosniff');
  // Her <script> etiketi nonce taşır (tarayıcı değeri gizler, özniteliğin varlığı görünür).
  const unsigned = await page.evaluate(() => [...document.querySelectorAll('script')].filter((s) => !s.hasAttribute('nonce')).length);
  expect(unsigned).toBe(0);
  // Uygulama etkileşimli: istemci tarafı gezinme Next.js betikleriyle çalışır.
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await expect(page).toHaveURL(/\/en\/forgot-password$/);
  await expect(page.getByRole('button', { name: 'Send reset link' })).toBeVisible();
  // İki farklı yanıtın nonce'u farklıdır.
  const again = await page.request.get('/en/sign-in');
  expect(again.headers()['content-security-policy']).not.toBe(csp);
  const api = await page.request.get('/api/v1/health');
  expect(api.headers()['content-security-policy']).toContain("default-src 'none'");
  expect(violations).toEqual([]);
});

test('spam folder note after sign-up and password reset (EN and TR)', async ({ page }, info) => {
  const email = `spam-${info.project.name}-${Date.now()}@example.test`;
  await page.goto('/en/sign-up');
  await page.getByLabel('Full name').fill('Spam Note');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText(/check your spam/i).first()).toBeVisible();
  await page.goto('/tr/forgot-password');
  await page.getByLabel('E-posta').fill(email);
  await page.getByRole('button', { name: 'Sıfırlama bağlantısı gönder' }).click();
  await expect(page.getByText(/spam|istenmeyen/i).first()).toBeVisible();
});

test('two-factor on, second device, sessions, change password, two-factor off', async ({ page, browser }, info) => {
  const violations = watchCsp(page);
  const email = `sec-${info.project.name}-${Date.now()}@example.test`;
  await page.goto('/en/sign-up');
  await page.getByLabel('Full name').fill('Secure Person');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.goto(await verificationLink(email));
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Verify email' }).click();
  await expect(page).toHaveURL(/\/en\/sign-in\?verified=1/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/en\/organizations/);

  await page.goto('/en/account/security');
  const tfa = page.getByRole('region', { name: 'Two-factor authentication' });
  await expect(tfa.getByText('Two-factor authentication is off.')).toBeVisible();
  await tfa.getByLabel('Current password').fill(PASSWORD);
  await tfa.getByRole('button', { name: 'Turn on two-factor authentication' }).click();
  await expect(tfa.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible();
  const secret = (await tfa.getByTestId('totp-secret').innerText()).replace(/\s+/g, '');
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
  await expect(tfa.getByTestId('backup-codes').getByRole('listitem')).toHaveCount(10);
  await tfa.getByLabel('Code from the app').fill(totp(secret));
  await tfa.getByRole('button', { name: 'Confirm' }).click();
  await expect(tfa.getByText('Two-factor authentication is on.')).toBeVisible();

  // İkinci cihaz: parola + kod.
  const phone = await browser.newContext({
    baseURL: info.project.use.baseURL ?? 'http://127.0.0.1:8060',
    ...(info.project.use.extraHTTPHeaders ? { extraHTTPHeaders: info.project.use.extraHTTPHeaders } : {}),
  });
  const phonePage = await phone.newPage();
  await phonePage.goto('/en/sign-in');
  await phonePage.getByLabel('Email').fill(email);
  await phonePage.getByLabel('Password').fill(PASSWORD);
  await phonePage.getByRole('button', { name: 'Sign in' }).click();
  await phonePage.getByLabel('6-digit code from your authenticator app').fill(totp(secret));
  await phonePage.getByRole('button', { name: 'Verify' }).click();
  await expect(phonePage).toHaveURL(/\/en\/organizations/);

  // Oturumlar: iki oturum, bu cihaz işaretli; diğerlerini kapat.
  await page.reload();
  const sessions = page.getByRole('region', { name: 'Sessions' });
  await expect(sessions.getByRole('listitem')).toHaveCount(2);
  await expect(sessions.getByText('This device')).toHaveCount(1);
  await sessions.getByRole('button', { name: 'Sign out all other sessions' }).click();
  await expect(sessions.getByRole('listitem')).toHaveCount(1);
  const me = await phone.request.get('/api/v1/me');
  expect(me.status()).toBe(401);
  await phone.close();

  // Parola değiştir.
  const pw = page.getByRole('region', { name: 'Change password' });
  await pw.getByLabel('Current password').fill(PASSWORD);
  await pw.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
  await pw.getByLabel('New password (again)').fill(NEW_PASSWORD);
  await pw.getByRole('button', { name: 'Change password' }).click();
  await expect(pw.getByRole('status')).toContainText('Your password was changed');

  // 2FA kapat (yeni parolayla).
  await tfa.getByLabel('Current password').fill(NEW_PASSWORD);
  await tfa.getByRole('button', { name: 'Turn off two-factor authentication' }).click();
  await expect(tfa.getByText('Two-factor authentication is off.')).toBeVisible();
  expect(violations).toEqual([]);
});
