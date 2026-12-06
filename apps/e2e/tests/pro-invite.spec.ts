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
const FAKE = process.env.E2E_FAKE_OIDC ?? 'http://127.0.0.1:3399';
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

async function signUpVerified(page: Page, email: string, name: string, signIn = true) {
  const api = page.request;
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name } })).ok()).toBe(true);
  const link = new URL(await mailLink(email, /https?:\/\/\S+verify-email\S+/));
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  if (signIn) expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
}

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.map((v) => `${label}: ${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
const noHScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll').toBe(true);
const tokenOf = (link: URL) => link.searchParams.get('token') ?? new URLSearchParams(link.hash.slice(1)).get('token')!;
const shoot = (locale: string, project: string) => (locale === 'tr' && project === 'desktop') || (locale === 'en' && project === 'mobile');
async function shot(page: Page, name: string, locale: string, project: string) {
  if (!shoot(locale, project)) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: join(shots, `pro-invite-${name}-${locale}-${project}.png`), fullPage: true });
}

const T = {
  tr: { accept: 'Daveti kabul et', signIn: 'Giriş yap', signUp: 'Hesap oluştur', role: 'Muhasebeci', welcome: 'Hoş geldin', email: 'E-posta', password: 'Parola' },
  en: { accept: 'Accept invitation', signIn: 'Sign in', signUp: 'Create an account', role: 'Accountant', welcome: 'Welcome', email: 'Email', password: 'Password' },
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
    // E-postadaki bağlantı belirteci parçada taşır (sunucuya gitmez); eski ?token= bağlantıları 303 ile parçaya taşınır.
    expect(link.search).toBe('');
    const token = tokenOf(link);
    const path = `/${locale}/invitations/accept?token=${encodeURIComponent(token)}`;
    const hashPath = `/${locale}/invitations/accept#token=${encodeURIComponent(token)}`;
    // Belirteç sayfanın HTML'inde (bağlantılar dahil) hiçbir durumda yok.
    const noToken = async (p: Page) => expect(await p.content()).not.toContain(token);
    // Geri çekilmiş davet: ayrı bir davet, gönderen geri alır.
    const revokedEmail = `revoked-${stamp}@example.test`;
    expect((await page.request.post(`/api/v1/organizations/${org}/invitations`, { headers: { origin: BASE }, data: { email: revokedEmail, role: 'viewer' } })).status()).toBe(201);
    const revokedToken = tokenOf(new URL(await mailLink(revokedEmail, /https?:\/\/\S+invitations\/accept\S+/)));
    const pendingList = (await (await page.request.get(`/api/v1/organizations/${org}/invitations`)).json()) as { id: string; email: string }[];
    const revokedId = pendingList.find((i) => i.email === revokedEmail)!.id;
    expect((await page.request.delete(`/api/v1/organizations/${org}/invitations/${revokedId}`, { headers: { origin: BASE } })).status()).toBe(200);

    // 1) Oturumsuz: marka kartı, giriş/kayıt yönlendirmesi; Referer yok; belirteç adres çubuğundan silinir.
    await page.context().clearCookies();
    const response = await page.goto(path);
    expect(response?.headers()['referrer-policy']).toBe('no-referrer');
    expect(await response!.text(), 'token not in the server HTML').not.toContain(token);
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
    const card = page.locator('[data-testid="invite-card"]');
    await expect(card).toBeVisible();
    await expect(card.locator('[data-invite-state="pending"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('CiciByte Technology');
    await expect(card).toContainText('Mikail Founder');
    await expect(card).toContainText(T[locale].role);
    await expect(card.locator('.za-avatar img')).toBeVisible();
    await expect(card.locator('.button.primary')).toHaveCount(1);
    await expect(card.getByRole('link', { name: T[locale].signIn })).toHaveAttribute('href', `/${locale}/sign-in?next=${encodeURIComponent(`/${locale}/invitations/accept`)}`);
    await expect(card.getByRole('link', { name: T[locale].signUp })).toBeVisible();
    await expect.poll(() => page.url()).not.toContain(token);
    await noToken(page);
    // Tam sayfa yenileme: belirteç sunucu tarafındaki bekleyen davet çerezinde, sayfa aynı daveti gösterir.
    const sent: string[] = [];
    page.on('request', (r) => { if (r.url().includes(token)) sent.push(r.url()); });
    await page.reload();
    await expect(card.locator('[data-invite-state="pending"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('CiciByte Technology');
    // Yeni biçim (#token=): belirteç hiçbir istek adresinde sunucuya gitmez.
    await page.goto(hashPath);
    await expect(card.locator('[data-invite-state="pending"]')).toBeVisible();
    await expect.poll(() => page.url()).not.toContain(token);
    expect(sent).toEqual([]);
    await noToken(page);
    await noHScroll(page);
    await axe(page, `${locale} invite signed out`);
    await shot(page, 'signed-out', locale, info.project.name);

    // 2) Yanlış hesap: başka bir kullanıcıyla.
    await signUpVerified(page, `other-${stamp}@example.test`, 'Someone Else');
    await page.goto(path);
    await expect(card.locator('[data-invite-state="wrong-account"]')).toBeVisible();
    await expect(card.locator('.button.primary')).toHaveCount(1);
    await noToken(page);
    await noHScroll(page);
    await axe(page, `${locale} invite wrong account`);
    await shot(page, 'wrong-account', locale, info.project.name);

    // 3) Geçersiz / süresi dolmuş bağlantı.
    await page.goto(`/${locale}/invitations/accept?token=${'x'.repeat(43)}`);
    await expect(card.locator('[data-invite-state="invalid"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await axe(page, `${locale} invite invalid`);
    await shot(page, 'invalid', locale, info.project.name);

    // 3b) Geri çekilmiş davet (gerçek), süresi dolmuş davet (önizleme yanıtı taklit edilir: e2e veritabanına yazmaz).
    await page.goto(`/${locale}/invitations/accept?token=${encodeURIComponent(revokedToken)}`);
    await expect(card.locator('[data-invite-state="revoked"]')).toBeVisible();
    expect(await page.content()).not.toContain(revokedToken);
    await noHScroll(page);
    await axe(page, `${locale} invite revoked`);
    await shot(page, 'revoked', locale, info.project.name);
    await page.route(/\/api\/v1\/invitations\/(hold|preview)$/, (route) => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ status: 'expired', organization: null, inviterName: null, role: null, expiresAt: null, account: { signedIn: true, emailMatches: false, member: false } }) }));
    await page.goto(path);
    await expect(card.locator('[data-invite-state="expired"]')).toBeVisible();
    await noHScroll(page);
    await axe(page, `${locale} invite expired`);
    await shot(page, 'expired', locale, info.project.name);
    await page.unroute(/\/api\/v1\/invitations\/(hold|preview)$/);

    // 4) Doğru hesap: tek düğmeyle kabul, o şirketin genel bakışında hoş geldin kartı.
    const ctx = await browser.newContext({ viewport: page.viewportSize() ?? null, extraHTTPHeaders: { 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.98' : '198.51.100.97' } });
    const p2 = await ctx.newPage();
    await signUpVerified(p2, invitee, 'Ada Accountant', false);
    await p2.goto(path);
    const card2 = p2.locator('[data-testid="invite-card"]');
    await expect(card2.locator('[data-invite-state="pending"]')).toBeVisible();
    // Giriş sayfasına gidip giriş yapınca davet sayfasına dönülür (belirteç adreste taşınmaz).
    await card2.getByRole('link', { name: T[locale].signIn }).click();
    await p2.waitForURL(new RegExp(`/${locale}/sign-in`));
    await p2.getByLabel(T[locale].email).fill(invitee);
    await p2.getByLabel(T[locale].password).fill(PASSWORD);
    await p2.getByRole('button', { name: T[locale].signIn }).last().click();
    await p2.waitForURL(new RegExp(`/${locale}/invitations/accept$`));
    await expect(card2.locator('.button.primary')).toHaveCount(1);
    await card2.getByRole('button', { name: T[locale].accept }).click();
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
    await noToken(p2);
    await axe(p2, `${locale} invite accepted`);
    await shot(p2, 'accepted', locale, info.project.name);
    await ctx.close();
  });
}

// Yeni davetli, e-postayı yeniden açmadan: (i) e-posta ile kayıt + doğrulama (bağlantı yeni sekmede), (ii) Google.
// Belirteç ilk değişimden sonra yalnız HttpOnly bekleyen davet çerezinde; hiçbir istek adresinde ve HTML'de yok.
async function setupInvite(browser: import('@playwright/test').Browser, ip: string, stamp: string, invitee: string, locale: 'tr' | 'en') {
  // Davet eden ayrı bağlamda ve ayrı IP'de (Better Auth'un kısa pencereli kayıt sınırı proje IP'sini doldurmasın).
  const inviterCtx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': ip } });
  const page = await inviterCtx.newPage();
  await signUpVerified(page, `inviter2-${stamp}@example.test`, 'Mikail Founder');
  const org = (await (await page.request.post('/api/v1/organizations', { headers: { origin: BASE }, data: { displayName: 'Davet Akışı A.Ş.', baseCurrency: 'TRY', locale, timezone: 'Europe/Istanbul' } })).json()).id as string;
  expect((await page.request.post(`/api/v1/organizations/${org}/invitations`, { headers: { origin: BASE }, data: { email: invitee, role: 'accountant' } })).status()).toBe(201);
  const link = new URL(await mailLink(invitee, /https?:\/\/\S+invitations\/accept\S+/));
  await inviterCtx.close();
  return { org, token: tokenOf(link), href: `${link.pathname}${link.hash}` };
}

function tokenWatch(ctx: import('@playwright/test').BrowserContext, token: string) {
  const leaks: string[] = [];
  ctx.on('request', (r) => {
    const referer = r.headers()['referer'] ?? '';
    // Belirteç yalnız ilk değişimde (POST /hold gövdesi) gider; adreste, Referer'da veya başka bir gövdede yok.
    if (r.url().includes(token) || referer.includes(token) || ((r.postData() ?? '').includes(token) && !r.url().endsWith('/api/v1/invitations/hold'))) leaks.push(r.url());
  });
  return leaks;
}

async function expectInviteCookie(ctx: import('@playwright/test').BrowserContext, present: boolean) {
  const c = (await ctx.cookies()).find((x) => x.name === 'accrora_invite');
  if (!present) return expect(c).toBeUndefined();
  expect(c, 'pending invitation cookie').toBeDefined();
  expect(c!.httpOnly).toBe(true);
  expect(c!.sameSite).toBe('Lax');
  expect(c!.path).toBe('/api/v1/invitations');
}

test('new invitee: email sign-up, verification in a new tab, accept without reopening the mail (tr)', async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  const stamp = `flow-i-${info.project.name}-${Date.now()}`;
  const invitee = `new-${stamp}@example.test`;
  const ip = info.project.name === 'mobile' ? '198.51.100.102' : '198.51.100.101';
  const { org, token, href } = await setupInvite(browser, info.project.name === 'mobile' ? '198.51.100.112' : '198.51.100.111', stamp, invitee, 'tr');
  const ctx = await browser.newContext({ viewport: page.viewportSize() ?? null, extraHTTPHeaders: { 'x-forwarded-for': ip } });
  const leaks = tokenWatch(ctx, token);
  const p = await ctx.newPage();
  await p.goto(href);
  const card = p.locator('[data-testid="invite-card"]');
  await expect(card.locator('[data-invite-state="pending"]')).toBeVisible();
  await expectInviteCookie(ctx, true);
  expect(await p.evaluate(() => document.cookie)).not.toContain('accrora_invite');
  await card.getByRole('link', { name: 'Hesap oluştur' }).click();
  await p.getByLabel('Ad soyad').fill('Yeni Davetli');
  await p.getByLabel('E-posta').fill(invitee);
  await p.getByLabel('Parola').fill(PASSWORD);
  await p.getByRole('button', { name: 'Hesap oluştur' }).click();
  await expect(p.getByRole('status')).toContainText(invitee);
  // Doğrulama bağlantısı yeni sekmede açılır; aynı tarayıcı, aynı çerez.
  const tab = await ctx.newPage();
  await tab.goto(await mailLink(invitee, /https?:\/\/\S+verify-email\S+/));
  await tab.getByLabel('Parola', { exact: true }).fill(PASSWORD);
  await tab.getByRole('button', { name: 'E-postayı doğrula' }).click();
  await expect(tab).toHaveURL(/\/tr\/sign-in\?verified=1/);
  await tab.getByLabel('E-posta').fill(invitee);
  await tab.getByLabel('Parola').fill(PASSWORD);
  await tab.getByRole('button', { name: 'Giriş yap' }).last().click();
  // Giriş sonrası liste sayfası bekleyen daveti bulur ve davet sayfasına götürür.
  await tab.waitForURL(/\/tr\/invitations\/accept$/);
  const card2 = tab.locator('[data-testid="invite-card"]');
  await card2.getByRole('button', { name: 'Daveti kabul et' }).click();
  await tab.waitForURL(new RegExp(`/tr/organizations/${org}(\\?|$)`));
  await expect(tab.locator('[data-testid="welcome"]')).toBeVisible();
  await expectInviteCookie(ctx, false);
  expect(leaks).toEqual([]);
  await ctx.close();
});

test('new invitee: Google sign-up returns to the invitation and accepts it; a wrong account cannot (en)', async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  const stamp = `flow-ii-${info.project.name}-${Date.now()}`;
  const invitee = `google-${stamp}@gmail.test`;
  const ip = info.project.name === 'mobile' ? '198.51.100.104' : '198.51.100.103';
  const { org, token, href } = await setupInvite(browser, info.project.name === 'mobile' ? '198.51.100.114' : '198.51.100.113', stamp, invitee, 'en');
  // Yanlış hesap: başka bir Google kimliği aynı bağlantıyı açar, kabul edemez.
  const wrongCtx = await browser.newContext({ viewport: page.viewportSize() ?? null, extraHTTPHeaders: { 'x-forwarded-for': `${ip.slice(0, -1)}9` } });
  const w = await wrongCtx.newPage();
  expect((await w.request.post(`${FAKE}/__next`, { data: { sub: `w${stamp}`, email_verified: true, email: `wrong-${stamp}@gmail.test`, name: 'Wrong Person' } })).ok()).toBe(true);
  await w.goto(href);
  await w.locator('[data-testid="invite-card"]').getByRole('link', { name: 'Sign in' }).click();
  await w.getByRole('button', { name: 'Continue with Google' }).click();
  await w.waitForURL(/\/en\/invitations\/accept$/);
  await expect(w.locator('[data-invite-state="wrong-account"]')).toBeVisible();
  expect((await w.request.post('/api/v1/invitations/accept', { headers: { origin: BASE }, data: {} })).ok()).toBe(false);
  await wrongCtx.close();

  const ctx = await browser.newContext({ viewport: page.viewportSize() ?? null, extraHTTPHeaders: { 'x-forwarded-for': ip } });
  const leaks = tokenWatch(ctx, token);
  const p = await ctx.newPage();
  expect((await p.request.post(`${FAKE}/__next`, { data: { sub: `r${stamp}`, email_verified: true, email: invitee, name: 'Google Invitee' } })).ok()).toBe(true);
  await p.goto(href);
  const card = p.locator('[data-testid="invite-card"]');
  await expect(card.locator('[data-invite-state="pending"]')).toBeVisible();
  await card.getByRole('link', { name: 'Create an account' }).click();
  await p.getByRole('button', { name: 'Continue with Google' }).click();
  await p.waitForURL(/\/en\/invitations\/accept$/);
  await card.getByRole('button', { name: 'Accept invitation' }).click();
  await p.waitForURL(new RegExp(`/en/organizations/${org}(\\?|$)`));
  await expect(p.locator('[data-testid="welcome"]')).toBeVisible();
  await expectInviteCookie(ctx, false);
  expect(leaks).toEqual([]);
  await ctx.close();
});
