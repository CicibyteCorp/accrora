// "Zümrüt" vitrin tasarımı (DECISIONS K94–K97): tanıtım ve giriş/kayıt sayfaları (site) grubunda, kendi yerleşimiyle
// ve yalnız `.zm` kapsamındaki stillerle (app/site.css); uygulama ekranları (app) grubunda kendi `.za` yerleşimiyle (K99,
// test/app-design.test.ts).
// Burada: dosya yerleşimi, stil kapsamı, satır içi stil/betik yokluğu, dış kaynak yokluğu, taslağa özgü parçaların
// (renk seçici, "Kayıt ekranı taslağı") yokluğu, örnek veri etiketi, koyu tema ve azaltılmış hareket kuralları ve
// CSS belirteçlerinden hesaplanan metin karşıtlığı (degradenin en kötü noktası dahil). Tarayıcıda yatay taşma, koyu
// tema, azaltılmış hareket ve axe: apps/e2e/tests/site-design.spec.ts; çizilmiş HTML: scripts/smoke/site-check.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readdir, readFile } from 'node:fs/promises';
import { locales } from '@accrora/i18n';

const T = { timeout: 15_000 };
const web = new URL('../', import.meta.url);
const read = (p: string) => readFile(new URL(p, web), 'utf8');

const SITE_PAGES = ['', 'features', 'about', 'contact', 'privacy', 'terms', 'cookies', 'sign-in', 'sign-up', 'forgot-password', 'reset-password'];
const APP_PAGES = ['organizations', 'account/security', 'invitations/accept'];

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const f of await readdir(new URL(dir, web), { recursive: true })) {
    if (/\.(ts|tsx)$/.test(f)) out.push(`${dir}${f}`);
  }
  return out;
}

/** Sitenin kaynak dosyaları: (site) sayfaları, site bileşenleri, giriş/kayıt formları ve Google düğmesi. */
async function siteSources(): Promise<string[]> {
  return [
    ...(await sources('app/[locale]/(site)/')),
    ...(await sources('components/site/')),
    'components/sign-in-form.tsx', 'components/sign-up-form.tsx', 'components/google-button.tsx',
    'components/forgot-password-form.tsx', 'components/reset-password-form.tsx', 'components/account-nav.tsx',
    'components/language-switcher.tsx', 'components/sign-out-button.tsx', 'app/[locale]/layout.tsx',
  ];
}

// ---------- CSS ayrıştırma ----------

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Üst düzey ve @media içindeki stil kurallarının seçicileri (@keyframes içi atlanır). */
function selectors(css: string): string[] {
  const out: string[] = [];
  const src = stripComments(css);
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
  walk(src);
  return out;
}

