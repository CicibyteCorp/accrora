// Uygulama ekranlarının "Zümrüt" tasarımı (DECISIONS K99–K103): organizasyonlar ve altındaki her ekran, hesap
// güvenliği ve davet kabulü (app) grubunda, kendi yerleşimiyle (koyu zümrüt yan menü, özet kartları, durum etiketleri)
// ve yalnız `.za` kapsamındaki stillerle (app/app.css). Burada: yerleşim, stil kapsamı, satır içi stil/betik yokluğu,
// dış kaynak yokluğu, koyu tema ve azaltılmış hareket kuralları, CSS belirteçlerinden hesaplanan karşıtlık (degradenin
// en kötü noktası dahil), yan menünün etkin öğesi, durum etiketlerinin gerçek durumlardan eşlenmesi ve özet kartlarının
// yalnız API verisinden üretilmesi. Tarayıcıda: apps/e2e/tests/app-design.spec.ts; çizilmiş HTML: scripts/smoke/site-check.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readdir, readFile } from 'node:fs/promises';
import { catalogs, locales, type MessageKey } from '@accrora/i18n';
import { DocumentStatus, EntryStatus, InvoiceStatus, PaymentStatus } from '@accrora/api-client/contract';

const T = { timeout: 15_000 };
const web = new URL('../', import.meta.url);
const read = (p: string) => readFile(new URL(p, web), 'utf8');

const ORG = '11111111-2222-4333-8444-555555555555';

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const f of await readdir(new URL(dir, web), { recursive: true })) {
    if (/\.(ts|tsx)$/.test(f)) out.push(`${dir}${f}`);
  }
  return out;
}

/** Uygulama ekranlarının kaynakları: (app) sayfaları, ortak uygulama bileşenleri ve defter bileşenleri. */
async function appSources(): Promise<string[]> {
  const top = (await readdir(new URL('components/', web))).filter((f) => /\.tsx$/.test(f)).map((f) => `components/${f}`);
  return [
    ...(await sources('app/[locale]/(app)/')),
    ...(await sources('components/ledger/')),
    ...(await sources('components/app/')),
    ...(await sources('lib/app/')),
    ...top,
  ];
}

// ---------- CSS ayrıştırma ----------

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function selectors(css: string): string[] {
  const out: string[] = [];
  const walk = (s: string) => {
    let i = 0;
    while (i < s.length) {
      const open = s.indexOf('{', i);
      if (open < 0) break;
      const head = s.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < s.length && depth > 0) { if (s[j] === '{') depth++; else if (s[j] === '}') depth--; j++; }
      const body = s.slice(open + 1, j - 1);
      if (head.startsWith('@media') || head.startsWith('@supports')) walk(body);
      else if (!head.startsWith('@keyframes')) out.push(...head.split(',').map((x) => x.trim()).filter(Boolean));
      i = j;
    }
  };
  walk(stripComments(css));
  return out;
}

/** `.za { … }` bloğundaki özel özellikler. */
function zaBlock(css: string): Record<string, string> {
  const block = /(?:^|\n)\s*\.za\s*\{([^}]*)\}/.exec(stripComments(css))?.[1];
  assert.ok(block, '.za token block');
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim().toLowerCase();
  return out;
}

function ruleBody(css: string, selector: string): string {
  const src = stripComments(css);
  const re = new RegExp(`(?:^|[}\\s,])${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(?:,[^{]*)?\\{([^}]*)\\}`);
  return re.exec(src)?.[1] ?? '';
}

// ---------- Karşıtlık (WCAG 2.x göreli parlaklık) ----------

type Rgb = [number, number, number];
function rgb(hex: string): Rgb {
  const h = hex.trim().replace('#', '');
  assert.match(h, /^([0-9a-f]{3}|[0-9a-f]{6})$/i, `hex colour: ${hex}`);
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)) as Rgb;
}
const channel = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
function gradientWorst(fg: Rgb, stops: readonly (readonly [Rgb, number])[]): number {
  let worst = Infinity;
  for (let k = 0; k <= 1000; k++) {
    const t = k / 1000;
    let c: Rgb = stops[0]![0];
    for (let s = 0; s < stops.length - 1; s++) {
      const [a, pa] = stops[s]!;
      const [b, pb] = stops[s + 1]!;
      if (t >= pa && t <= pb) { const u = pb === pa ? 0 : (t - pa) / (pb - pa); c = a.map((v, i) => v + (b[i]! - v) * u) as Rgb; break; }
      if (t > pb) c = b;
    }
    worst = Math.min(worst, contrast(fg, c.map(Math.round) as Rgb));
  }
  return worst;
}

