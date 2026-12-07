// Tanıtım sitesi (DECISIONS K80–K84), masaüstü ve mobil:
//  - üst menü ve alt bilgiyle tüm sayfalar, dil değiştirme aynı sayfada kalır, ana sayfadan kayda gidiş,
//    kayıt ekranından koşullar ve gizlilik
//  - klavye: ilk sekme "içeriğe geç" bağlantısı, odak görünür; mobilde yatay taşma yok; CSP ihlali yok
//  - axe-core (WCAG 2.0/2.1 A ve AA): her tanıtım sayfası ve kayıt ekranı, iki dilde
//  - çerezler: girişten sonra yalnız zorunlu oturum çerezi (HttpOnly); giriş yapmış kullanıcı için menü çalışır
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const PASSWORD = 'site spec password 2026';
const PAGES = ['', 'features', 'about', 'contact', 'privacy', 'terms', 'cookies', 'account-deletion'] as const;

// Kayıt ve giriş sınırları (K71) diğer spec dosyalarıyla paylaşılmasın: bu dosyanın ayrı istemci adresi.
test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.32' : '198.51.100.31' });
  },
});

function watchCsp(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to (execute|load|apply)/i.test(m.text())) violations.push(m.text()); });
  page.on('pageerror', (e) => violations.push(`pageerror: ${e.message}`));
  return violations;
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `horizontal overflow on ${page.url()}`).toBeLessThanOrEqual(0);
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

test('marketing site: navigate every page, switch language in place, follow sign-up from home', async ({ page }) => {
  const violations = watchCsp(page);
  await page.goto('/tr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await noHorizontalScroll(page);

  const site = page.getByRole('navigation', { name: 'Site' });
  await site.getByRole('link', { name: 'Özellikler' }).click();
  await expect(page).toHaveURL(/\/tr\/features$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('[data-feature]')).toHaveCount(17);
  await noHorizontalScroll(page);
  await site.getByRole('link', { name: 'Hakkında' }).click();
  await expect(page).toHaveURL(/\/tr\/about$/);
  await site.getByRole('link', { name: 'İletişim' }).click();
  await expect(page).toHaveURL(/\/tr\/contact$/);
  await expect(page.getByRole('link', { name: 'info@cicibyte.com' }).first()).toHaveAttribute('href', 'mailto:info@cicibyte.com');
  await expect(page.locator('main form')).toHaveCount(0);

  const footer = page.getByRole('contentinfo');
  for (const [name, slug] of [['Gizlilik politikası', 'privacy'], ['Kullanım koşulları', 'terms'], ['Çerez bildirimi', 'cookies']] as const) {
    await footer.getByRole('link', { name }).click();
    await expect(page).toHaveURL(new RegExp(`/tr/${slug}$`));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await noHorizontalScroll(page);
  }

  // Dil değiştirme aynı sayfada kalır.
  await page.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL(/\/en\/cookies$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1, name: 'Cookie notice' })).toBeVisible();
  await page.getByRole('link', { name: 'Türkçe' }).click();
  await expect(page).toHaveURL(/\/tr\/cookies$/);

  // Ana sayfadan kayda; kayıt ekranı koşullara ve gizliliğe bağlanır.
  await page.goto('/en');
  await page.getByRole('main').getByRole('link', { name: 'Create an account' }).first().click();
  await expect(page).toHaveURL(/\/en\/sign-up$/);
  await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Terms of use' })).toHaveAttribute('href', '/en/terms');
  await expect(page.getByRole('main').getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/en/privacy');
  await page.getByRole('main').getByRole('link', { name: 'Terms of use' }).click();
  await expect(page).toHaveURL(/\/en\/terms$/);
  expect(violations).toEqual([]);
});

test('keyboard: the first tab stop skips to the content and focus is visible', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard navigation on desktop');
  await page.goto('/en/features');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  const outline = await skip.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).not.toBe('none');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main$/);
  // Sonraki sekme durakları üst menü bağlantılarıdır; her birinin odak çerçevesi görünür.
  await page.goto('/en');
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    const style = await page.evaluate(() => { const el = document.activeElement as HTMLElement; return getComputedStyle(el).outlineStyle; });
    expect(style).not.toBe('none');
  }
});

