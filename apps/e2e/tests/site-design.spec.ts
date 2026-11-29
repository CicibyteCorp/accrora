// "Zümrüt" vitrin tasarımı (DECISIONS K94–K97), masaüstü ve mobil:
//  - 375 px genişlikte hiçbir site sayfasında yatay kaydırma yok (TR ve EN)
//  - koyu tema öykünmesinde site açık ve renkli kalır (color-scheme: light, beyaz zemin, zümrüt degrade)
//  - azaltılmış hareket isteğinde animasyon ve geçişler kapalı
//  - axe-core (WCAG 2.0/2.1 A ve AA): tanıtım, yasal, giriş, kayıt ve parola sayfaları, açık ve koyu tema
//  - uygulama ekranları kendi Zümrüt yerleşiminde (K99: yan menü, site tasarımı yok); ayrıntısı app-design.spec.ts
//  - alt bilgi ayırıcısı 1920 px'te kabın tamamı kadar (K104)
//  - ekran görüntüleri: ana sayfa ve kayıt, masaüstü/mobil, açık/koyu (E2E_SHOTS_DIR)
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const SITE = ['', 'features', 'about', 'contact', 'privacy', 'terms', 'cookies', 'sign-in', 'sign-up', 'forgot-password'] as const;
const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'site design password 2026';

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.42' : '198.51.100.41' });
  },
});

const url = (locale: string, slug: string) => `/${locale}${slug ? `/${slug}` : ''}`;

function watchCsp(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to (execute|load|apply)/i.test(m.text())) violations.push(m.text()); });
  page.on('pageerror', (e) => violations.push(`pageerror: ${e.message}`));
  return violations;
}

test.describe('375 px wide', () => {
  test.use({ viewport: { width: 375, height: 812 } });
  test('no horizontal scroll on any site page (TR and EN), no CSP violation', async ({ page }) => {
    test.setTimeout(180_000);
    const violations = watchCsp(page);
    const overflow: string[] = [];
    for (const locale of ['tr', 'en']) {
      for (const slug of SITE) {
        await page.goto(url(locale, slug));
        await expect(page.locator('.zm[data-palette="zumrut"]')).toHaveCount(1);
        const o = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (o > 0) overflow.push(`${url(locale, slug)}: ${o}px`);
        // Taşan öğe: bir kırpan/kaydıran ata (overflow-x ≠ visible) içinde değilse görünür yatay taşma yaratır.
        const wide = await page.evaluate(() => [...document.querySelectorAll('.zm *')].filter((el) => {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || (r.right <= window.innerWidth + 1 && r.left >= -1)) return false;
          for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return false;
          return true;
        }).slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className)}`));
        if (wide.length) overflow.push(`${url(locale, slug)} wide: ${wide.join(', ')}`);
      }
    }
    expect(overflow).toEqual([]);
    expect(violations).toEqual([]);
  });
});

test('dark colour scheme: the site stays light and colourful (forced light scheme)', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const path of ['/tr', '/en/features', '/tr/privacy', '/en/sign-up', '/tr/sign-in']) {
    await page.goto(path);
    const s = await page.evaluate(() => {
      const css = (el: Element | null) => (el ? getComputedStyle(el) : null);
      const hero = document.querySelector('.zm-hero, .zm-auth-band');
      const main = document.querySelector('.zm-btn-main, .zm .button.primary');
      return {
        scheme: css(document.documentElement)!.colorScheme,
        page: css(document.querySelector('.zm'))!.backgroundColor,
        body: css(document.body)!.backgroundColor,
        heroImage: css(hero)?.backgroundImage ?? '',
        mainImage: css(main)?.backgroundImage ?? '',
        mainColor: css(main)?.color ?? '',
        h1: css(document.querySelector('h1'))!.color,
        onHero: Boolean(document.querySelector('h1')!.closest('.zm-hero')),
      };
    });
    expect(s.scheme, path).toBe('light');
    expect(s.page, path).toBe('rgb(255, 255, 255)');
    expect(s.body, path).toBe('rgb(255, 255, 255)');
    expect(s.heroImage, path).toContain('gradient');
    expect(s.heroImage, path).toContain('rgb(4, 36, 31)');
    expect(s.mainImage, path).toContain('rgb(4, 120, 87)');
    expect(s.mainColor, path).toBe('rgb(255, 255, 255)');
    // Kahramandaki başlık koyu zeminde beyaz; giriş/kayıt kartındaki başlık beyaz kartta koyu.
    expect(s.h1, path).toBe(s.onHero ? 'rgb(255, 255, 255)' : 'rgb(13, 27, 42)');
  }
});

// Alt bilgideki ayırıcı çizgi geniş ekranda kabın tamamı kadar: globals.css'in eski `.footer-copy` genişlik sınırı
// (960 px) sitede çizgiyi kısa kesiyordu (koordinatör bulgusu, K104).
test('footer divider spans the full footer container on wide screens (1920 px)', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'wide desktop viewport');
  await page.setViewportSize({ width: 1920, height: 1080 });
  for (const path of ['/tr', '/en/features', '/tr/privacy', '/en/sign-in']) {
    await page.goto(path);
    const m = await page.locator('.zm-foot .zm-copy').evaluate((el) => {
      const wrap = el.closest('.zm-wrap')!;
      const r = el.getBoundingClientRect();
      const w = wrap.getBoundingClientRect();
      const ws = getComputedStyle(wrap);
      return { left: r.left, right: r.right, cLeft: w.left + parseFloat(ws.paddingLeft), cRight: w.right - parseFloat(ws.paddingRight), border: getComputedStyle(el).borderTopStyle };
    });
    expect(m.border, path).toBe('solid');
    expect(Math.abs(m.left - m.cLeft), `${path} left edge`).toBeLessThanOrEqual(1);
    expect(Math.abs(m.right - m.cRight), `${path} right edge`).toBeLessThanOrEqual(1);
  }
});

test('reduced motion: animations and transitions are off; otherwise the cards float', async ({ page }) => {
  await page.goto('/tr');
  expect(await page.locator('.zm-float').first().evaluate((el) => getComputedStyle(el).animationName)).toBe('zm-bob');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/tr');
  const m = await page.evaluate(() => ({
    float: getComputedStyle(document.querySelector('.zm-float')!).animationName,
    button: getComputedStyle(document.querySelector('.zm-btn')!).transitionDuration,
    tile: getComputedStyle(document.querySelector('.zm-tile')!).transitionDuration,
    scroll: getComputedStyle(document.documentElement).scrollBehavior,
  }));
  expect(m).toEqual({ float: 'none', button: '0s', tile: '0s', scroll: 'auto' });
});

test('focus is visible on the dark top bar and on light sections', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard on desktop');
  await page.goto('/en');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    const o = await page.evaluate(() => { const s = getComputedStyle(document.activeElement!); return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) }; });
    expect(o.style).not.toBe('none');
    expect(o.width).toBeGreaterThanOrEqual(2);
  }
  const faq = page.locator('.zm-faq summary').first();
  await faq.focus();
  expect(await faq.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none');
});

test.describe('accessibility (axe-core, WCAG 2.1 A/AA)', () => {
  test.use({ bypassCSP: true });
  for (const scheme of ['light', 'dark'] as const) {
    for (const locale of ['tr', 'en']) {
      test(`${locale} site pages, ${scheme} scheme: no axe violations`, async ({ page }) => {
        test.setTimeout(240_000);
        await page.emulateMedia({ colorScheme: scheme });
        const found: string[] = [];
        for (const slug of SITE) {
          await page.goto(url(locale, slug));
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
          for (const v of result.violations) found.push(`${locale}/${slug}: ${v.id} (${v.impact}) ×${v.nodes.length} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
        }
        console.log(`axe ${locale} ${scheme}: ${found.length} violations on ${SITE.length} pages`);
        for (const f of found) console.log(`axe violation ${f}`);
        expect(found).toEqual([]);
      });
    }
  }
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

