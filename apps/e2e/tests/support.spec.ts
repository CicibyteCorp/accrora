// Destek ve geri bildirim (DECISIONS K116–K120), masaüstü ve mobil. scripts/e2e/run.sh destek yöneticisi olacak iki hesabı
// sabit kimlikle önceden açar (sadmin-<proje>@example.test, doğrulanmış, 2FA kapalı; K113) ve API'yi bu kimliklerle başlatır.
//  1. kullanıcı üst çubuktaki "Support & feedback" bağlantısından ekli (PNG; sahte clamd'den geçer) bir talep açar
//  2. yönetici (2FA'lı girişle) /platform/support kuyruğunda talebi açar, iç not ve kullanıcıya yanıt yazar
//  3. kullanıcı rozeti görür (1), talebi açar (rozet kalkar), iç notu görmez, yanıt yazar
//  4. yönetici talebi çözüldü yapar; kullanıcı durumu görür
//  axe-core (WCAG 2.0/2.1 A ve AA) her sayfada 0 ihlal, 375 px'te yatay kaydırma yok, CSP ihlali yok.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'support flow password 2026';
const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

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
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name: 'Support Flow' } })).ok()).toBe(true);
  const link = new URL(await verificationLink(email));
  // Bağlantı tek başına doğrulamaz: belirteç + kayıtta seçilen parola (K114).
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);
}

/** Önceden açılmış yönetici hesabının parolası (test/helpers/seed-platform-admins.ts). */
const ADMIN_PASSWORD = 'platform admin password 2026';

/** Yönetici: önceden açılmış hesapla giriş, 2FA aç, çerezleri sil, parola + TOTP ile yeniden giriş (ikinci adımı geçmiş oturum). */
async function seededAdmin(browser: Browser, email: string, forwardedFor: string): Promise<Page> {
  const ctx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': forwardedFor } });
  const page = await ctx.newPage();
  expect((await page.request.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: ADMIN_PASSWORD } })).ok()).toBe(true);
  const enable = await page.request.post('/api/auth/two-factor/enable', { headers: { origin: BASE }, data: { password: ADMIN_PASSWORD } });
  expect(enable.ok()).toBe(true);
  const secret = new URL((await enable.json()).totpURI).searchParams.get('secret')!;
  expect((await page.request.post('/api/auth/two-factor/verify-totp', { headers: { origin: BASE }, data: { code: totp(secret, Date.now() - 30_000) } })).ok()).toBe(true);
  await ctx.clearCookies();
  const first = await page.request.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: ADMIN_PASSWORD } });
  expect((await first.json()).twoFactorRedirect).toBe(true);
  expect((await page.request.post('/api/auth/two-factor/verify-totp', { headers: { origin: BASE }, data: { code: totp(secret) } })).ok()).toBe(true);
  return page;
}

