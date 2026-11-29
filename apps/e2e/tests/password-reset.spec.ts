// Parola sıfırlama ve doğrulama e-postasını yeniden gönderme (İngilizce ekranlar; masaüstü ve mobil).
// E-postalar yalnız test dosya kutusundan okunur (K44/K49); gerçek e-posta gönderilmez.
import { expect, test } from '@playwright/test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const OLD_PASSWORD = 'the first password 2026';
const NEW_PASSWORD = 'the second password 2026';

/** Adrese gelen ve deseni taşıyan e-postalardaki bağlantılar (en yenisi sonda). */
async function links(email: string, pattern: RegExp, atLeast = 1): Promise<string[]> {
  for (let i = 0; i < 50; i++) {
    const found: string[] = [];
    for (const f of (await readdir(outbox).catch(() => [])).sort()) {
      const mail = JSON.parse(await readFile(join(outbox, f), 'utf8')) as { to: string; text: string; html?: string };
      if (mail.to !== email) continue;
      const link = mail.text.match(/https?:\/\/\S+/g)?.find((l) => pattern.test(l));
      if (link) {
        expect(mail.html, 'every mail has an HTML part').toBeTruthy();
        found.push(link);
      }
    }
    if (found.length >= atLeast) return found;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no mail for ${email} matching ${pattern}`);
}

test('resend verification, forgot password, set a new password, sign in with it', async ({ page }, info) => {
  const email = `reset-${info.project.name}-${Date.now()}@example.test`;

  await page.goto('/en/sign-up');
  await page.getByLabel('Full name').fill('Reset Person');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(OLD_PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('status').first()).toContainText(email);

  // Doğrulama e-postası yeniden gönderilebilir.
  await page.getByRole('button', { name: 'Resend verification email' }).click();
  await expect(page.getByText('If the address still needs verification, a new link was sent.')).toBeVisible();
  const verify = await links(email, /verify-email/, 2);
  await page.goto(verify.at(-1)!);
  await page.getByLabel('Password', { exact: true }).fill(OLD_PASSWORD);
  await page.getByRole('button', { name: 'Verify email' }).click();
  await expect(page).toHaveURL(/\/en\/sign-in\?verified=1/);

  // Parolamı unuttum
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await expect(page).toHaveURL(/\/en\/forgot-password$/);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('status')).toContainText(`If an account exists for ${email}`);

  const [reset] = await links(email, /reset-password#token=/);
  expect(new URL(reset!).search, 'the token is not in the query string').toBe('');
  await page.goto(reset!);
  await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('New password (again)').fill(`${NEW_PASSWORD}x`);
  await page.getByRole('button', { name: 'Save new password' }).click();
  // Next.js'in rota duyurucusu da role=alert taşır: uyarı metniyle seçilir.
  await expect(page.getByRole('alert').filter({ hasText: 'The passwords do not match.' })).toBeVisible();
  await page.getByLabel('New password (again)').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByRole('status')).toContainText('Your password was changed');

  // Aynı bağlantı ikinci kez işe yaramaz.
  await page.goto('/en/sign-in');
  await page.goto(reset!);
  await page.getByLabel('New password', { exact: true }).fill('a third password 2026');
  await page.getByLabel('New password (again)').fill('a third password 2026');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'This link is invalid or has expired.' })).toBeVisible();

  // Yeni parolayla giriş
  await page.goto('/en/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).last().click();
  await expect(page).toHaveURL(/\/en\/organizations$/);
});