/** `.zm { … }` bloğundaki özel özellikler (--z-*). */
function zmTokens(css: string): Record<string, string> {
  const block = /(?:^|\n)\s*\.zm\s*\{([^}]*)\}/.exec(stripComments(css))?.[1];
  assert.ok(block, '.zm token block');
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/(--z-[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim().toLowerCase();
  return out;
}

/** Kuralın gövdesi (ilk eşleşen seçici). */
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
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
/** Degrade (CSS varsayılanı: sRGB'de doğrusal ara değer) boyunca ön plan rengine en düşük karşıtlık. */
export function gradientWorst(fg: Rgb, stops: readonly (readonly [Rgb, number])[]): { ratio: number; at: number } {
  let worst = { ratio: Infinity, at: 0 };
  for (let k = 0; k <= 1000; k++) {
    const t = k / 1000;
    let c: Rgb = stops[0]![0];
    for (let s = 0; s < stops.length - 1; s++) {
      const [a, pa] = stops[s]!;
      const [b, pb] = stops[s + 1]!;
      if (t >= pa && t <= pb) { const u = pb === pa ? 0 : (t - pa) / (pb - pa); c = a.map((v, i) => v + (b[i]! - v) * u) as Rgb; break; }
      if (t > pb) c = b;
    }
    const r = contrast(fg, c.map(Math.round) as Rgb);
    if (r < worst.ratio) worst = { ratio: r, at: t };
  }
  return worst;
}

test('contrast helper matches known WCAG values', T, () => {
  assert.equal(contrast(rgb('#000'), rgb('#fff')).toFixed(2), '21.00');
  assert.equal(contrast(rgb('#777777'), rgb('#ffffff')).toFixed(2), '4.48');
  // Açık zümrüt (#10b981) üzerinde beyaz yazı yetersizdir: taslaktaki düğme degradesi koyulaştırılmalıydı.
  assert.ok(contrast(rgb('#ffffff'), rgb('#10b981')) < 3);
  const w = gradientWorst(rgb('#ffffff'), [[rgb('#000000'), 0], [rgb('#ffffff'), 1]]);
  assert.ok(w.ratio < 1.01 && w.at > 0.99);
});

// ---------- Yerleşim ----------

test('marketing and auth pages live in the (site) group; app screens in the (app) group', T, async () => {
  for (const slug of SITE_PAGES) await access(new URL(`app/[locale]/(site)/${slug ? `${slug}/` : ''}page.tsx`, web));
  for (const p of APP_PAGES) await access(new URL(`app/[locale]/(app)/${p}/page.tsx`, web));
  const siteLayout = await read('app/[locale]/(site)/layout.tsx');
  assert.match(siteLayout, /className="zm"/, 'zm root class');
  assert.match(siteLayout, /data-palette="zumrut"/, 'Zümrüt palette marker');
  assert.match(siteLayout, /import '\.\.\/\.\.\/site\.css'/, 'site styles are loaded only by the site layout');
  assert.match(siteLayout, /id="main"/);
  const appLayout = await read('app/[locale]/(app)/layout.tsx');
  // Uygulama ekranları kendi Zümrüt yerleşimindedir (K99, app/app.css, `.za`); sitenin `.zm` kapsamını ve site.css'i kullanmaz.
  assert.match(appLayout, /className="za"/, 'app screens use the app design root');
  assert.doesNotMatch(appLayout, /\bzm\b|site\.css/, 'app layout does not use the site design');
  assert.match(appLayout, /id="main"/);
  const root = await read('app/[locale]/layout.tsx');
  assert.match(root, /<html lang=\{locale\}>/);
  assert.match(root, /href="#main"/, 'skip link on every page');
  assert.doesNotMatch(root, /site\.css/);
});

test('both layouts show the session-aware account menu (K85) and the language switcher', T, async () => {
  const nav = await read('components/account-nav.tsx');
  assert.match(nav, /nav\.organizations/);
  assert.match(nav, /nav\.security/);
  assert.match(nav, /<SignOutButton\b/);
  assert.match(nav, /nav\.signIn/);
  assert.match(nav, /nav\.signUp/);
  for (const layout of ['app/[locale]/(site)/layout.tsx', 'app/[locale]/(app)/layout.tsx']) {
    const src = await read(layout);
    assert.match(src, /hasSessionCookie\(/, layout);
    assert.doesNotMatch(src, /\.set\(|\.delete\(/, `${layout}: never sets a cookie`);
    assert.match(src, /<AccountNav\b/, layout);
    assert.match(src, /<LanguageSwitcher\b/, layout);
  }
  const siteLayout = await read('app/[locale]/(site)/layout.tsx');
  assert.match(siteLayout, /<SiteHeader\b|<ZmHeader\b/);
  // Hesap menüsü ve dil seçici üst çubuğa yerleşimden çocuk olarak verilir (yukarıda denetlendi).
  const header = await read('components/site/header.tsx');
  assert.match(header, /\{children\}/);
  assert.match(header, /nav\.site/);
  const footer = await read('components/site/footer.tsx');
  assert.match(footer, /legalLinks/);
  assert.match(footer, /copyrightLine\(/);
  assert.match(footer, /company\.email/);
  assert.match(footer, /company\.phoneHref/);
  assert.match(footer, /footer-copy/);
});

// ---------- Stil kapsamı ve CSP ----------

test('every site.css rule is scoped to the site design root (.zm); app screens are not restyled', T, async () => {
  const css = await read('app/site.css');
  const sel = selectors(css);
  assert.ok(sel.length > 50, 'site.css has the design rules');
  // `.zm` kökünün kendisi veya altı; `.zm-foo` gibi kök dışı bir sınıf kapsam sayılmaz.
  const bad = sel.filter((s) => !/^(\.zm(?=$|[\s:[.>+~])|html:has\(\.zm\)|body:has\(\.zm\))/.test(s));
  assert.deepEqual(bad, []);
  // Uygulama ekranlarının ortak sınıfları globals.css'te kalır ve tanıtım sınıfları oradan kaldırılır.
  const globals = await read('app/globals.css');
  for (const keep of ['.topbar', '.card', '.stack', '.button.primary', '.site-footer', '.google-button']) assert.ok(globals.includes(keep), keep);
});

test('no inline style, inline script, event-handler attribute or raw HTML in site sources', T, async () => {
  for (const f of await siteSources()) {
    const src = await read(f);
    assert.doesNotMatch(src, /\bstyle=\{|\bstyle="/, `${f}: style attribute`);
    assert.doesNotMatch(src, /dangerouslySetInnerHTML/, `${f}: raw HTML`);
    assert.doesNotMatch(src, /<script\b|<Script\b|next\/script/, `${f}: script`);
    assert.doesNotMatch(src, /\son[a-z]+="/, `${f}: string event handler`);
  }
  const csp = await read('lib/csp.ts');
  assert.match(csp, /'nonce-\$\{nonce\}'/, 'nonce CSP kept');
  assert.doesNotMatch(csp, /'unsafe-inline'\][^\n]*script|script-src[^\n]*unsafe-inline/, 'scripts never unsafe-inline');
});

test('no external fonts, stylesheets, images or other origins in the site styles and sources', T, async () => {
  for (const f of ['app/site.css', 'app/globals.css']) {
    const css = stripComments(await read(f));
    assert.doesNotMatch(css, /@import/, `${f}: @import`);
    assert.doesNotMatch(css, /url\(\s*['"]?(https?:)?\/\//i, `${f}: external url()`);
    assert.doesNotMatch(css, /@font-face/, `${f}: web font`);
  }
  for (const f of await siteSources()) {
    const src = await read(f);
    // Kendi kökü dışındaki tek düz metin adres gizlilik politikasındaki Google bağlantısıdır (içerik dosyasında).
    assert.doesNotMatch(src, /(src|href)=["'{`]+(https?:)?\/\//, `${f}: external resource`);
    assert.doesNotMatch(src, /fonts\.googleapis|fonts\.gstatic|googletagmanager|google-analytics|plausible|hotjar|segment\.io/, f);
  }
  const pkg = JSON.parse(await read('package.json')) as { dependencies: Record<string, string> };
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['@accrora/api-client', '@accrora/core', '@accrora/i18n', 'next', 'qrcode', 'react', 'react-dom'], 'no new dependency');
});

test('draft-only parts (colour picker, "Kayıt ekranı taslağı" heading) are not shipped', T, async () => {
  const texts = [...await Promise.all((await siteSources()).map(read)), await read('app/site.css'), await read('lib/site/content-tr.ts'), await read('lib/site/content-en.ts')];
  for (const t of texts) {
    assert.doesNotMatch(t, /Taslak rengi|Kayıt ekranı taslağı|Yeni kayıt sayfası böyle görünür|data-set|picker|aria-pressed|Gece moru|Mercan/i);
    assert.doesNotMatch(t, /\[data-p=|data-p="/);
  }
});

test('mockups are labelled as sample data in both languages', T, async () => {
  const { siteContent } = await import('../lib/site/content.ts');
  assert.equal(siteContent.tr.common.sample, 'Örnek veri');
  assert.equal(siteContent.en.common.sample, 'Sample data');
  const home = await read('app/[locale]/(site)/page.tsx');
  const samples = (home.match(/data-sample/g) ?? []).length;
  assert.ok(samples >= 7, `every mockup carries data-sample (${samples})`);
  // Örnek kişi adları "(örnek)" / "(sample)" ile işaretli.
  for (const locale of locales) {
    const mark = locale === 'tr' ? '(örnek)' : '(sample)';
    for (const [, name] of siteContent[locale].home.tiles.team.members) assert.ok(name.includes(mark), `${locale}: ${name}`);
    for (const [, who] of siteContent[locale].home.approval.steps) assert.ok(who.includes(mark) || !/[A-ZÇĞİÖŞÜ][a-zçğıöşü]+ \(/.test(who), `${locale}: ${who}`);
  }
});

test('home page sections exist in both languages with the same shape', T, async () => {
  const { siteContent } = await import('../lib/site/content.ts');
  const shape = (o: unknown): unknown => (Array.isArray(o) ? o.map(shape) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, shape(v)])) : typeof o);
  assert.deepEqual(shape(siteContent.tr.home), shape(siteContent.en.home));
  assert.deepEqual(shape(siteContent.tr.auth), shape(siteContent.en.auth));
  for (const locale of locales) {
    const h = siteContent[locale].home;
    assert.equal(h.headline.length, 3);
    assert.equal(h.flow.length, 4);
    assert.equal(h.security.items.length, 4);
    assert.equal(h.honest.length, 4);
    assert.ok(h.faq.length >= 4);
  }
});

// ---------- Koyu tema ve hareket ----------

test('site pages force a light colour scheme in dark mode and turn off motion when reduced motion is requested', T, async () => {
  const css = stripComments(await read('app/site.css'));
  assert.match(css, /html:has\(\.zm\)\s*\{[^}]*color-scheme:\s*light/, 'html colour scheme light');
  assert.match(css, /html:has\(\.zm\)\s*\{[^}]*background(-color)?:\s*#fff/, 'canvas white');
  assert.match(ruleBody(css, '.zm'), /color-scheme:\s*light/);
  const reduce = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?\}\s*)\}/.exec(css)?.[1] ?? '';
  assert.match(reduce, /animation:\s*none\s*!important/);
  assert.match(reduce, /transition:\s*none\s*!important/);
  assert.match(reduce, /scroll-behavior:\s*auto/);
  // Google düğmesi açık zeminde açık temalı kalır (K93 renkleri; site açık temaya sabit).
  assert.match(css, /\.zm \.google-button\s*\{[^}]*#ffffff/i);
});

// ---------- Alt bilgi ayırıcısı (K104) ----------

test('the site footer divider is not limited by the old app footer width (spans the container)', T, async () => {
  const css = await read('app/site.css');
  const body = ruleBody(css, '.zm .zm-copy');
  assert.match(body, /border-top:/);
  assert.match(body, /max-width:\s*none/, 'globals .footer-copy max-width (960px) is lifted inside the site');
  assert.match(body, /margin-left:\s*0/);
  assert.match(body, /margin-right:\s*0/);
});

// ---------- Karşıtlık ölçümü ----------

test('text contrast from the CSS tokens is at least 4.5:1, including the worst point of every gradient', T, async () => {
  const css = await read('app/site.css');
  const z = zmTokens(css);
  const c = (name: string) => { assert.ok(z[name], `token ${name}`); return rgb(z[name]!); };
  const results: [string, number][] = [];
  const need = (name: string, ratio: number, min: number) => { results.push([name, ratio]); assert.ok(ratio >= min, `${name}: ${ratio.toFixed(2)} < ${min}`); };
  const white = rgb('#ffffff');

  // Emerald paleti taslakla aynı.
  assert.equal(z['--z-deep'], '#04241f');
  assert.equal(z['--z-deep2'], '#0b4a3c');
  assert.equal(z['--z-a'], '#10b981');
  assert.equal(z['--z-b'], '#06b6d4');
  assert.equal(z['--z-c'], '#fbbf24');

  for (const bg of ['--z-paper', '--z-wash']) {
    need(`ink on ${bg}`, contrast(c('--z-ink'), c(bg)), 4.5);
    need(`soft on ${bg}`, contrast(c('--z-soft'), c(bg)), 4.5);
    need(`kicker on ${bg}`, contrast(c('--z-kicker'), c(bg)), 4.5);
    need(`link on ${bg}`, contrast(c('--z-link'), c(bg)), 4.5);
  }
  need('danger on paper', contrast(c('--z-danger'), c('--z-paper')), 4.5);
  for (const bg of ['--z-deep', '--z-deep2']) {
    need(`on-dark on ${bg}`, contrast(c('--z-on-dark'), c(bg)), 4.5);
    need(`on-dark-soft on ${bg}`, contrast(c('--z-on-dark-soft'), c(bg)), 4.5);
    need(`accent (c) on ${bg}`, contrast(c('--z-c'), c(bg)), 4.5);
    for (const hl of ['--z-hl1', '--z-hl2', '--z-hl3']) need(`headline ${hl} on ${bg}`, contrast(c(hl), c(bg)), 4.5);
  }
  // Beyaz yazılı degradeler: en kötü nokta.
  need('white on main button gradient (worst)', gradientWorst(white, [[c('--z-btn-from'), 0], [c('--z-btn-to'), 1]]).ratio, 4.5);
  need('white on CTA band gradient (worst)', gradientWorst(white, [[c('--z-deep2'), 0], [c('--z-btn-from'), 0.55], [c('--z-deep'), 1]]).ratio, 4.5);
  for (const k of ['k1', 'k2', 'k3']) need(`white on KPI ${k} gradient (worst)`, gradientWorst(white, [[c(`--z-${k}a`), 0], [c(`--z-${k}b`), 1]]).ratio, 4.5);
  for (const t of ['--z-ta1', '--z-ta2', '--z-av1', '--z-av2', '--z-av3']) need(`white on ${t}`, contrast(white, c(t)), 4.5);
  for (const tag of ['g', 'a', 'b', 's']) need(`tag ${tag}`, contrast(c(`--z-tag-${tag}-fg`), c(`--z-tag-${tag}-bg`)), 4.5);
  for (const tile of ['g', 'v', 'a', 's', 'r']) {
    need(`tile text on tile ${tile} (worst)`, gradientWorst(c('--z-tile-text'), [[c(`--z-tile-${tile}1`), 0], [c(`--z-tile-${tile}2`), 1]]).ratio, 4.5);
  }
  // Metin dışı: alan kenarı ve odak çerçevesi en az 3:1 (WCAG 1.4.11).
  need('field border on field background', contrast(c('--z-field-border'), c('--z-field-bg')), 3);
  need('focus ring on paper', contrast(c('--z-focus'), c('--z-paper')), 3);
  need('focus ring on wash', contrast(c('--z-focus'), c('--z-wash')), 3);
  for (const bg of ['--z-deep', '--z-deep2']) need(`focus ring (dark) on ${bg}`, contrast(c('--z-focus-dark'), c(bg)), 3);

  // Belirteçler gerçekten kullanılıyor: ana düğme ve yazı renkleri koyulaştırılmış belirteçlerden.
  const btn = ruleBody(css, '.zm .zm-btn-main');
  assert.match(btn, /var\(--z-btn-from\)/);
  assert.match(btn, /var\(--z-btn-to\)/);
  assert.doesNotMatch(btn, /var\(--z-a\)|var\(--z-b\)/, 'bright emerald/cyan never carries white text');
  assert.match(ruleBody(css, '.zm .button.primary'), /var\(--z-btn-from\)/);
  for (const [name, ratio] of results) console.log(`contrast ${name}: ${ratio.toFixed(2)}`);
});
