// Davet kabul sayfası (K151), masaüstü ve mobil, TR ve EN: marka kartı (logo, şirket adı, davet eden, rol açıklaması,
// tek ana düğme), oturumsuz giriş/kayıt yönlendirmesi, yanlış hesap, geçersiz/süresi dolmuş ve kabul edilmiş durumları;
// kabulden sonra o şirketin genel bakışında "Hoş geldin / ilk adımlar" kartı. Sayfa Referrer-Policy: no-referrer;
// belirteç adres çubuğundan silinir. axe 0, 375 px'te yatay kaydırma yok, ekran görüntüleri.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'pro invite password 2026';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAOklEQVR42u3OMQ0AAAgDsB14xArycUE4mlRAU9OvREhISEhISEhISEhISEhISEhISEhISEhISEjozgKg52tq1F6H/gAAAABJRU5ErkJggg==', 'base64');

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.96' : '198.51.100.95' });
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

async function signUpVerified(page: Page, email: string, name: string) {
  const api = page.request;
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name } })).ok()).toBe(true);
  const link = new URL(await mailLink(email, /https?:\/\/\S+verify-email\S+/));
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
}

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.map((v) => `${label}: ${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
const noHScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);
const shoot = (locale: string, project: string) => (locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile');
async function shot(page: Page, name: string, locale: string, project: string) {
  if (!shoot(locale, project)) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: join(shots, `pro-invite-${name}-${locale}-${project}.png`), fullPage: true });
}

const T = {
  tr: { accept: 'Daveti kabul et', signIn: 'Giriş yap', signUp: 'Hesap oluştur', role: 'Muhasebeci', welcome: 'Hoş geldin' },
  en: { accept: 'Accept invitation', signIn: 'Sign in', signUp: 'Create an account', role: 'Accountant', welcome: 'Welcome' },
} as const;

for (const locale of ['tr', 'en'] as const) {
  test(`invitation accept page: branded card, every state, welcome on the company overview (${locale})`, async ({ page, browser }, info) => {
    test.setTimeout(180_000);
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const stamp = `${info.project.name}-${locale}-${Date.now()}`;
    await signUpVerified(page, `inviter-${stamp}@example.test`, 'Mikail Founder');
    const org = (await (await page.request.post('/api/v1/organizations', { headers: { origin: BASE }, data: { displayName: 'CiciByte Technology', baseCurrency: 'USD', locale, timezone: 'America/New_York' } })).json()).id as string;
    expect((await page.request.post(`/api/v1/organizations/${org}/logo`, { headers: { origin: BASE, 'content-type': 'application/octet-stream' }, data: PNG })).status()).toBe(201);
    const invitee = `invitee-${stamp}@example.test`;
    expect((await page.request.post(`/api/v1/organizations/${org}/invitations`, { headers: { origin: BASE }, data: { email: invitee, role: 'accountant' } })).status()).toBe(201);
    const link = new URL(await mailLink(invitee, /https?:\/\/\S+invitations\/accept\S+/));
    const token = link.searchParams.get('token')!;
    const path = `/${locale}/invitations/accept?token=${encodeURIComponent(token)}`;

    // 1) Oturumsuz: marka kartı, giriş/kayıt yönlendirmesi; Referer yok; belirteç adres çubuğundan silinir.
    await page.context().clearCookies();
    const response = await page.goto(path);
    expect(response?.headers()['referrer-policy']).toBe('no-referrer');
    const card = page.locator('[data-testid="invite-card"]');
    await expect(card).toBeVisible();
    await expect(card.locator('[data-invite-state="pending"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('CiciByte Technology');
    await expect(card).toContainText('Mikail Founder');
    await expect(card).toContainText(T[locale].role);
    await expect(card.locator('.za-avatar img')).toBeVisible();
    await expect(card.locator('.button.primary')).toHaveCount(1);
    await expect(card.getByRole('link', { name: T[locale].signIn })).toHaveAttribute('href', /next=/);
    await expect(card.getByRole('link', { name: T[locale].signUp })).toBeVisible();
    await expect.poll(() => page.url()).not.toContain(token);
    expect(await page.content()).not.toContain(token.slice(0, 16) + token.slice(16));
    await noHScroll(page);
    await axe(page, `${locale} invite signed out`);
    await shot(page, 'signed-out', locale, info.project.name);

    // 2) Yanlış hesap: başka bir kullanıcıyla.
    await signUpVerified(page, `other-${stamp}@example.test`, 'Someone Else');
    await page.goto(path);
    await expect(card.locator('[data-invite-state="wrong-account"]')).toBeVisible();
    await noHScroll(page);
    await axe(page, `${locale} invite wrong account`);
    await shot(page, 'wrong-account', locale, info.project.name);

    // 3) Geçersiz / süresi dolmuş bağlantı.
    await page.goto(`/${locale}/invitations/accept?token=${'x'.repeat(43)}`);
    await expect(card.locator('[data-invite-state="invalid"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await axe(page, `${locale} invite invalid`);
    await shot(page, 'invalid', locale, info.project.name);

    // 4) Doğru hesap: tek düğmeyle kabul, o şirketin genel bakışında hoş geldin kartı.
    const ctx = await browser.newContext({ viewport: page.viewportSize() ?? undefined, extraHTTPHeaders: { 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.98' : '198.51.100.97' } });
    const p2 = await ctx.newPage();
    await signUpVerified(p2, invitee, 'Ada Accountant');
    await p2.goto(path);
    await p2.locator('[data-testid="invite-card"]').getByRole('button', { name: T[locale].accept }).click();
    await p2.waitForURL(new RegExp(`/${locale}/organizations/${org}(\\?|$)`));
    const welcome = p2.locator('[data-testid="welcome"]');
    await expect(welcome).toBeVisible();
    await expect(welcome).toContainText(T[locale].welcome);
    await expect(welcome.locator('a').first()).toBeVisible();
    await noHScroll(p2);
    await axe(p2, `${locale} welcome`);
    await shot(p2, 'welcome', locale, info.project.name);
    // 5) Kabul edilmiş: durum ve şirkete bağlantı.
    await p2.goto(path);
    await expect(p2.locator('[data-invite-state="accepted"]')).toBeVisible();
    await expect(p2.locator('[data-invite-state="accepted"] a[href*="/organizations/"]')).toBeVisible();
    await axe(p2, `${locale} invite accepted`);
    await shot(p2, 'accepted', locale, info.project.name);
    await ctx.close();
  });
}