test('app screens use the app design (side menu, no site design) and still work', async ({ page }, info) => {
  const email = `design-${info.project.name}-${Date.now()}@example.test`;
  const api = page.request;
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name: 'Design Person' } })).ok()).toBe(true);
  const link = new URL(await verificationLink(email));
  // Bağlantı tek başına doğrulamaz: belirteç + kayıtta seçilen parola (K114).
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  await page.goto('/en/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/en\/organizations/);
  await expect(page.getByRole('heading', { name: 'Your organizations' })).toBeVisible();
  // Uygulama ekranları kendi Zümrüt yerleşiminde (K99): koyu üst çubuk, yan menü, sitenin `.zm` kapsamı yok.
  for (const path of ['/en/organizations', '/tr/account/security']) {
    await page.goto(path);
    await expect(page.locator('.za[data-palette="zumrut"]')).toHaveCount(1);
    await expect(page.locator('header.za-top')).toBeVisible();
    await expect(page.locator('#za-side-menu')).toHaveCount(1);
    await expect(page.locator('.zm')).toHaveCount(0);
    await expect(page.locator('header.topbar')).toHaveCount(0);
    await expect(page.locator('footer.site-footer')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await mkdir(shots, { recursive: true });
  await page.goto('/en/organizations');
  await page.screenshot({ path: join(shots, `app-organizations-${info.project.name}.png`), fullPage: true });
  // Uygulamadan siteye istemci tarafı gezinme yerleşimi değiştirir (rota grupları).
  await page.getByRole('contentinfo').getByRole('link', { name: 'Features' }).click();
  await expect(page).toHaveURL(/\/en\/features$/);
  await expect(page.locator('.zm[data-palette="zumrut"]')).toHaveCount(1);
  await expect(page.locator('.za')).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Account', exact: true }).getByRole('link', { name: 'Organizations', exact: true }).click();
  await expect(page).toHaveURL(/\/en\/organizations$/);
  await expect(page.locator('.za[data-palette="zumrut"]')).toHaveCount(1);
  await expect(page.locator('.zm')).toHaveCount(0);
});

test('screenshots: home and sign-up, light and dark', async ({ page }, info) => {
  test.setTimeout(120_000);
  await mkdir(shots, { recursive: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    for (const [name, path] of [['home', '/tr'], ['sign-up', '/tr/sign-up'], ['home-en', '/en'], ['features', '/tr/features'], ['privacy', '/tr/privacy'], ['sign-in', '/en/sign-in'], ['contact', '/tr/contact']] as const) {
      if (scheme === 'dark' && !['home', 'sign-up'].includes(name)) continue;
      await page.goto(path);
      await page.screenshot({ path: join(shots, `${name}-${info.project.name}-${scheme}.png`), fullPage: true });
    }
  }
});