async function axe(page: Page, label: string, found: string[]) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  for (const v of result.violations) found.push(`${label}: ${v.id} (${v.impact}) ×${v.nodes.length} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
}

async function noOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `${label}: no horizontal page scroll`).toBeLessThanOrEqual(0);
}

/**
 * 375 px'te tablo okunur mu: hiçbir hücre 64 px'ten dar değil, kullanıcı hücresi (varsa) en çok ~3 satır (harf harf
 * kırılma yok), sayfada yatay kaydırma yok.
 */
async function narrowReadable(page: Page, path: string, label: string, userColumn: number | null) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(path);
  await expect(page.locator('main table tbody tr').first()).toBeVisible();
  const cells = await page.locator('main table tbody td').evaluateAll((tds) => tds.map((td) => {
    const r = td.getBoundingClientRect();
    const cs = getComputedStyle(td);
    const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    const padding = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    return { width: r.width, lines: (r.height - padding) / line, column: (td as HTMLTableCellElement).cellIndex + 1 };
  }));
  expect(cells.length, `${label}: rows`).toBeGreaterThan(0);
  for (const c of cells) expect(c.width, `${label}: column ${c.column} width`).toBeGreaterThanOrEqual(64);
  if (userColumn !== null) {
    for (const c of cells.filter((x) => x.column === userColumn)) expect(c.lines, `${label}: user cell lines`).toBeLessThanOrEqual(3.5);
  }
  await noOverflow(page, label);
}

test('ticket with attachment, admin reply and internal note, unread badge, user reply, admin resolves (axe 0)', async ({ page, browser }, info) => {
  test.setTimeout(300_000);
  const found: string[] = [];
  const violations: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to (execute|load|apply)/i.test(m.text())) violations.push(m.text()); });
  page.on('pageerror', (e) => violations.push(`pageerror: ${e.message}`));
  const project = info.project.name;
  const userEmail = `support-user-${project}-${Date.now()}@example.test`;
  await register(page, userEmail);

  // 1. Görünür bağlantı (her oturumlu sayfada) → yeni talep formu.
  await page.goto('/en/organizations');
  const topLink = page.locator('header .za-support-link');
  await expect(topLink).toBeVisible();
  await topLink.click();
  await page.waitForURL((u) => u.pathname === '/en/support/new');
  await expect(page.getByRole('heading', { level: 1, name: 'New request' })).toBeVisible();
  await axe(page, 'new ticket', found);
  await noOverflow(page, 'new ticket');
  await page.getByLabel('Type').selectOption('bug');
  const title = `Export button ${project} ${Date.now()}`;
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Description').fill('When I click export nothing is downloaded.');
  await page.getByLabel('Attachments (optional)').setInputFiles({ name: 'screen.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.waitForURL((u) => /^\/en\/support\/[0-9a-f-]{36}$/.test(u.pathname));
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(page.getByText('screen.png')).toBeVisible();
  await expect(page.locator('[data-status="new"]').first()).toBeVisible();
  const ticketId = new URL(page.url()).pathname.split('/').pop()!;
  await axe(page, 'ticket (user)', found);
  await noOverflow(page, 'ticket (user)');

  // Kural referansıyla ön doldurma.
  await page.goto('/tr/support/new?type=correction&ref=rule:tr.vat-18');
  await expect(page.getByLabel('Tür')).toHaveValue('correction');
  await expect(page.getByText('rule:tr.vat-18')).toBeVisible();
  await axe(page, 'new ticket (tr, rule ref)', found);

  // 2. Yönetici: kuyruk, talep, iç not ve yanıt.
  const adminPage = await seededAdmin(browser, `sadmin-${project}@example.test`, project === 'mobile' ? '198.51.100.82' : '198.51.100.81');
  await adminPage.goto('/en/platform/support?status=new');
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Support queue' })).toBeVisible();
  await expect(adminPage.getByRole('link', { name: title })).toBeVisible();
  await axe(adminPage, 'queue', found);
  await adminPage.getByRole('link', { name: title }).click();
  await adminPage.waitForURL((u) => u.pathname === `/en/platform/support/${ticketId}`);
  await expect(adminPage.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await adminPage.getByLabel('Message').fill('INTERNAL: check the CSV writer');
  await adminPage.getByLabel('Internal note (not visible to the user)').check();
  await adminPage.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(adminPage.getByText('INTERNAL: check the CSV writer')).toBeVisible();
  await adminPage.getByLabel('Message').fill('Thanks! Which browser do you use?');
  await adminPage.getByLabel('Status after sending').selectOption('waiting_for_user');
  await adminPage.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(adminPage.getByText('Thanks! Which browser do you use?')).toBeVisible();
  await expect(adminPage.locator('[data-status="waiting_for_user"]').first()).toBeVisible();
  await axe(adminPage, 'ticket (admin)', found);
  await noOverflow(adminPage, 'ticket (admin)');

  // 3. Kullanıcı: rozet, yanıt, iç not görünmez.
  await page.goto('/en/organizations');
  await expect(page.locator('header .za-support-link .za-count')).toHaveText('1');
  await expect(page.locator('header .za-support-link')).toHaveAccessibleName('Support 1 unread updates');
  await axe(page, 'badge', found);
  await page.goto(`/en/support/${ticketId}`);
  await expect(page.getByText('Thanks! Which browser do you use?')).toBeVisible();
  await expect(page.getByText('INTERNAL', { exact: false })).toHaveCount(0);
  await page.getByLabel('Your reply').fill('Chrome on Android.');
  await page.getByRole('button', { name: 'Send reply', exact: true }).click();
  await expect(page.getByText('Chrome on Android.')).toBeVisible();
  await expect(page.locator('[data-status="in_review"]').first()).toBeVisible();
  await page.goto('/en/support');
  await expect(page.locator('header .za-support-link .za-count')).toHaveCount(0);
  await expect(page.getByRole('link', { name: title })).toBeVisible();
  await axe(page, 'my tickets', found);
  await noOverflow(page, 'my tickets');

  // 4. Yönetici çözer; kullanıcı görür.
  await adminPage.goto(`/en/platform/support/${ticketId}`);
  await expect(adminPage.getByText('Chrome on Android.')).toBeVisible();
  await adminPage.getByLabel('New status').selectOption('resolved');
  await adminPage.getByRole('button', { name: 'Change status', exact: true }).click();
  await expect(adminPage.locator('[data-status="resolved"]').first()).toBeVisible();
  await page.goto(`/en/support/${ticketId}`);
  await expect(page.locator('[data-status="resolved"]').first()).toBeVisible();
  await expect(page.getByText('INTERNAL', { exact: false })).toHaveCount(0);
  if (project === 'mobile') {
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await expect(page.locator('#za-side-menu')).toContainText('Support & feedback');
    await axe(page, 'mobile menu open', found);
  }
  // Dar ekran (375 px), TR ve EN: kuyruk ve kullanıcının talep listesi okunur.
  for (const loc of ['tr', 'en']) {
    await narrowReadable(adminPage, `/${loc}/platform/support`, `queue ${loc} 375`, 5);
    await narrowReadable(page, `/${loc}/support`, `my tickets ${loc} 375`, null);
  }
  await page.setViewportSize(info.project.use.viewport ?? { width: 1280, height: 720 });
  // Ekran görüntüleri: masaüstü TR, mobil EN (kullanıcının talep sayfası ve destek kuyruğu).
  const shotLocale = project === 'mobile' ? 'en' : 'tr';
  await mkdir(shots, { recursive: true });
  await page.goto(`/${shotLocale}/support/${ticketId}`);
  await expect(page.locator('[data-status="resolved"]').first()).toBeVisible();
  await page.screenshot({ path: join(shots, `support-ticket-${shotLocale}-${project}.png`), fullPage: true });
  // Yönetici bağlamı ayrı açıldı: projenin görüntü alanıyla çekilir.
  await adminPage.setViewportSize(page.viewportSize()!);
  await adminPage.goto(`/${shotLocale}/platform/support`);
  await expect(adminPage.getByRole('link', { name: title })).toBeVisible();
  await adminPage.screenshot({ path: join(shots, `support-queue-${shotLocale}-${project}.png`), fullPage: true });
  await adminPage.context().close();
  console.log(`axe support ${project}: ${found.length} violations`);
  for (const f of found) console.log(`axe violation ${f}`);
  expect(found).toEqual([]);
  expect(violations).toEqual([]);
});
