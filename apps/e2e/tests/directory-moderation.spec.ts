// Rehber denetimi (DECISIONS K164–K167), masaüstü ve mobil. scripts/e2e/run.sh yönetici (dadmin-<proje>) ve profil sahibi
// (downer-<proje>, muhasebeci türü) hesaplarını sabit kimlikle önceden açar (e-posta gönderilmez).
//  1. sahip profilini yayımlar ve "Bildir" ile directory:<kimlik> referanslı düzeltme talebi açar
//  2. yönetici (2FA'lı giriş) talepten profile geçer, gerekçeyle "Yayından kaldır + kilitle"
//  3. profil herkese açık listede yok; sahip profil sayfasında "Kilitlendi" durumunu görür, yeniden yayımlayamaz
//  4. yönetici gerekçeyle kilidi açar; sahip yeniden yayımlayabilir
//  axe 0, 375 px'te yatay kaydırma yok, CSP ihlali yok.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { freshTotp } from './helpers/totp.ts';

const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const ADMIN_PASSWORD = 'platform admin password 2026';
const OWNER_PASSWORD = 'accountants spec password 2026';

function watchCsp(page: Page): string[] {
  const v: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to (execute|load|apply)/i.test(m.text())) v.push(m.text()); });
  page.on('pageerror', (e) => v.push(`pageerror: ${e.message}`));
  return v;
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), page.url()).toBeLessThanOrEqual(0);
}
async function axe(page: Page, found: string[]) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  for (const v of r.violations) found.push(`${page.url()}: ${v.id} ×${v.nodes.length}`);
}

async function context(browser: Browser, ip: string, mobile: boolean) {
  return browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': ip }, ...(mobile ? { viewport: { width: 375, height: 812 } } : {}) });
}

async function admin(browser: Browser, project: string, mobile: boolean): Promise<Page> {
  const ctx = await context(browser, mobile ? '198.51.100.122' : '198.51.100.121', mobile);
  const page = await ctx.newPage();
  const email = `dadmin-${project}@example.test`;
  expect((await page.request.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: ADMIN_PASSWORD } })).ok()).toBe(true);
  const enable = await page.request.post('/api/auth/two-factor/enable', { headers: { origin: BASE }, data: { password: ADMIN_PASSWORD } });
  expect(enable.ok()).toBe(true);
  const secret = new URL((await enable.json()).totpURI).searchParams.get('secret')!;
  expect((await page.request.post('/api/auth/two-factor/verify-totp', { headers: { origin: BASE }, data: { code: await freshTotp(secret, -1) } })).ok()).toBe(true);
  await ctx.clearCookies();
  const first = await page.request.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: ADMIN_PASSWORD } });
  expect((await first.json()).twoFactorRedirect).toBe(true);
  expect((await page.request.post('/api/auth/two-factor/verify-totp', { headers: { origin: BASE }, data: { code: await freshTotp(secret) } })).ok()).toBe(true);
  return page;
}

test('admin unpublishes and locks a reported directory profile; the owner sees the lock; unlock restores publishing', async ({ browser }, info) => {
  test.setTimeout(180_000);
  const project = info.project.name;
  const mobile = project === 'mobile';
  const l = mobile ? 'en' : 'tr';
  const found: string[] = [];

  // 1. Sahip
  const octx = await context(browser, mobile ? '198.51.100.124' : '198.51.100.123', mobile);
  const owner = await octx.newPage();
  const ov = watchCsp(owner);
  expect((await owner.request.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email: `downer-${project}@example.test`, password: OWNER_PASSWORD } })).ok()).toBe(true);
  const name = `Sahte ${project}-${Date.now()}`;
  const saved = await owner.request.put('/api/v1/directory/me', { headers: { origin: BASE }, data: { kind: 'accountant', displayName: name, country: 'TR', city: 'Bursa', languages: ['tr'], email: 'fake@example.test' } });
  expect(saved.ok()).toBe(true);
  const profileId = (await saved.json()).id as string;
  expect((await owner.request.post('/api/v1/directory/me/publish', { headers: { origin: BASE }, data: {} })).ok()).toBe(true);
  const ticket = await owner.request.post('/api/v1/support/tickets', { headers: { origin: BASE }, data: { type: 'correction', title: 'Impersonation', description: 'This profile is not me.', ref: `directory:${profileId}` } });
  expect(ticket.status()).toBe(201);
  const ticketId = (await ticket.json()).id as string;

  // 2. Yönetici: talepten profile, gerekçeyle kilit
  const a = await admin(browser, project, mobile);
  const av = watchCsp(a);
  await a.goto(`/${l}/platform/support/${ticketId}`);
  await a.locator('[data-directory-admin-link]').click();
  await expect(a).toHaveURL(new RegExp(`/${l}/platform/directory/${profileId}$`));
  await expect(a.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(a.locator('[data-directory-admin-status]')).toHaveAttribute('data-directory-admin-status', 'published');
  await noOverflow(a);
  await axe(a, found);
  await a.locator('form[data-directory-lock] textarea[name="reason"]').fill('Kimliğe bürünme bildirimi');
  await a.locator('form[data-directory-lock] button[type="submit"]').click();
  await expect(a.locator('[data-directory-admin-status]')).toHaveAttribute('data-directory-admin-status', 'locked');
  await axe(a, found);

  // 3. Liste ve sahip
  const list = await (await owner.request.get(`/api/v1/directory`)).json() as { items: { id: string }[] };
  expect(list.items.some((e) => e.id === profileId)).toBe(false);
  await owner.goto(`/${l}/account/profile`);
  const locked = owner.locator('[data-directory-locked]');
  await expect(locked).toContainText(l === 'tr' ? 'Kilitlendi: destek ekibi yayından kaldırdı' : 'Locked by support');
  await expect(locked.getByRole('link')).toHaveAttribute('href', new RegExp(`^/${l}/support/new`));
  await expect(owner.locator('[data-directory-publish]')).toHaveCount(0);
  await expect(owner.getByText('Kimliğe bürünme')).toHaveCount(0);
  await noOverflow(owner);
  await axe(owner, found);
  expect((await owner.request.post('/api/v1/directory/me/publish', { headers: { origin: BASE }, data: {} })).status()).toBe(409);

  // 4. Kilidi aç
  await a.locator('form[data-directory-unlock] textarea[name="reason"]').fill('Kimlik doğrulandı');
  await a.locator('form[data-directory-unlock] button[type="submit"]').click();
  await expect(a.locator('[data-directory-admin-status]')).toHaveAttribute('data-directory-admin-status', 'hidden');
  await owner.reload();
  await expect(owner.locator('[data-directory-locked]')).toHaveCount(0);
  await owner.locator('[data-directory-publish]').click();
  await expect(owner.locator('[data-directory-status="published"]')).toBeVisible();

  expect(found, found.join('\n')).toEqual([]);
  expect([...ov, ...av], [...ov, ...av].join('\n')).toEqual([]);
  await a.context().close();
  await octx.close();
});