test.describe('accessibility (axe-core, WCAG 2.1 A/AA)', () => {
  // axe betiği sayfaya Playwright ile enjekte edilir; sayfanın kendi CSP'si başka testlerde denetlenir.
  test.use({ bypassCSP: true });
  test('marketing pages and sign-up have no axe violations', async ({ page }) => {
    const found: string[] = [];
    for (const locale of ['tr', 'en']) {
      for (const slug of [...PAGES, 'sign-up']) {
        await page.goto(`/${locale}${slug ? `/${slug}` : ''}`);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
        for (const v of result.violations) found.push(`${locale}/${slug}: ${v.id} (${v.impact}) ×${v.nodes.length} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
      }
    }
    console.log(`axe: ${found.length} violations`);
    for (const f of found) console.log(`axe violation ${f}`);
    expect(found).toEqual([]);
  });
});

// Üst menünün hesap bölümü oturuma göre (K85): oturum yokken yalnız giriş ve kayıt; oturum varken organizasyonlar,
// güvenlik ve çıkış. Oturum sunucuda yalnız çerezin varlığına bakılarak anlaşılır; çerez konmaz/yenilenmez.
const MENU = {
  tr: { nav: 'Hesap', signIn: 'Giriş yap', signUp: 'Kayıt ol', orgs: 'Organizasyonlar', security: 'Güvenlik', signOut: 'Çıkış yap' },
  en: { nav: 'Account', signIn: 'Sign in', signUp: 'Sign up', orgs: 'Organizations', security: 'Security', signOut: 'Sign out' },
} as const;

async function expectMenu(page: Page, locale: 'tr' | 'en', signedIn: boolean) {
  const m = MENU[locale];
  const nav = page.getByRole('navigation', { name: m.nav, exact: true });
  type Item = ['link' | 'button', string];
  const visible: Item[] = signedIn ? [['link', m.orgs], ['link', m.security], ['button', m.signOut]] : [['link', m.signIn], ['link', m.signUp]];
  const hidden: Item[] = signedIn ? [['link', m.signIn], ['link', m.signUp]] : [['link', m.orgs], ['link', m.security], ['button', m.signOut]];
  for (const [role, name] of visible) await expect(nav.getByRole(role, { name, exact: true }), `${locale} ${name}`).toBeVisible();
  for (const [role, name] of hidden) await expect(nav.getByRole(role, { name, exact: true }), `${locale} no ${name}`).toHaveCount(0);
}

test('signed-out visitor: the account menu shows only sign in and sign up (TR and EN), no cookies', async ({ page }) => {
  for (const locale of ['tr', 'en'] as const) {
    for (const path of ['', '/features', '/privacy', '/sign-in']) {
      await page.goto(`/${locale}${path}`);
      await expectMenu(page, locale, false);
    }
    await page.getByRole('navigation', { name: MENU[locale].nav, exact: true }).getByRole('link', { name: MENU[locale].signUp, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-up$`));
  }
  expect(await page.context().cookies()).toEqual([]);
});

test('signed-in user: only the strictly necessary session cookie, app links still work from the site', async ({ page }, info) => {
  const email = `site-${info.project.name}-${Date.now()}@example.test`;
  await page.goto('/en/sign-up');
  await page.getByLabel('Full name').fill('Site Person');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('status')).toContainText(email);
  // Kayıttan önce ve sonra tanıtım sayfaları çerez koymaz.
  expect(await page.context().cookies()).toEqual([]);
  await page.goto(await verificationLink(email));
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Verify email' }).click();
  await expect(page).toHaveURL(/\/en\/sign-in\?verified=1/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/en\/organizations/);
  // Giriş sonrası istemci yönlendirmesinde menü de güncellenir.
  await expectMenu(page, 'en', true);

  const cookies = await page.context().cookies();
  expect(cookies.map((c) => c.name.replace(/^.*\./, '')).sort()).toEqual(['session_token']);
  for (const c of cookies) expect(c.httpOnly, c.name).toBe(true);

  await page.goto('/en/features');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect((await page.context().cookies()).length).toBe(1);
  await page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Organizations' }).click();
  await expect(page).toHaveURL(/\/en\/organizations$/);
  await expect(page.getByRole('heading', { name: 'Your organizations' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  for (const locale of ['tr', 'en'] as const) {
    for (const path of ['', '/features', '/organizations']) {
      await page.goto(`/${locale}${path}`);
      await expectMenu(page, locale, true);
    }
  }
  // Çıkıştan sonra menü yeniden yalnız giriş ve kayıt gösterir.
  await page.getByRole('navigation', { name: 'Account', exact: true }).getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/en\/sign-in$/);
  await expectMenu(page, 'en', false);
});

test('footer copyright line has no doubled period (TR and EN)', async ({ page }) => {
  for (const locale of ['tr', 'en']) {
    await page.goto(`/${locale}`);
    const line = await page.locator('footer .footer-copy').innerText();
    expect(line).toContain('CiciByte Technology, Inc.');
    expect(line).not.toContain('..');
  }
});
