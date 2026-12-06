// Uygulama ekranlarının "Zümrüt" tasarımı (DECISIONS K99–K103), masaüstü ve mobil:
//  - yan menü her uygulama ekranında; etkin sayfa aria-current ile işaretli; dar ekranda daraltılır, klavyeyle açılır/kapanır
//  - 375 px'te liste, ayrıntı, form, geniş tablo ve rapor ekranlarında yatay kaydırma yok (tablolar kendi kabında kayar)
//  - durum etiketleri API'nin gerçek durumlarından; özet kartları API verisine eşit, veri yokken kart yok
//  - koyu tema öykünmesinde ekranlar açık ve okunaklı (K95 kararı uygulamaya da uygulanır), azaltılmış hareket
//  - axe-core (WCAG 2.0/2.1 A ve AA), açık ve koyu tema
//  - ekran görüntüleri: genel bakış, yevmiye, fatura ayrıntısı, rapor, güvenlik (E2E_SHOTS_DIR, app-*.png)
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Cookie, type Page } from '@playwright/test';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const shots = process.env.E2E_SHOTS_DIR ?? 'test-results/shots';
const outbox = process.env.ACCRORA_MAIL_OUTBOX_DIR ?? '/tmp/accrora-e2e-outbox';
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8060';
const PASSWORD = 'app design password 2026';

// Her proje kendi istemci adresiyle (kayıt hız sınırı kovası), öteki dosyalardan farklı.
test.use({
  extraHTTPHeaders: async ({}, use, info) => {
    await use({ 'x-forwarded-for': info.project.name === 'mobile' ? '198.51.100.62' : '198.51.100.61' });
  },
});
test.describe.configure({ mode: 'serial' });

interface Seed {
  cookies: Cookie[];
  org: string;
  empty: string;
  invoice: string;
  draftInvoice: string;
  bill: string;
  entry: string;
  cash: string;
}
let seed: Seed | null = null;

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

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Kullanıcı (API ile kayıt + doğrulama + giriş) ve gerçek verili bir organizasyon; ayrıca boş bir organizasyon. */
async function ensureSeed(page: Page, project: string): Promise<Seed> {
  if (seed) {
    await page.context().addCookies(seed.cookies);
    return seed;
  }
  const email = `app-design-${project}-${Date.now()}@example.test`;
  const api = page.request;
  expect((await api.post('/api/auth/sign-up/email', { headers: { origin: BASE }, data: { email, password: PASSWORD, name: 'App Design' } })).ok()).toBe(true);
  const link = new URL(await verificationLink(email));
  // Bağlantı tek başına doğrulamaz: belirteç + kayıtta seçilen parola (K114).
  expect((await api.post('/api/auth/verify-email', { headers: { origin: BASE }, data: { token: new URLSearchParams(link.hash.slice(1)).get('token'), password: PASSWORD } })).ok()).toBe(true);
  expect((await api.post('/api/auth/sign-in/email', { headers: { origin: BASE }, data: { email, password: PASSWORD } })).ok()).toBe(true);

  const org = (await call<{ id: string }>(page, 'POST', '/v1/organizations', { displayName: `Design ${project}`, baseCurrency: 'TRY', locale: 'en', timezone: 'UTC' })).id;
  const empty = (await call<{ id: string }>(page, 'POST', '/v1/organizations', { displayName: `Empty ${project}`, baseCurrency: 'TRY', locale: 'en', timezone: 'UTC' })).id;
  const accounts = await call<{ id: string; code: string }[]>(page, 'POST', `/v1/organizations/${org}/accounts/apply-template`, { templateKey: 'simple', confirm: true });
  const acc = (code: string) => { const a = accounts.find((x) => x.code === code); expect(a, code).toBeTruthy(); return a!.id; };
  const customer = (await call<{ id: string }>(page, 'POST', `/v1/organizations/${org}/contacts`, { kind: 'customer', name: 'Card Customer' })).id;
  const line = (unitPrice: string, quantity = 1) => ({ description: 'Consulting', accountId: acc('4000'), quantity, unitPrice });
  const invoice = (await call<{ id: string }>(page, 'POST', `/v1/organizations/${org}/invoices`, {
    kind: 'sales', contactId: customer, issueDate: '2026-11-01', dueDate: '2026-11-15', lines: [line('1000.00', 2)],
  })).id;
  await call(page, 'POST', `/v1/organizations/${org}/invoices/${invoice}/post`);
  await call(page, 'POST', `/v1/organizations/${org}/invoices/${invoice}/payments`, { date: '2026-11-20', amount: '500.00', cashAccountId: acc('1010') });
  const draftInvoice = (await call<{ id: string }>(page, 'POST', `/v1/organizations/${org}/invoices`, {
    kind: 'sales', contactId: customer, issueDate: '2026-11-02', dueDate: '2026-12-31', lines: [line('100.00')],
  })).id;
  // Taslak tedarikçi faturası: kesinleşmediği için borç yaşlandırmasında açık kalem oluşturmaz (kartlar değişmez).
  const vendor = (await call<{ id: string }>(page, 'POST', `/v1/organizations/${org}/contacts`, { kind: 'vendor', name: 'Card Vendor' })).id;
  const bill = (await call<{ id: string }>(page, 'POST', `/v1/organizations/${org}/invoices`, {
    kind: 'bill', supplierReference: 'TF-1', contactId: vendor, issueDate: '2026-11-03', dueDate: '2026-12-03',
    lines: [{ description: 'Hosting', accountId: acc('6000'), quantity: 1, unitPrice: '75.00' }],
  })).id;
  const entry = (await call<{ id: string }>(page, 'POST', `/v1/organizations/${org}/journal-entries`, {
    date: '2026-11-10', description: 'Software subscription paid from the bank account with a long description to test wrapping',
    lines: [{ accountId: acc('6000'), amount: '300.00' }, { accountId: acc('1010'), amount: '-300.00' }], post: true,
  })).id;
  await call(page, 'POST', `/v1/organizations/${org}/journal-entries`, {
    date: '2026-11-11', description: 'Draft entry', lines: [{ accountId: acc('6000'), amount: '50.00' }, { accountId: acc('1010'), amount: '-50.00' }],
  });
  seed = { cookies: await page.context().cookies(), org, empty, invoice, draftInvoice, bill, entry, cash: acc('1010') };
  return seed;
}

