// Platform yönetim paneli (DECISIONS K110–K113), masaüstü ve mobil. scripts/e2e/run.sh iki yönetici hesabını sabit
// kimlikle önceden açar (padmin-<proje>@example.test, doğrulanmış, 2FA kapalı) ve API'yi ACCRORA_PLATFORM_ADMIN_IDS ile
// bu kimliklerle başlatır (yöneticiler e-postayla değil hesap kimliğiyle; K113).
//  - yönetici olmayan ve oturumsuz ziyaretçi: /platform sayfaları 404, menüde Platform bölümü yok
//  - listedeki yönetici 2FA'sız: açıklama ekranı ("uygun değil"), veri yok
//  - 2FA açıldıktan sonra aynı oturum: yine açıklama (bu oturum ikinci adımı geçmedi)
//  - çıkış + giriş formunda parola ve TOTP kodu: panel çizilir (organizasyonlar, kullanıcılar, sağlık; TR ve EN)
//  - axe-core (WCAG 2.0/2.1 A ve AA) 0 ihlal, 375 px'te yatay kaydırma yok
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'platform admin password 2026';

test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.72' : '198.51.100.71' });
  },
});
test.describe.configure({ mode: 'serial' });

function base32(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of input.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac('sha1', base32(secret)).update(counter).digest();
  const offset = h[h.length - 1]! & 0x0f;
  return ((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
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
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name: 'Platform Admin' } })).ok()).toBe(true);
  const link = new URL(await verificationLink(email));
  // Bağlantı tek başına doğrulamaz: belirteç + kayıtta seçilen parola (K114).
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
}

const SECTION = { en: 'Platform', tr: 'Platform' } as const;

async function axe(page: Page, label: string, found: string[]) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  for (const v of result.violations) found.push(`${label}: ${v.id} (${v.impact}) ×${v.nodes.length} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
}

test('outsiders: platform pages are 404 and the menu has no Platform section', async ({ page }, info) => {
  const anon = await page.goto('/en/platform/organizations');
  expect(anon?.status()).toBe(404);
  await register(page, `platform-outsider-${info.project.name}-${Date.now()}@example.test`);
  for (const p of ['/en/platform', '/en/platform/organizations', '/tr/platform/users', '/en/platform/health']) {
    const r = await page.goto(p);
    expect(r?.status(), p).toBe(404);
  }
  await page.goto('/en/organizations');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('#za-side-menu')).not.toContainText(SECTION.en);
  expect((await page.request.get('/api/v1/platform/access')).status()).toBe(404);
});

test('listed admin: explanation until this session passed 2FA, then the panel renders (TR/EN), axe 0 violations', async ({ page }, info) => {
  test.setTimeout(240_000);
  const email = `padmin-${info.project.name}@example.test`;
  // Hesap run.sh'te açıldı (kimlik listede): yalnız giriş.
  expect((await page.request.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
  const found: string[] = [];
  // CSP değişmedi: satır içi stil/betik yok, ihlal iletisi de yok.
  const violations: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to (execute|load|apply)/i.test(m.text())) violations.push(m.text()); });
  page.on('pageerror', (e) => violations.push(`pageerror: ${e.message}`));

  // 2FA kapalı: açıklama ekranı, menüde Platform bölümü (yalnız listedeki yöneticiye).
  const before = await page.goto('/en/platform/organizations');
  expect(before?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'Platform administration' })).toBeVisible();
  await expect(page.getByText('Turn on two-step verification', { exact: false })).toBeVisible();
  await expect(page.locator('table')).toHaveCount(0);
  await expect(page.locator('#za-side-menu')).toContainText(SECTION.en);
  await axe(page, 'not eligible (en)', found);

  // 2FA bu oturumda açılır: oturum yine ikinci adımı geçmemiş sayılır.
  const enable = await page.request.post('/api/auth/two-factor/enable', { headers: { origin: BASE }, data: { password: PASSWORD } });
  expect(enable.ok()).toBe(true);
  const secret = new URL((await enable.json()).totpURI).searchParams.get('secret')!;
  expect((await page.request.post('/api/auth/two-factor/verify-totp', { headers: { origin: BASE }, data: { code: totp(secret, Date.now() - 30_000) } })).ok()).toBe(true);
  await page.goto('/tr/platform/organizations');
  await expect(page.getByText('yeniden giriş', { exact: false })).toBeVisible();
  await expect(page.locator('table')).toHaveCount(0);
  await axe(page, 'not eligible (tr)', found);

  // Çıkış, sonra giriş formunda parola + kod.
  await page.context().clearCookies();
  await page.goto('/en/sign-in?next=/en/platform/organizations');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('6-digit code from your authenticator app').fill(totp(secret));
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  // Giriş adresi ?next=… içerdiği için yol tam eşlenir (aksi hâlde kod adımı bitmeden geçilir).
  await page.waitForURL((u) => u.pathname === '/en/platform/organizations');
  await expect(page.getByRole('heading', { level: 1, name: 'Organizations' })).toBeVisible();

  for (const [path, heading] of [
    ['/en/platform/organizations', 'Organizations'], ['/en/platform/users', 'Users'], ['/en/platform/health', 'System health'],
    ['/tr/platform/organizations', 'Organizasyonlar'], ['/tr/platform/users', 'Kullanıcılar'], ['/tr/platform/health', 'Sistem sağlığı'],
  ] as const) {
    const r = await page.goto(path);
    expect(r?.status(), path).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.locator('#za-side-menu [aria-current="page"]')).toHaveCount(1);
    if (!path.endsWith('/health')) await expect(page.locator('table tbody tr').first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${path}: no horizontal page scroll`).toBeLessThanOrEqual(0);
    await axe(page, path, found);
  }
  // Arama ve sayfalama sunucuda; kendi adresi bulunur.
  await page.goto(`/en/platform/users?q=${encodeURIComponent(email)}`);
  await expect(page.locator('table tbody tr')).toHaveCount(1);
  await expect(page.locator('table tbody')).toContainText(email);
  await page.goto('/en/platform/health');
  await expect(page.getByText('Database', { exact: true })).toBeVisible();
  if (info.project.name === 'mobile') {
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await expect(page.locator('#za-side-menu')).toBeVisible();
    await axe(page, 'mobile menu open', found);
  }
  console.log(`axe platform ${info.project.name}: ${found.length} violations`);
  for (const f of found) console.log(`axe violation ${f}`);
  expect(found).toEqual([]);
  expect(violations).toEqual([]);
});
