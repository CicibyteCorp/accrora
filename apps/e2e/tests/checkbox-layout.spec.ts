// Onay kutusu düzeni (label.check), masaüstü 1280 px ve mobil 375 px, TR ve EN:
//  - kutu kartın/kabın sol kenarına yakın, 18 px genişlikte (alanı kaplamıyor)
//  - etiket metni kutunun hemen sağında, aynı satırda
//  - defter ayarlarındaki onay kartı kardeş kartlarla aynı genişlikte
//  - ekran görüntüleri: defter ayarları TR masaüstü ve EN mobil (E2E_SHOTS_DIR, checkbox-*.png)
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'checkbox layout password 2026';

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.72' : '198.51.100.71' });
  },
});

const seeds = new Map<string, { org: string; empty: string; cookies: Awaited<ReturnType<ReturnType<Page['context']>['cookies']>> }>();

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

async function call<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
  const r = await page.request.fetch(`/api${path}`, { method, headers: { origin: BASE }, ...(data === undefined ? {} : { data }) });
  expect(r.ok(), `${method} ${path}: ${r.status()} ${await r.text()}`).toBe(true);
  return (await r.json()) as T;
}

/** Kullanıcı (kayıt + doğrulama + giriş), şablonlu bir organizasyon ve hesapsız bir organizasyon. */
async function ensureSeed(page: Page, project: string) {
  const have = seeds.get(project);
  if (have) {
    await page.context().addCookies(have.cookies);
    return have;
  }
  const email = `checkbox-${project}-${Date.now()}@example.test`;
  const api = page.request;
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name: 'Checkbox Layout' } })).ok()).toBe(true);
  const link = new URL(await verificationLink(email));
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
  const org = (await call<{ id: string }>(page, 'POST', '/v1/organizations', { displayName: `Checkbox ${project}`, baseCurrency: 'TRY', locale: 'en', timezone: 'UTC' })).id;
  const empty = (await call<{ id: string }>(page, 'POST', '/v1/organizations', { displayName: `Checkbox empty ${project}`, baseCurrency: 'TRY', locale: 'en', timezone: 'UTC' })).id;
  await call(page, 'POST', `/v1/organizations/${org}/accounts/apply-template`, { templateKey: 'simple', confirm: true });
  const s = { org, empty, cookies: await page.context().cookies() };
  seeds.set(project, s);
  return s;
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
}

/** Kutu ve etiket metninin (ilk satır) kutuları; kap = label.card ise kendisi, değilse en yakın .card. */
async function geometry(label: Locator) {
  return label.evaluate((el) => {
    const cb = el.querySelector('input[type="checkbox"]')!.getBoundingClientRect();
    const range = document.createRange();
    const texts = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== '');
    range.setStart(texts[0]!, texts[0]!.textContent!.search(/\S/));
    range.setEnd(texts[0]!, texts[0]!.textContent!.search(/\S/) + 1);
    const first = range.getClientRects()[0]!;
    const box = (el.classList.contains('card') ? el : el.closest('.card') ?? el.parentElement!) as HTMLElement;
    const style = getComputedStyle(box);
    const contentLeft = box.getBoundingClientRect().left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
    return { cb: { left: cb.left, right: cb.right, width: cb.width, mid: cb.top + cb.height / 2 }, text: { left: first.left, mid: first.top + first.height / 2 }, contentLeft };
  });
}

async function expectCheckLayout(label: Locator) {
  const g = await geometry(label);
  expect(g.cb.width, 'checkbox width').toBeLessThanOrEqual(24);
  expect(Math.abs(g.cb.left - g.contentLeft), `checkbox left ${g.cb.left} vs container content left ${g.contentLeft}`).toBeLessThanOrEqual(4);
  const gap = g.text.left - g.cb.right;
  expect(gap, `label text starts ${gap}px right of the checkbox`).toBeGreaterThanOrEqual(0);
  expect(gap, `label text starts ${gap}px right of the checkbox`).toBeLessThanOrEqual(20);
  expect(Math.abs(g.text.mid - g.cb.mid), 'label text on the checkbox line').toBeLessThanOrEqual(12);
}

const TEXT = {
  tr: { approval: 'Kesinleştirmeden önce onay iste' },
  en: { approval: 'Require approval before posting' },
} as const;

for (const locale of ['tr', 'en'] as const) {
  test(`ledger settings approval checkbox: left-aligned, label beside it, card as wide as siblings (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const s = await ensureSeed(page, info.project.name);
    await open(page, `/${locale}/organizations/${s.org}/ledger-settings`);
    const label = page.locator('label.check.card').filter({ hasText: TEXT[locale].approval });
    await expect(label).toBeVisible();
    await expectCheckLayout(label);
    const widths = await label.evaluate((el) => {
      const own = el.getBoundingClientRect().width;
      const siblings = [...el.parentElement!.children].filter((c) => c !== el && c.classList.contains('card')).map((c) => c.getBoundingClientRect().width);
      return { own, siblings };
    });
    expect(widths.siblings.length, 'sibling cards').toBeGreaterThan(0);
    for (const w of widths.siblings) expect(Math.abs(widths.own - w), `card ${widths.own}px vs sibling ${w}px`).toBeLessThanOrEqual(1);
    const noHScroll = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noHScroll, 'no horizontal page scroll').toBe(true);
    if ((locale === 'tr' && info.project.name === 'desktop') || (locale === 'en' && info.project.name === 'mobile')) {
      await mkdir(shots, { recursive: true });
      await page.screenshot({ path: join(shots, `checkbox-ledger-settings-${locale}-${info.project.name}.png`), fullPage: true });
    }
  });

  test(`chart template confirm checkbox: left-aligned, label beside it (${locale})`, async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 812 });
    const s = await ensureSeed(page, info.project.name);
    await open(page, `/${locale}/organizations/${s.empty}/accounts`);
    const label = page.locator('label.check').filter({ has: page.locator('input[type="checkbox"]') });
    await expect(label).toHaveCount(1);
    await expectCheckLayout(label);
  });
}