/**
 * Ekranda gösterilen tutar (K106): API'nin ondalık metni dile göre gruplanır (TR 1.500,00, EN 1,500.00). Testteki bu
 * bağımsız, metin tabanlı uygulama ekranın biçimlendiricisini (apps/web/lib/app/format.ts) dışarıdan doğrular.
 */
function fmt(value: string, locale: 'tr' | 'en'): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!m) return value;
  const [group, decimal] = locale === 'tr' ? ['.', ','] : [',', '.'];
  const int = m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  return `${m[1]}${int}${m[3] !== undefined ? decimal + m[3] : ''}`;
}
const en = (v: string) => fmt(v, 'en');

/** Sayfa istemci tarafında veriyi yükleyip başlığı çizene kadar bekler. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
}

const MENU = { en: { nav: 'App menu', toggle: 'Menu' }, tr: { nav: 'Uygulama menüsü', toggle: 'Menü' } } as const;

test('side menu on every app screen, the active page marked with aria-current', async ({ page }, info) => {
  test.setTimeout(180_000);
  const s = await ensureSeed(page, info.project.name);
  const o = `/en/organizations/${s.org}`;
  const cases: [string, string, 'page' | 'true'][] = [
    ['/en/organizations', '/en/organizations', 'page'],
    [o, o, 'page'],
    [`${o}/journal`, `${o}/journal`, 'page'],
    [`${o}/journal/new`, `${o}/journal`, 'true'],
    [`${o}/journal/${s.entry}`, `${o}/journal`, 'true'],
    [`${o}/invoices`, `${o}/invoices`, 'page'],
    [`${o}/invoices/${s.invoice}`, `${o}/invoices`, 'true'],
    [`${o}/bills`, `${o}/bills`, 'page'],
    // Tedarikçi faturasının ayrıntısı ve yeni tedarikçi faturası /invoices yolunda; menüde "Tedarikçi faturaları" (K109).
    [`${o}/invoices/${s.bill}`, `${o}/bills`, 'true'],
    [`${o}/invoices/new?kind=bill`, `${o}/bills`, 'true'],
    [`${o}/invoices/new?kind=sales`, `${o}/invoices`, 'true'],
    [`${o}/documents`, `${o}/documents`, 'page'],
    [`${o}/contacts`, `${o}/contacts`, 'page'],
    [`${o}/accounts/${s.cash}`, `${o}/accounts`, 'true'],
    [`${o}/reports`, `${o}/reports`, 'page'],
    [`${o}/aging`, `${o}/aging`, 'page'],
    [`${o}/ledger-settings`, `${o}/ledger-settings`, 'page'],
    ['/en/account/security', '/en/account/security', 'page'],
    [`/tr/organizations/${s.org}/journal`, `/tr/organizations/${s.org}/journal`, 'page'],
  ];
  for (const [path, href, value] of cases) {
    await open(page, path);
    const locale = path.startsWith('/tr/') ? 'tr' : 'en';
    // Dar ekranda menü daraltılmıştır (erişilebilirlik ağacında yok); öğeler ve aria-current yine DOM'da denetlenir.
    const nav = page.locator('nav#za-side-menu');
    await expect(nav, path).toHaveCount(1);
    await expect(nav, path).toHaveAttribute('aria-label', MENU[locale].nav);
    const current = nav.locator('[aria-current]');
    await expect(current, path).toHaveCount(1);
    await expect(current, path).toHaveAttribute('href', href);
    await expect(current, path).toHaveAttribute('aria-current', value);
    // Simgeler yerel satır içi SVG ve süs amaçlı.
    expect(await nav.locator('svg').count(), path).toBeGreaterThan(1);
    expect(await nav.locator('svg:not([aria-hidden="true"])').count(), path).toBe(0);
    if (info.project.name === 'desktop') await expect(page.getByRole('navigation', { name: MENU[locale].nav, exact: true }), path).toBeVisible();
    else await expect(page.getByRole('button', { name: MENU[locale].toggle, exact: true }), path).toBeVisible();
  }
  // Organizasyon dışında organizasyon bölümü yok; oturumsuz davet ekranında yan menü yok.
  await open(page, '/en/organizations');
  await expect(page.locator('nav#za-side-menu').locator(`a[href^="/en/organizations/"]`)).toHaveCount(0);
  await page.context().clearCookies();
  await page.goto('/en/invitations/accept?token=x');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('#za-side-menu')).toHaveCount(0);
  await expect(page.locator('.za[data-palette="zumrut"]')).toHaveCount(1);
});

test.describe('375 px wide', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('the side menu collapses and is operable by keyboard (aria-expanded, Escape, focus)', async ({ page }, info) => {
    const s = await ensureSeed(page, info.project.name);
    await open(page, `/en/organizations/${s.org}/journal`);
    const toggle = page.getByRole('button', { name: 'Menu', exact: true });
    const nav = page.locator('#za-side-menu');
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-controls', 'za-side-menu');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'App menu', exact: true })).toHaveCount(0);
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(nav).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'App menu', exact: true }).locator('[aria-current="page"]')).toBeVisible();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('#za-side-menu')))).toBe(true);
    const o = await page.evaluate(() => { const st = getComputedStyle(document.activeElement!); return { style: st.outlineStyle, width: parseFloat(st.outlineWidth) }; });
    expect(o.style).not.toBe('none');
    expect(o.width).toBeGreaterThanOrEqual(2);
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    await expect(nav).toBeHidden();
    // Boşluk tuşu da açar; bağlantıya gidince menü kendiliğinden kapanır.
    await page.keyboard.press('Space');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await nav.getByRole('link', { name: 'Reports', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/en/organizations/${s.org}/reports$`));
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).toBeHidden();
  });

  test('no horizontal scroll on lists, details, forms, wide tables and reports (TR and EN)', async ({ page }, info) => {
    test.setTimeout(300_000);
    const s = await ensureSeed(page, info.project.name);
    const paths: string[] = [];
    for (const l of ['en', 'tr']) {
      const o = `/${l}/organizations/${s.org}`;
      paths.push(`/${l}/organizations`, o, `${o}/journal`, `${o}/journal/${s.entry}`, `${o}/journal/new`, `${o}/invoices`, `${o}/invoices/${s.invoice}`,
        `${o}/invoices/new?kind=sales`, `${o}/bills`, `${o}/documents`, `${o}/documents/new?kind=expense`, `${o}/contacts`, `${o}/accounts`,
        `${o}/accounts/${s.cash}`, `${o}/reports`, `${o}/aging`, `${o}/ledger-settings`, `/${l}/account/security`);
    }
    const overflow: string[] = [];
    const measure = async (label: string) => {
      const o = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (o > 0) overflow.push(`${label}: ${o}px`);
      const wide = await page.evaluate(() => [...document.querySelectorAll('.za *')].filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || (r.right <= window.innerWidth + 1 && r.left >= -1)) return false;
        for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return false;
        return true;
      }).slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className)}`));
      if (wide.length) overflow.push(`${label} wide: ${wide.join(', ')}`);
    };
    for (const p of paths) {
      await open(page, p);
      await measure(p);
      if (p.endsWith('/reports')) {
        for (const tab of ['balance-sheet', 'trial-balance', 'general-ledger']) {
          await page.getByTestId(`tab-${tab}`).click();
          await page.waitForLoadState('networkidle');
          await measure(`${p} ${tab}`);
        }
      }
    }
    // Geniş tablo gerçekten kendi kabında kayar (sayfa kaymaz).
    await open(page, `/en/organizations/${s.org}/aging`);
    const box = await page.locator('.za-scroll').first().evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, overflowX: getComputedStyle(el).overflowX }));
    expect(box.overflowX).toBe('auto');
    expect(box.scroll).toBeGreaterThan(box.client);
    expect(overflow).toEqual([]);
  });
});

test('status badges are mapped from the real API states', async ({ page }, info) => {
  const s = await ensureSeed(page, info.project.name);
  const o = `/en/organizations/${s.org}`;
  type Inv = { id: string; status: string; overdue: boolean };
  const sales = [...await call<Inv[]>(page, 'GET', `/v1/organizations/${s.org}/invoices?kind=sales`), ...await call<Inv[]>(page, 'GET', `/v1/organizations/${s.org}/invoices?kind=credit_note`)];
  await open(page, `${o}/invoices`);
  const listed = await page.locator('table [data-status]:not([data-status="overdue"])').evaluateAll((els) => els.map((e) => e.getAttribute('data-status')).sort());
  expect(listed).toEqual(sales.map((i) => i.status).sort());
  await expect(page.locator('table [data-status="overdue"]')).toHaveCount(sales.filter((i) => i.overdue).length);
  await expect(page.locator('table [data-status="draft"]')).toHaveClass(/za-badge-s/);
  await expect(page.locator('table [data-status="partially_paid"]')).toHaveClass(/za-badge-a/);
  await expect(page.locator('table [data-status="overdue"]').first()).toHaveClass(/za-badge-r/);
  await expect(page.locator('table [data-status="partially_paid"]')).toHaveText('Partially paid');

  await open(page, `${o}/invoices/${s.invoice}`);
  const inv = await call<Inv>(page, 'GET', `/v1/organizations/${s.org}/invoices/${s.invoice}`);
  expect(inv.status).toBe('partially_paid');
  await expect(page.getByTestId('inv-status').locator(`[data-status="${inv.status}"]`)).toHaveText('Partially paid');
  await expect(page.getByTestId('inv-status').locator('[data-status="overdue"]')).toHaveCount(inv.overdue ? 1 : 0);
  await expect(page.getByTestId('inv-payments').locator('[data-status="posted"]')).toHaveCount(1);

  const entries = await call<{ status: string }[]>(page, 'GET', `/v1/organizations/${s.org}/journal-entries`);
  await open(page, `${o}/journal`);
  expect(await page.locator('table [data-status]').evaluateAll((els) => els.map((e) => e.getAttribute('data-status')).sort())).toEqual(entries.map((e) => e.status).sort());
  await expect(page.locator('table [data-status="posted"]').first()).toHaveClass(/za-badge-g/);

  await open(page, `/tr/organizations/${s.org}/invoices/${s.draftInvoice}`);
  await expect(page.getByTestId('inv-status').locator('[data-status="draft"]')).toHaveText('Taslak');
});

test('summary cards equal the API data on a seeded organization; no cards without data', async ({ page }, info) => {
  test.setTimeout(180_000);
  const s = await ensureSeed(page, info.project.name);
  const o = `/en/organizations/${s.org}`;
  const card = (key: string) => page.locator(`[data-card="${key}"] .za-card-value`);
  const norm = async (key: string) => (await card(key).innerText()).replace(/\s+/g, ' ').trim();
  type Aging = { currency: string; contacts: unknown[]; totals: { total: string; current: string; days_over_90: string } };
  const ar = await call<Aging>(page, 'GET', `/v1/organizations/${s.org}/reports/ar-aging?asOf=${today()}`);
  const members = await call<unknown[]>(page, 'GET', `/v1/organizations/${s.org}/members`);

  await open(page, o);
  await expect(card('members')).toHaveText(String(members.length));
  await expect(card('receivable')).toBeVisible();
  expect(await norm('receivable')).toBe(`${en(ar.totals.total)} ${ar.currency}`);
  expect(ar.totals.total).toBe('1500.00');
  await expect(card('payable')).toHaveCount(0);
  await expect(card('invitations')).toHaveCount(0);

  type Inv = { status: string; overdue: boolean };
  const sales = [...await call<Inv[]>(page, 'GET', `/v1/organizations/${s.org}/invoices?kind=sales`), ...await call<Inv[]>(page, 'GET', `/v1/organizations/${s.org}/invoices?kind=credit_note`)];
  await open(page, `${o}/invoices`);
  await expect(card('count')).toHaveText(String(sales.length));
  await expect(card('overdue')).toHaveText(String(sales.filter((i) => i.overdue).length));
  await expect(card('draft')).toHaveText(String(sales.filter((i) => i.status === 'draft').length));
  expect(await norm('open')).toBe(`${en(ar.totals.total)} ${ar.currency}`);

  const inv = await call<{ total: string; paid: string; open: string; currency: string }>(page, 'GET', `/v1/organizations/${s.org}/invoices/${s.invoice}`);
  await open(page, `${o}/invoices/${s.invoice}`);
  expect(await norm('total')).toBe(`${en(inv.total)} ${inv.currency}`);
  expect(await norm('paid')).toBe(`${en(inv.paid)} ${inv.currency}`);
  expect(await norm('open')).toBe(`${en(inv.open)} ${inv.currency}`);
  await expect(page.getByTestId('inv-open')).toHaveText(en(inv.open));

  const entries = await call<{ status: string }[]>(page, 'GET', `/v1/organizations/${s.org}/journal-entries`);
  await open(page, `${o}/journal`);
  await expect(card('entries')).toHaveText(String(entries.length));
  await expect(card('posted')).toHaveText(String(entries.filter((e) => e.status === 'posted').length));
  await expect(card('draft')).toHaveText(String(entries.filter((e) => e.status === 'draft').length));

  const is = await call<{ totalIncome: string; totalExpenses: string; netIncome: string; currency: string }>(page, 'GET', `/v1/organizations/${s.org}/reports/income-statement?from=2026-01-01&to=2026-12-31`);
  await open(page, `${o}/reports`);
  await page.getByTestId('report-from').fill('2026-01-01');
  await page.getByTestId('report-to').fill('2026-12-31');
  await expect(page.getByTestId('net-income')).toHaveText(en(is.netIncome));
  expect(await norm('income')).toBe(`${en(is.totalIncome)} ${is.currency}`);
  expect(await norm('expenses')).toBe(`${en(is.totalExpenses)} ${is.currency}`);
  expect(await norm('net')).toBe(`${en(is.netIncome)} ${is.currency}`);

  await open(page, `${o}/aging`);
  await page.getByTestId('aging-asof').fill(today());
  await expect(page.getByTestId('aging-total')).toHaveText(en(ar.totals.total));
  expect(await norm('total')).toBe(`${en(ar.totals.total)} ${ar.currency}`);
  expect(await norm('current')).toBe(`${en(ar.totals.current)} ${ar.currency}`);
  expect(await norm('over90')).toBe(`${en(ar.totals.days_over_90)} ${ar.currency}`);

  // Boş organizasyon: yalnız ekip kartı; listelerde kart yok, boş durum ekranı var.
  const e = `/en/organizations/${s.empty}`;
  await open(page, e);
  await expect(page.locator('[data-card]')).toHaveCount(1);
  await expect(card('members')).toHaveText('1');
  for (const path of [`${e}/journal`, `${e}/invoices`, `${e}/bills`, `${e}/documents`]) {
    await open(page, path);
    await expect(page.locator('.za-cards'), path).toHaveCount(0);
    await expect(page.locator('.za-empty'), path).toBeVisible();
  }
  await open(page, `${e}/reports`);
  await expect(page.getByTestId('report-body')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.za-cards')).toHaveCount(0);
  await open(page, '/en/organizations');
  await expect(page.locator('.za-empty')).toHaveCount(0);
});

test('dark colour scheme: app screens stay light and readable (forced light scheme)', async ({ page }, info) => {
  const s = await ensureSeed(page, info.project.name);
  await page.emulateMedia({ colorScheme: 'dark' });
  const o = `/en/organizations/${s.org}`;
  for (const path of [o, `${o}/journal/new`, `${o}/invoices/${s.invoice}`, '/en/account/security']) {
    await open(page, path);
    const st = await page.evaluate(() => {
      const css = (el: Element | null) => (el ? getComputedStyle(el) : null);
      return {
        scheme: css(document.documentElement)!.colorScheme,
        body: css(document.body)!.backgroundColor,
        main: css(document.querySelector('.za-main'))!.backgroundColor,
        root: css(document.querySelector('.za'))!.backgroundColor,
        top: css(document.querySelector('.za-top'))!.backgroundColor,
        side: css(document.querySelector('.za-side'))?.backgroundImage ?? '',
        h1: css(document.querySelector('h1'))!.color,
        input: css(document.querySelector('.za-main input'))?.backgroundColor ?? null,
        card: css(document.querySelector('.za-main .card'))?.backgroundColor ?? null,
      };
    });
    expect(st.scheme, path).toBe('light');
    expect(st.body, path).toBe('rgb(244, 248, 246)');
    expect(st.root, path).toBe('rgb(244, 248, 246)');
    expect(st.top, path).toBe('rgb(4, 36, 31)');
    expect(st.side, path).toContain('rgb(4, 36, 31)');
    expect(st.h1, path).toBe('rgb(13, 27, 42)');
    if (st.input) expect(st.input, path).toBe('rgb(255, 255, 255)');
    if (st.card) expect(st.card, path).toBe('rgb(255, 255, 255)');
  }
});

test('reduced motion: transitions are off; otherwise buttons and menu items animate', async ({ page }, info) => {
  const s = await ensureSeed(page, info.project.name);
  const probe = () => page.evaluate(() => ({
    button: getComputedStyle(document.querySelector('.za .button')!).transitionDuration,
    side: getComputedStyle(document.querySelector('.za .za-side-nav a')!).transitionDuration,
    scroll: getComputedStyle(document.documentElement).scrollBehavior,
  }));
  await open(page, `/en/organizations/${s.org}/journal`);
  const normal = await probe();
  expect(normal.button).not.toBe('0s');
  expect(normal.side).not.toBe('0s');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, `/en/organizations/${s.org}/journal`);
  expect(await probe()).toEqual({ button: '0s', side: '0s', scroll: 'auto' });
});

test('focus is visible on the dark top bar, the side menu and the content', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard on desktop');
  const s = await ensureSeed(page, info.project.name);
  await open(page, `/en/organizations/${s.org}`);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  let inSide = 0;
  for (let i = 0; i < 18; i++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => {
      const el = document.activeElement!;
      const st = getComputedStyle(el);
      return { style: st.outlineStyle, width: parseFloat(st.outlineWidth), side: Boolean(el.closest('.za-side')) };
    });
    expect(f.style, `tab ${i}`).not.toBe('none');
    expect(f.width, `tab ${i}`).toBeGreaterThanOrEqual(2);
    if (f.side) inSide++;
  }
  expect(inSide).toBeGreaterThan(3);
});

// ---------- Görsel düzeltmeler (K106–K108) ----------

test('amounts are shown in the locale format (TR 1.500,00, EN 1,500.00); inputs keep the raw value', async ({ page }, info) => {
  const s = await ensureSeed(page, info.project.name);
  type Aging = { currency: string; totals: { total: string } };
  const ar = await call<Aging>(page, 'GET', `/v1/organizations/${s.org}/reports/ar-aging?asOf=${today()}`);
  const card = (key: string) => page.locator(`[data-card="${key}"] .za-card-value`);
  await open(page, `/tr/organizations/${s.org}`);
  await expect(card('receivable')).toHaveText(`${fmt(ar.totals.total, 'tr')} ${ar.currency}`);
  expect(fmt(ar.totals.total, 'tr')).toBe('1.500,00');
  await open(page, `/en/organizations/${s.org}`);
  await expect(card('receivable')).toHaveText(`1,500.00 ${ar.currency}`);

  const inv = await call<{ total: string; open: string; currency: string }>(page, 'GET', `/v1/organizations/${s.org}/invoices/${s.invoice}`);
  await open(page, `/tr/organizations/${s.org}/invoices/${s.invoice}`);
  await expect(page.getByTestId('inv-total')).toHaveText(`${fmt(inv.total, 'tr')} ${inv.currency}`);
  await expect(page.getByTestId('inv-total')).toHaveText('2.000,00 TRY');
  await expect(page.getByTestId('inv-open')).toHaveText('1.500,00');
  await expect(page.getByTestId('pay-amount')).toHaveValue(inv.open, { timeout: 5_000 });
  await expect(page.getByTestId('pay-amount')).toHaveValue('1500.00');

  await open(page, `/tr/organizations/${s.org}/journal/${s.entry}`);
  await expect(page.getByRole('cell', { name: '300,00', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: '300.00', exact: true })).toHaveCount(0);

  const is = await call<{ netIncome: string }>(page, 'GET', `/v1/organizations/${s.org}/reports/income-statement?from=2026-01-01&to=2026-12-31`);
  await open(page, `/tr/organizations/${s.org}/reports`);
  await page.getByTestId('report-from').fill('2026-01-01');
  await page.getByTestId('report-to').fill('2026-12-31');
  await expect(page.getByTestId('net-income')).toHaveText(fmt(is.netIncome, 'tr'));
});

test('audit log shows translated action names (TR and EN), not raw codes', async ({ page }, info) => {
  const s = await ensureSeed(page, info.project.name);
  // Tam denetim kaydı ekip sayfasında (K149); genel bakışta yalnız son hareketler.
  await open(page, `/tr/organizations/${s.org}/team`);
  await expect(page.locator('table [data-action="organization.created"]')).toHaveText('Organizasyon oluşturuldu');
  await expect(page.locator('table [data-action="journal.created"]').first()).toHaveText('Yevmiye kaydı oluşturuldu');
  const raw = await page.locator('[data-action]').evaluateAll((els) => els.filter((e) => /^[a-z_]+\.[a-z_]+$/.test(e.textContent?.trim() ?? '')).map((e) => e.textContent));
  expect(raw).toEqual([]);
  await open(page, `/en/organizations/${s.org}/team`);
  await expect(page.locator('table [data-action="organization.created"]')).toHaveText('Organization created');
  await expect(page.locator('table [data-action="journal.created"]').first()).toHaveText('Journal entry created');
});

test('table headers are not force-uppercased and align with their columns; report section headings are left-aligned', async ({ page }, info) => {
  test.setTimeout(180_000);
  const s = await ensureSeed(page, info.project.name);
  const o = `/tr/organizations/${s.org}`;
  const check = () => page.evaluate(() => {
    const side = (v: string) => (v === 'right' || v === 'end' ? 'right' : v === 'center' ? 'center' : 'left');
    const out: string[] = [];
    for (const table of document.querySelectorAll('.za-main table')) {
      const head = table.querySelector('thead tr');
      const row = table.querySelector('tbody tr');
      if (!head) continue;
      const ths = [...head.children] as HTMLElement[];
      for (const th of ths) {
        const st = getComputedStyle(th);
        if (st.textTransform !== 'none') out.push(`${th.textContent}: text-transform ${st.textTransform}`);
        if (st.fontVariantCaps !== 'normal') out.push(`${th.textContent}: font-variant-caps ${st.fontVariantCaps}`);
      }
      if (!row || ths.some((th) => (th as HTMLTableCellElement).colSpan > 1)) continue;
      const cells = [...row.children] as HTMLElement[];
      if (cells.length !== ths.length) continue;
      ths.forEach((th, i) => {
        const a = side(getComputedStyle(th).textAlign);
        const b = side(getComputedStyle(cells[i]!).textAlign);
        if (a !== b) out.push(`${th.textContent}: header ${a}, cells ${b}`);
      });
    }
    return out;
  });
  const problems: string[] = [];
  for (const path of [o, `${o}/team`, `${o}/journal`, `${o}/journal/${s.entry}`, `${o}/invoices`, `${o}/invoices/${s.invoice}`, `${o}/accounts`, `${o}/accounts/${s.cash}`, `${o}/aging`, `${o}/contacts`]) {
    await open(page, path);
    problems.push(...(await check()).map((p) => `${path}: ${p}`));
  }
  // Denetim kaydının "İşlem" başlığı: büyük harfe zorlanmaz, hücrelerle aynı (sol) hizada (tablo ekip sayfasında, K149).
  await open(page, `${o}/team`);
  const islem = page.locator('th', { hasText: 'İşlem' });
  await expect(islem).toHaveCount(1);
  expect(await islem.evaluate((el) => [getComputedStyle(el).textTransform, getComputedStyle(el).textAlign])).toEqual(['none', 'left']);
  // Kök neden: system-ui Türkçe harfleri (İ, ş, ı) içermeyen bir yazı tipine çözülünce bu harfler başka yazı tipinden
  // çiziliyor, "İş" ile "lem" farklı görünüyordu. Türkçe metinler tek bir platform yazı tipiyle çizilmeli (Chromium CDP).
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
  for (const selector of ['.za-main thead th:last-child', '.za-side-nav a[href$="/aging"] span', '.za-top .za-account button']) {
    // Dar ekranda yan menü kapalıdır (çizilmez); orada yalnız görünen metinler ölçülür.
    if (!(await page.locator(selector).first().isVisible())) { expect(info.project.name, selector).toBe('mobile'); continue; }
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    expect(nodeId, selector).toBeGreaterThan(0);
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    expect(fonts.map((f) => f.familyName), `${selector}: one font for all glyphs`).toHaveLength(1);
  }
  await cdp.detach();
  // Raporlar: bölüm başlıkları sola, tutarlar sağa.
  await open(page, `${o}/reports`);
  await page.getByTestId('report-from').fill('2026-01-01');
  await page.getByTestId('report-to').fill('2026-12-31');
  await expect(page.getByTestId('net-income')).toBeVisible();
  for (const tab of ['income-statement', 'balance-sheet', 'trial-balance', 'general-ledger']) {
    await page.getByTestId(`tab-${tab}`).click();
    // Sekmenin kendi tablosu çizilene kadar beklenir (veri istemci tarafında yüklenir).
    const ready: Record<string, string> = {
      'income-statement': '[data-testid="net-income"]', 'balance-sheet': '[data-testid="total-assets"]',
      'trial-balance': '[data-testid="report-body"] thead', 'general-ledger': '[data-testid="report-body"] th[colspan="5"]',
    };
    await expect(page.locator(ready[tab]!).first()).toBeVisible();
    problems.push(...(await check()).map((p) => `reports ${tab}: ${p}`));
    const sections = await page.locator('[data-testid="report-body"] th[colspan]').evaluateAll((els) => els
      .filter((el) => !el.querySelector('.num'))
      .map((el) => `${el.textContent}: ${getComputedStyle(el).textAlign}`));
    expect(sections.length, tab).toBeGreaterThan(0);
    for (const sct of sections) expect(sct, tab).toMatch(/: (left|start)$/);
    const amounts = await page.locator('[data-testid="report-body"] td:has(> .num), [data-testid="report-body"] th:has(> .num)').evaluateAll((els) => els.map((el) => getComputedStyle(el).textAlign));
    expect(amounts.length, tab).toBeGreaterThan(0);
    for (const a of amounts) expect(a, tab).toMatch(/^(right|end)$/);
  }
  expect(problems).toEqual([]);
});

// Uygulamanın alt bilgisindeki ayırıcı da geniş ekranda alt bilgi kabının tamamı kadar (K104).
test('app footer divider spans the footer container on wide screens (1920 px)', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'wide desktop viewport');
  const s = await ensureSeed(page, info.project.name);
  await page.setViewportSize({ width: 1920, height: 1080 });
  for (const path of ['/en/organizations', `/tr/organizations/${s.org}/journal`, '/en/account/security']) {
    await open(page, path);
    const m = await page.locator('.za .site-footer .footer-copy').evaluate((el) => {
      const grid = el.parentElement!.querySelector('.footer-grid')!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, gLeft: grid.left, gRight: grid.right, width: r.width, border: getComputedStyle(el).borderTopStyle };
    });
    expect(m.border, path).toBe('solid');
    expect(Math.abs(m.left - m.gLeft), `${path} left edge`).toBeLessThanOrEqual(1);
    expect(Math.abs(m.right - m.gRight), `${path} right edge`).toBeLessThanOrEqual(1);
    expect(m.width, path).toBeGreaterThan(1000);
  }
});

test.describe('accessibility (axe-core, WCAG 2.1 A/AA)', () => {
  test.use({ bypassCSP: true });
  for (const scheme of ['light', 'dark'] as const) {
    test(`app screens, ${scheme} scheme: no axe violations`, async ({ page }, info) => {
      test.setTimeout(300_000);
      const s = await ensureSeed(page, info.project.name);
      await page.emulateMedia({ colorScheme: scheme });
      const found: string[] = [];
      const paths: string[] = [];
      for (const l of ['en', 'tr']) {
        const o = `/${l}/organizations/${s.org}`;
        paths.push(`/${l}/organizations`, o, `${o}/journal`, `${o}/journal/${s.entry}`, `${o}/journal/new`, `${o}/invoices`, `${o}/invoices/${s.invoice}`,
          `${o}/invoices/${s.draftInvoice}`, `${o}/invoices/new?kind=sales`, `${o}/bills`, `${o}/documents`, `${o}/documents/new?kind=expense`,
          `${o}/contacts`, `${o}/accounts`, `${o}/accounts/${s.cash}`, `${o}/reports`, `${o}/aging`, `${o}/ledger-settings`,
          `/${l}/organizations/${s.empty}`, `/${l}/organizations/${s.empty}/journal`, `/${l}/account/security`);
      }
      const check = async (label: string) => {
        const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
        for (const v of result.violations) found.push(`${label}: ${v.id} (${v.impact}) ×${v.nodes.length} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
      };
      for (const p of paths) {
        await open(page, p);
        await check(p);
      }
      // Dar ekranda açık menü de denetlenir.
      if (info.project.name === 'mobile') {
        await open(page, `/en/organizations/${s.org}/journal`);
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
        await expect(page.locator('#za-side-menu')).toBeVisible();
        await check('mobile menu open');
      }
      // Oturumsuz davet ekranı.
      await page.context().clearCookies();
      for (const l of ['en', 'tr']) {
        await page.goto(`/${l}/invitations/accept?token=x`);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await check(`/${l}/invitations/accept`);
      }
      console.log(`axe app ${info.project.name} ${scheme}: ${found.length} violations on ${paths.length + 2} pages`);
      for (const f of found) console.log(`axe violation ${f}`);
      expect(found).toEqual([]);
    });
  }
});

test('screenshots: overview, journal, invoice, report and security; light and dark', async ({ page }, info) => {
  test.setTimeout(180_000);
  const s = await ensureSeed(page, info.project.name);
  await mkdir(shots, { recursive: true });
  const o = `/en/organizations/${s.org}`;
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    for (const [name, path] of [['overview', o], ['journal', `${o}/journal`], ['invoice', `${o}/invoices/${s.invoice}`], ['report', `${o}/reports`],
      ['security', '/en/account/security'], ['overview-tr', `/tr/organizations/${s.org}`]] as const) {
      await open(page, path);
      if (name === 'report') {
        await page.getByTestId('report-from').fill('2026-01-01');
        await page.getByTestId('report-to').fill('2026-12-31');
        await page.waitForLoadState('networkidle');
      }
      await page.screenshot({ path: join(shots, `app-${name}-${info.project.name}-${scheme}.png`), fullPage: true });
    }
  }
});

test('data export: owner sees the section, downloads a ZIP; screenshots TR desktop and EN mobile', async ({ page }, info) => {
  test.setTimeout(120_000);
  const s = await ensureSeed(page, info.project.name);
  await mkdir(shots, { recursive: true });
  const locale = info.project.name === 'mobile' ? 'en' : 'tr';
  await open(page, `/${locale}/organizations/${s.org}/ledger-settings`);
  const section = page.getByTestId('export-data');
  await expect(section).toBeVisible();
  await expect(section.getByRole('heading', { level: 2 })).toHaveText(locale === 'tr' ? 'Verileri dışa aktar' : 'Export data');
  await expect(page.getByTestId('export-estimate')).toContainText(locale === 'tr' ? 'kayıt' : 'records');
  const axe = await new AxeBuilder({ page }).include('[data-testid="export-data"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(scroll).toBeLessThanOrEqual(0);
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, `app-export-${locale}-${info.project.name}.png`), fullPage: true });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    section.getByRole('button', { name: locale === 'tr' ? 'Verileri dışa aktar' : 'Export data' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^accrora-export-[0-9a-f]{8}-\d{8}T\d{6}Z\.zip$/);
  const path = await download.path();
  const bytes = await readFile(path!);
  expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
  expect(bytes.includes(Buffer.from('manifest.json'))).toBe(true);
});