// ---------- Yerleşim ----------

test('app screens use the app design root (.za) with the app stylesheet; site design untouched', T, async () => {
  const layout = await read('app/[locale]/(app)/layout.tsx');
  assert.match(layout, /className="za"/, 'za root class');
  assert.match(layout, /data-palette="zumrut"/, 'Zümrüt palette marker');
  assert.match(layout, /import '\.\.\/\.\.\/app\.css'/, 'app styles are loaded only by the app layout');
  assert.doesNotMatch(layout, /\bzm\b|site\.css/, 'app layout does not use the site design scope');
  assert.match(layout, /id="main"/);
  assert.match(layout, /<AppSideNav\b/, 'side menu in the app layout');
  assert.match(layout, /signedIn && <AppSideNav\b/, 'side menu only with a session cookie (K85)');
  assert.match(layout, /<AccountNav\b/);
  assert.match(layout, /<LanguageSwitcher\b/);
  assert.match(layout, /<SiteFooter\b/);
  assert.match(layout, /hasSessionCookie\(/);
  assert.doesNotMatch(layout, /\.set\(|\.delete\(/, 'never sets a cookie');
  const siteLayout = await read('app/[locale]/(site)/layout.tsx');
  assert.doesNotMatch(siteLayout, /app\.css|\bza\b/, 'site layout does not load the app design');
  const root = await read('app/[locale]/layout.tsx');
  assert.doesNotMatch(root, /app\.css|site\.css/);
});

test('every app.css rule is scoped to the app design root (.za)', T, async () => {
  const css = await read('app/app.css');
  const sel = selectors(css);
  assert.ok(sel.length > 60, `app.css has the design rules (${sel.length})`);
  const bad = sel.filter((s) => !/^(\.za(?=$|[\s:[.>+~])|html:has\(\.za\)|body:has\(\.za\))/.test(s));
  assert.deepEqual(bad, []);
  // Site tasarımı kendi kapsamında kalır; iki dosya birbirinin kökünü kullanmaz.
  const site = stripComments(await read('app/site.css'));
  assert.doesNotMatch(site, /\.za\b/);
  assert.doesNotMatch(stripComments(css), /\.zm\b/);
});

test('no inline style, inline script, event-handler attribute or raw HTML in app sources', T, async () => {
  const files = await appSources();
  assert.ok(files.length > 30, `app sources found (${files.length})`);
  for (const f of files) {
    const src = await read(f);
    assert.doesNotMatch(src, /\bstyle=\{|\bstyle="/, `${f}: style attribute`);
    assert.doesNotMatch(src, /dangerouslySetInnerHTML/, `${f}: raw HTML`);
    assert.doesNotMatch(src, /<script\b|<Script\b|next\/script/, `${f}: script`);
    assert.doesNotMatch(src, /\son[a-z]+="/, `${f}: string event handler`);
  }
  const csp = await read('lib/csp.ts');
  assert.match(csp, /'nonce-\$\{nonce\}'/, 'nonce CSP kept');
});

test('no external fonts, stylesheets, images or origins in the app styles and sources; no new dependency', T, async () => {
  const css = stripComments(await read('app/app.css'));
  assert.doesNotMatch(css, /@import/);
  assert.doesNotMatch(css, /url\(/, 'no url() at all: icons are inline SVG');
  assert.doesNotMatch(css, /@font-face/);
  for (const f of await appSources()) {
    const src = await read(f);
    assert.doesNotMatch(src, /(src|href)=["'{`]+(https?:)?\/\//, `${f}: external resource`);
    assert.doesNotMatch(src, /fonts\.googleapis|fonts\.gstatic|googletagmanager|google-analytics|plausible|hotjar|segment\.io/, f);
  }
  const icons = await read('components/app/icons.tsx');
  assert.match(icons, /<svg\b/);
  assert.match(icons, /aria-hidden="true"/);
  assert.doesNotMatch(icons, /<img\b|<use\b|href=/, 'icons are local inline SVG paths');
  const pkg = JSON.parse(await read('package.json')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['@accrora/api-client', '@accrora/core', '@accrora/i18n', 'next', 'qrcode', 'react', 'react-dom']);
  assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ['@types/node', '@types/qrcode', '@types/react', '@types/react-dom', 'typescript']);
});

test('the old in-page ledger sub-menu is replaced by the side menu on every org screen', T, async () => {
  for (const f of [...(await sources('components/ledger/')), 'components/organization-detail.tsx']) {
    const src = await read(f);
    assert.doesNotMatch(src, /<LedgerNav\b/, `${f}: LedgerNav`);
  }
  const common = await read('components/ledger/common.tsx');
  assert.doesNotMatch(common, /export function LedgerNav/);
});

// ---------- Koyu tema ve hareket ----------

test('app screens force a light colour scheme in dark mode and turn off motion when reduced motion is requested', T, async () => {
  const css = stripComments(await read('app/app.css'));
  assert.match(css, /html:has\(\.za\)\s*\{[^}]*color-scheme:\s*light/, 'html colour scheme light');
  assert.match(css, /body:has\(\.za\)\s*\{[^}]*background(-color)?:/, 'body canvas set');
  const z = zaBlock(css);
  assert.match(ruleBody(css, '.za'), /color-scheme:\s*light/);
  // globals.css'in koyu tema değişkenleri .za içinde açık değerlerle yeniden tanımlanır (ortak sınıflar koyulaşmaz).
  for (const v of ['--bg', '--surface', '--text', '--muted', '--border', '--accent', '--accent-text', '--danger']) assert.ok(z[v], `.za redefines ${v}`);
  assert.equal(z['--surface'], '#ffffff');
  const reduce = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?\}\s*)\}/.exec(css)?.[1] ?? '';
  assert.match(reduce, /\.za \*/);
  assert.match(reduce, /animation:\s*none\s*!important/);
  assert.match(reduce, /transition:\s*none\s*!important/);
  assert.match(reduce, /scroll-behavior:\s*auto/);
  // Dar ekranda yan menü daraltılır; açık olduğu yalnız sınıfla belirlenir (betik yalnız aria-expanded ve sınıfı değiştirir).
  assert.match(css, /@media \(max-width: 900px\)[\s\S]*\.za \.za-side-nav\s*\{[^}]*display:\s*none/);
  assert.match(css, /\.za \.za-side-nav\.za-open\s*\{[^}]*display:\s*block/);
  assert.match(css, /\.za \.za-menu-toggle\s*\{[^}]*display:\s*none/, 'toggle hidden on wide screens');
});

// ---------- Karşıtlık ölçümü ----------

test('app text contrast from the CSS tokens is at least 4.5:1, including the worst point of every gradient', T, async () => {
  const css = await read('app/app.css');
  const z = zaBlock(css);
  const c = (name: string) => { assert.ok(z[name], `token ${name}`); return rgb(z[name]!); };
  const results: [string, number][] = [];
  const need = (name: string, ratio: number, min: number) => { results.push([name, ratio]); assert.ok(ratio >= min, `${name}: ${ratio.toFixed(2)} < ${min}`); };
  const white = rgb('#ffffff');

  // Zümrüt paleti sitenin ve taslağın değerleri.
  assert.equal(z['--za-deep'], '#04241f');
  assert.equal(z['--za-deep2'], '#0b4a3c');
  assert.equal(z['--za-a'], '#10b981');
  assert.equal(z['--za-b'], '#06b6d4');
  assert.equal(z['--za-c'], '#fbbf24');

  for (const bg of ['--za-paper', '--za-canvas', '--za-wash']) {
    need(`ink on ${bg}`, contrast(c('--za-ink'), c(bg)), 4.5);
    need(`soft on ${bg}`, contrast(c('--za-soft'), c(bg)), 4.5);
    need(`link on ${bg}`, contrast(c('--za-link'), c(bg)), 4.5);
    need(`danger on ${bg}`, contrast(c('--za-danger'), c(bg)), 4.5);
  }
  need('danger on error box', contrast(c('--za-danger'), c('--za-error-bg')), 4.5);
  need('ink on warning box', contrast(c('--za-ink'), c('--za-warn-bg')), 4.5);
  need('ink on field', contrast(c('--za-ink'), c('--za-field-bg')), 4.5);
  // Koyu üst çubuk, alt bilgi ve yan menü (degrade, en kötü nokta).
  for (const fg of ['--za-on-dark', '--za-on-dark-soft']) {
    need(`${fg} on top bar`, contrast(c(fg), c('--za-deep')), 4.5);
    need(`${fg} on side menu gradient (worst)`, gradientWorst(c(fg), [[c('--za-deep'), 0], [c('--za-deep2'), 1]]), 4.5);
  }
  need('active side item (white on --za-side-active)', contrast(white, c('--za-side-active')), 4.5);
  need('hovered side item (white on --za-side-hover)', contrast(white, c('--za-side-hover')), 4.5);
  // Beyaz yazılı degradeler: ana düğme ve özet kartları.
  need('white on main button gradient (worst)', gradientWorst(white, [[c('--za-btn-from'), 0], [c('--za-btn-to'), 1]]), 4.5);
  for (const k of ['k1', 'k2', 'k3', 'k4']) need(`white on card ${k} gradient (worst)`, gradientWorst(white, [[c(`--za-${k}a`), 0], [c(`--za-${k}b`), 1]]), 4.5);
  // Durum etiketleri.
  for (const tone of ['g', 'a', 'b', 's', 'r', 'v']) need(`badge ${tone}`, contrast(c(`--za-tag-${tone}-fg`), c(`--za-tag-${tone}-bg`)), 4.5);
  // Metin dışı: alan kenarı ve odak çerçevesi en az 3:1.
  need('field border on field background', contrast(c('--za-field-border'), c('--za-field-bg')), 3);
  need('field border on paper', contrast(c('--za-field-border'), c('--za-paper')), 3);
  for (const bg of ['--za-paper', '--za-canvas', '--za-wash']) need(`focus ring on ${bg}`, contrast(c('--za-focus'), c(bg)), 3);
  need('focus ring (dark) on top bar', contrast(c('--za-focus-dark'), c('--za-deep')), 3);
  need('focus ring (dark) on side menu gradient (worst)', gradientWorst(c('--za-focus-dark'), [[c('--za-deep'), 0], [c('--za-deep2'), 1]]), 3);
  need('focus ring (dark) on active side item', contrast(c('--za-focus-dark'), c('--za-side-active')), 3);

  // Belirteçler gerçekten kullanılıyor.
  assert.match(ruleBody(css, '.za .button.primary'), /var\(--za-btn-from\)[\s\S]*var\(--za-btn-to\)/);
  assert.doesNotMatch(ruleBody(css, '.za .button.primary'), /var\(--za-a\)|var\(--za-b\)/, 'bright emerald/cyan never carries white text');
  assert.match(ruleBody(css, '.za .za-side'), /linear-gradient\([^)]*var\(--za-deep\)[^)]*var\(--za-deep2\)/);
  for (const k of ['k1', 'k2', 'k3', 'k4']) assert.match(ruleBody(css, `.za .za-card-${k}`), new RegExp(`var\\(--za-${k}a\\)[\\s\\S]*var\\(--za-${k}b\\)`));
  for (const tone of ['g', 'a', 'b', 's', 'r', 'v']) {
    const body = ruleBody(css, `.za .za-badge-${tone}`);
    assert.match(body, new RegExp(`var\\(--za-tag-${tone}-fg\\)`), `badge ${tone} fg`);
    assert.match(body, new RegExp(`var\\(--za-tag-${tone}-bg\\)`), `badge ${tone} bg`);
  }
  for (const [name, ratio] of results) console.log(`contrast ${name}: ${ratio.toFixed(2)}`);
});

test('every text colour in app.css comes from a measured token (axe cannot check text on gradients)', T, async () => {
  // Mutasyon bulgusu: yan menüdeki etiket rengi düz bir değerle düşük karşıtlığa çekildiğinde axe yakalamadı (degrade
  // zeminli metni "incelenmeli" sayar). Bu yüzden .za içindeki her `color:` yukarıda ölçülen --za-* belirteçlerinden biri.
  const src = stripComments(await read('app/app.css'));
  const bad: string[] = [];
  for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1]!.trim();
    if (/^(html|body):has\(\.za\)/.test(sel)) continue;
    for (const d of m[2]!.matchAll(/(?:^|[;\s])color:\s*([^;]+)/g)) {
      const v = d[1]!.trim();
      if (!/^(var\(--za-[a-z0-9-]+\)|inherit|currentColor)$/.test(v)) bad.push(`${sel}: color ${v}`);
    }
  }
  assert.deepEqual(bad, []);
});

// ---------- Yan menü ----------

test('side menu items and the active item (aria-current) follow the path', T, async () => {
  const { appNav, orgIdFromPath } = await import('../lib/app/nav.ts');
  assert.equal(orgIdFromPath(`/en/organizations/${ORG}/journal/new`), ORG);
  assert.equal(orgIdFromPath('/en/organizations'), null);
  assert.equal(orgIdFromPath('/en/organizations/not-a-uuid'), null);
  assert.equal(orgIdFromPath('/tr/account/security'), null);

  const base = `/en/organizations/${ORG}`;
  const overview = appNav('en', base);
  assert.ok(overview.org, 'org section inside an organization');
  assert.deepEqual(overview.org.map((i) => i.href), [
    base, `${base}/team`, `${base}/company`, `${base}/documents`, `${base}/invoices`, `${base}/bills`, `${base}/contacts`, `${base}/accounts`,
    `${base}/journal`, `${base}/reports`, `${base}/aging`, `${base}/ledger-settings`,
  ]);
  assert.deepEqual(overview.general.map((i) => i.href), ['/en/organizations', '/en/clients', '/en/account/profile', '/en/account/security']);
  const current = (nav: ReturnType<typeof appNav>) => [...(nav.org ?? []), ...nav.general].filter((i) => i.current).map((i) => [i.key, i.current]);
  assert.deepEqual(current(overview), [['overview', 'page']]);
  assert.deepEqual(current(appNav('en', `${base}/journal`)), [['journal', 'page']]);
  assert.deepEqual(current(appNav('en', `${base}/journal/new`)), [['journal', 'true']], 'sub-page marks its section');
  assert.deepEqual(current(appNav('en', `${base}/journal/${ORG}/edit`)), [['journal', 'true']]);
  assert.deepEqual(current(appNav('tr', `/tr/organizations/${ORG}/accounts/${ORG}`)), [['accounts', 'true']]);
  assert.deepEqual(current(appNav('en', `${base}/reports/`)), [['reports', 'page']], 'trailing slash');
  assert.deepEqual(current(appNav('en', '/en/organizations')), [['organizations', 'page']]);
  assert.deepEqual(current(appNav('en', '/en/account/security')), [['security', 'page']]);
  assert.deepEqual(current(appNav('en', '/en/invitations/accept')), []);
  assert.equal(appNav('en', '/en/organizations').org, null, 'no org section outside an organization');
  // Etiketler iki dilde var; organizasyon menüsü eski alt menüdeki sayfaların hepsini taşır.
  for (const locale of locales) {
    for (const item of [...(appNav(locale, `/${locale}/organizations/${ORG}`).org ?? []), ...appNav(locale, `/${locale}/organizations`).general]) {
      assert.ok(item.label in catalogs[locale], `${locale}: ${item.label}`);
      assert.ok(item.href.startsWith(`/${locale}/`), item.href);
    }
  }
});

test('side menu component: labelled nav, collapsible toggle with aria-expanded/aria-controls, Escape closes', T, async () => {
  const src = await read('components/app/side-nav.tsx');
  assert.match(src, /^'use client';/);
  assert.match(src, /usePathname\(/);
  assert.match(src, /appNav\(/);
  assert.match(src, /<nav\b[^>]*id="za-side-menu"/);
  assert.match(src, /<nav\b[^>]*aria-label=\{t\(locale, 'app\.nav\.label'\)\}/);
  assert.match(src, /<button\b[^>]*aria-controls="za-side-menu"/);
  assert.match(src, /aria-expanded=\{open\}/);
  assert.match(src, /aria-current=\{item\.current\}/);
  assert.match(src, /'Escape'/);
  assert.match(src, /\.focus\(\)/, 'focus returns to the toggle');
  assert.match(src, /za-open/);
  assert.doesNotMatch(src, /app\.nav\.label'\)[^\n]*(Account|Hesap)/);
  for (const locale of locales) {
    for (const key of ['app.nav.label', 'app.nav.menu', 'app.nav.overview', 'app.nav.organization', 'app.nav.general'] as MessageKey[]) {
      assert.ok(key in catalogs[locale], `${locale}: ${key}`);
    }
    // Menü adı "Hesap"/"Account" menüsüyle karışmaz (Playwright adla arar).
    assert.doesNotMatch(catalogs[locale]['app.nav.label' as MessageKey], /Hesap|Account/);
  }
});

// ---------- Durum etiketleri ----------

test('status badges are mapped from every real API state with a label in both languages', T, async () => {
  const { STATUS_TONES, statusTone, statusLabelKey } = await import('../lib/app/status.ts');
  const kinds = [
    ['entry', EntryStatus.options],
    ['document', DocumentStatus.options],
    ['invoice', InvoiceStatus.options],
    ['payment', PaymentStatus.options],
    ['account', ['active', 'archived']],
  ] as const;
  for (const [kind, states] of kinds) {
    for (const s of states) {
      assert.ok(Object.hasOwn(STATUS_TONES, s), `${kind}.${s} has an explicit tone`);
      const key = statusLabelKey(kind, s);
      for (const locale of locales) assert.ok(key in catalogs[locale], `${locale}: ${key}`);
    }
  }
  // Anlamlı renkler: taslak nötr, onay bekleyen amber, onaylı/kesilmiş mavi, kesinleşmiş/ödenmiş yeşil, iptal kırmızı.
  assert.equal(statusTone('draft'), 's');
  assert.equal(statusTone('pending_approval'), 'a');
  assert.equal(statusTone('approved'), 'b');
  assert.equal(statusTone('posted'), 'g');
  assert.equal(statusTone('issued'), 'b');
  assert.equal(statusTone('partially_paid'), 'a');
  assert.equal(statusTone('paid'), 'g');
  assert.equal(statusTone('credited'), 'v');
  assert.equal(statusTone('void_pending'), 'a');
  assert.equal(statusTone('voided'), 'r');
  assert.equal(statusTone('overdue'), 'r');
  assert.equal(statusTone('archived'), 's');
  assert.equal(statusTone('active'), 'g');
  // Etiket metinleri mevcut ekranlarla aynı anahtarlardan (davranış değişmez).
  assert.equal(statusLabelKey('entry', 'posted'), 'ledger.status.posted');
  assert.equal(statusLabelKey('document', 'voided'), 'doc.status.voided');
  assert.equal(statusLabelKey('document', 'posted'), 'ledger.status.posted');
  assert.equal(statusLabelKey('invoice', 'partially_paid'), 'inv.status.partially_paid');
  assert.equal(statusLabelKey('payment', 'posted'), 'inv.status.posted');
  assert.equal(statusLabelKey('account', 'archived'), 'ledger.account.archived');
  // Ekranlar durumu etiketle gösterir.
  for (const f of ['components/ledger/journal-list.tsx', 'components/ledger/journal-detail.tsx', 'components/ledger/documents.tsx',
    'components/ledger/document-detail.tsx', 'components/ledger/invoicing.tsx', 'components/ledger/accounts.tsx']) {
    assert.match(await read(f), /<StatusBadge\b/, f);
  }
  assert.match(await read('components/ledger/invoicing.tsx'), /<OverdueBadge\b/);
  const ui = await read('components/app/ui.tsx');
  assert.match(ui, /data-status=\{status\}/);
  assert.match(ui, /za-badge-\$\{/);
});

// ---------- Özet kartları ----------

type Cards = { key: string; value: string; currency?: string }[];
const view = (cards: Cards) => cards.map((c) => [c.key, c.value, c.currency ?? null]);

test('summary cards come only from API data and are absent when the data is empty', T, async () => {
  const cards = await import('../lib/app/cards.ts');
  const entry = (status: string) => ({ status }) as never;
  assert.deepEqual(cards.journalCards([]), []);
  assert.deepEqual(view(cards.journalCards([entry('posted'), entry('draft'), entry('posted'), entry('pending_approval'), entry('approved')])), [
    ['entries', '5', null], ['posted', '2', null], ['draft', '1', null], ['pending', '2', null],
  ]);
  const doc = (kind: string, status: string) => ({ kind, status }) as never;
  assert.deepEqual(cards.documentCards([]), []);
  assert.deepEqual(view(cards.documentCards([doc('expense', 'posted'), doc('expense', 'draft'), doc('income', 'posted')])), [
    ['expenses', '2', null], ['income', '1', null], ['draft', '1', null],
  ]);

  const aging = (total: string, contacts: number) => ({
    currency: 'TRY', contacts: Array.from({ length: contacts }, () => ({})),
    totals: { current: '10.00', days_1_30: '0.00', days_31_60: total, days_61_90: '0.00', days_over_90: '5.00', total },
  }) as never;
  const inv = (status: string, overdue: boolean) => ({ status, overdue }) as never;
  assert.deepEqual(cards.invoiceCards([], aging('1.00', 1)), [], 'no invoices: no cards');
  assert.deepEqual(view(cards.invoiceCards([inv('issued', true), inv('draft', false), inv('paid', false)], aging('1400.00', 1))), [
    ['count', '3', null], ['open', '1400.00', 'TRY'], ['overdue', '1', null], ['draft', '1', null],
  ]);
  assert.deepEqual(view(cards.invoiceCards([inv('draft', false)], aging('0.00', 0))), [['count', '1', null], ['overdue', '0', null], ['draft', '1', null]],
    'no open items: no open-balance card');
  assert.deepEqual(view(cards.invoiceCards([inv('draft', false)], null)), [['count', '1', null], ['overdue', '0', null], ['draft', '1', null]],
    'aging unavailable: no open-balance card');

  assert.deepEqual(cards.agingCards(aging('0.00', 0)), []);
  assert.deepEqual(view(cards.agingCards(aging('1400.00', 2))), [['total', '1400.00', 'TRY'], ['current', '10.00', 'TRY'], ['over90', '5.00', 'TRY']]);

  const members = [{}, {}] as never[];
  assert.deepEqual(view(cards.overviewCards({ members, invitations: [], manager: true, receivable: aging('0.00', 0), payable: null })), [['members', '2', null]]);
  assert.deepEqual(view(cards.overviewCards({ members, invitations: [{}] as never[], manager: true, receivable: aging('1500.00', 1), payable: aging('500.00', 1) })), [
    ['members', '2', null], ['invitations', '1', null], ['receivable', '1500.00', 'TRY'], ['payable', '500.00', 'TRY'],
  ]);
  assert.deepEqual(view(cards.overviewCards({ members, invitations: [{}] as never[], manager: false, receivable: null, payable: null })), [['members', '2', null]],
    'invitations card only for managers');

  const row = (amount: string) => ({ code: '1', name: 'x', amount, archived: false });
  assert.deepEqual(cards.reportCards('income-statement', { currency: 'TRY', income: [], expenses: [], totalIncome: '0.00', totalExpenses: '0.00', netIncome: '0.00' } as never), []);
  assert.deepEqual(view(cards.reportCards('income-statement', { currency: 'TRY', income: [row('2000.00')], expenses: [row('1250.50')], totalIncome: '2000.00', totalExpenses: '1250.50', netIncome: '749.50' } as never)), [
    ['income', '2000.00', 'TRY'], ['expenses', '1250.50', 'TRY'], ['net', '749.50', 'TRY'],
  ]);
  const zeroEquity = [{ accountId: null, code: null, name: 'r', type: 'equity', archived: false, amount: '0.00', computed: 'retained_earnings' }];
  assert.deepEqual(cards.reportCards('balance-sheet', { currency: 'TRY', assets: [], liabilities: [], equity: zeroEquity, totalAssets: '0.00', totalLiabilities: '0.00', totalEquity: '0.00' } as never), []);
  assert.deepEqual(view(cards.reportCards('balance-sheet', { currency: 'TRY', assets: [row('5.00')], liabilities: [], equity: zeroEquity, totalAssets: '5.00', totalLiabilities: '0.00', totalEquity: '5.00' } as never)), [
    ['assets', '5.00', 'TRY'], ['liabilities', '0.00', 'TRY'], ['equity', '5.00', 'TRY'],
  ]);
  assert.deepEqual(cards.reportCards('trial-balance', { currency: 'TRY', rows: [], totalDebit: '0.00', totalCredit: '0.00' } as never), []);
  assert.deepEqual(view(cards.reportCards('trial-balance', { currency: 'TRY', rows: [{}], totalDebit: '9.00', totalCredit: '9.00' } as never)), [
    ['debit', '9.00', 'TRY'], ['credit', '9.00', 'TRY'],
  ]);
  assert.deepEqual(cards.reportCards('general-ledger', { currency: 'TRY', accounts: [{}] } as never), [], 'no summary for the general ledger');

  assert.deepEqual(view(cards.invoiceDetailCards({ kind: 'sales', currency: 'TRY', total: '2400.00', paid: '1000.00', open: '1400.00' } as never)), [
    ['total', '2400.00', 'TRY'], ['paid', '1000.00', 'TRY'], ['open', '1400.00', 'TRY'],
  ]);
  assert.deepEqual(view(cards.invoiceDetailCards({ kind: 'credit_note', currency: 'TRY', total: '100.00', paid: '0.00', open: '0.00' } as never)), [['total', '100.00', 'TRY']]);

  // Her kart etiketi iki dilde var.
  const all = [
    ...cards.journalCards([entry('posted')]), ...cards.documentCards([doc('expense', 'posted')]),
    ...cards.invoiceCards([inv('issued', true)], aging('1.00', 1)), ...cards.agingCards(aging('1.00', 1)),
    ...cards.overviewCards({ members, invitations: [{}] as never[], manager: true, receivable: aging('1.00', 1), payable: aging('1.00', 1) }),
    ...cards.invoiceDetailCards({ kind: 'sales', currency: 'TRY', total: '1', paid: '1', open: '0' } as never),
  ];
  for (const card of all) for (const locale of locales) assert.ok(card.label in catalogs[locale], `${locale}: ${card.label}`);
  for (const card of all) assert.match(card.tone, /^k[1-4]$/);
});

test('screens render summary cards, empty states and scrollable tables through shared components', T, async () => {
  const ui = await read('components/app/ui.tsx');
  assert.match(ui, /export function SummaryCards\b/);
  assert.match(ui, /if \(cards\.length === 0\) return null/, 'no data: no cards');
  assert.match(ui, /data-card=\{card\.key\}/);
  assert.match(ui, /export function EmptyState\b/);
  assert.match(ui, /export function TableScroll\b/);
  assert.match(ui, /tabIndex=\{0\}/, 'scrollable table region is keyboard reachable');
  for (const [f, fn] of [
    ['components/organization-detail.tsx', 'overviewCards'], ['components/ledger/journal-list.tsx', 'journalCards'],
    ['components/ledger/documents.tsx', 'documentCards'], ['components/ledger/invoicing.tsx', 'invoiceCards'],
    ['components/ledger/invoicing.tsx', 'agingCards'], ['components/ledger/invoicing.tsx', 'invoiceDetailCards'],
    ['components/ledger/reports.tsx', 'reportCards'],
  ] as const) assert.match(await read(f), new RegExp(`${fn}\\(`), `${f}: ${fn}`);
  // Her tablo kendi kaydırma kabında: sayfa 375 px'te yatay kaymaz.
  for (const f of [...(await sources('components/ledger/')), 'components/organization-detail.tsx']) {
    const src = await read(f);
    const tables = (src.match(/<table\b/g) ?? []).length;
    const wrapped = (src.match(/<TableScroll\b/g) ?? []).length;
    assert.ok(wrapped >= 1 || tables === 0, `${f}: tables are wrapped`);
    assert.doesNotMatch(src, /className="scroll"/, `${f}: use TableScroll`);
  }
  for (const f of ['components/ledger/journal-list.tsx', 'components/ledger/documents.tsx', 'components/ledger/invoicing.tsx', 'components/ledger/contacts.tsx', 'components/organizations.tsx']) {
    assert.match(await read(f), /<EmptyState\b/, `${f}: empty state`);
  }
  for (const locale of locales) assert.ok('app.cards.label' in catalogs[locale]);
});

test('app pages exist where the design applies (TR and EN routes share the files)', T, async () => {
  for (const p of ['organizations', 'organizations/[id]', 'organizations/[id]/journal', 'organizations/[id]/invoices/[invoiceId]', 'organizations/[id]/reports',
    'organizations/[id]/aging', 'account/security', 'invitations/accept']) {
    await access(new URL(`app/[locale]/(app)/${p}/page.tsx`, web));
  }
});
