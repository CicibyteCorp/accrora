// Tanıtım sitesi duman testi (DECISIONS K80–K84). İki web süreci:
//   - üretim dışı (PUBLIC_WEB_URL=http://127.0.0.1:8060): her sayfa noindex, robots.txt her şeyi yasaklar
//   - üretim kipi (PUBLIC_WEB_URL=https://accrora.cicibyte.com, 127.0.0.1:8064): tanıtım sayfaları dizinlenir
// Her sayfa TR ve EN'de 200, doğru lang/hreflang, her <script> nonce'lu, dış kaynak yok, yasaklı ifade yok,
// alt bilgideki yasal bağlantılar 200, özellikler sayfası koddan doğrulanan listeyle aynı.
const dev = 'http://127.0.0.1:8060';
const prodLocal = 'http://127.0.0.1:8064';
const PROD = 'https://accrora.cicibyte.com';
const locales = ['tr', 'en'];
const slugs = ['', 'features', 'about', 'contact', 'privacy', 'terms', 'cookies', 'account-deletion'];
// Rehberler (K141–K146): dizin ve 13 rehber; aynı denetimler (200, lang, hreflang, nonce, yasaklı ifade, dizinleme).
const GUIDES = [
  'getting-started', 'chart-of-accounts', 'journal-approval', 'period-lock', 'contacts', 'income-expenses',
  'invoices-payments', 'reports-csv', 'data-export', 'import', 'team-roles', 'security-2fa', 'support-tickets',
];
slugs.push('guides', ...GUIDES.map((g) => `guides/${g}`));
// Muhasebeci ve mali müşavir rehberi (K158–K161): herkese açık site sayfası, aynı denetimler.
slugs.push('directory');
const FEATURES = [
  'ledger', 'chart-of-accounts', 'journal-approval', 'period-lock', 'contacts', 'income-expense-receipts',
  'sales-invoices', 'credit-notes', 'supplier-bills', 'payments', 'pdf-invoices', 'aging', 'reports',
  'csv-export', 'teams', 'two-factor', 'languages',
];
const FORBIDDEN = [
  /\bprice/i, /\bpricing/i, /fiyat/i, /ücret/i, /\bfree\b/i, /ücretsiz/i, /\bcertif/i, /sertifika/i,
  /e-?fatura/i, /e-?invoice/i, /e-?arşiv/i, /e-?defter/i, /\bcomplian/i, /uyumlu/i, /beyanname/i,
  /tax filing/i, /bank (feed|connection|sync)/i, /banka (bağlantı|entegrasyon)/i, /testimonial/i,
];
const GUIDE_FORBIDDEN = [/\bverified\b/i, /doğrulanmış/i, /guarantee/i, /garanti/i];

let failed = 0;
let checks = 0;
function check(name, ok, detail = '') {
  checks++;
  if (!ok) { failed++; console.error(`SITE FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}
const path = (l, s) => `/${l}${s ? `/${s}` : ''}`;
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map((m) => [m[1].toLowerCase(), m[2].replace(/&amp;/g, '&')]));
const tags = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((m) => attrs(m[0]));
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');

async function waitFor(base) {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/tr')).status < 500) return; } catch {} await new Promise((r) => setTimeout(r, 1000)); }
}

async function pageChecks(base, origin, prod) {
  for (const l of locales) {
    for (const s of slugs) {
      const p = path(l, s);
      const r = await fetch(base + p, { redirect: 'manual' });
      const html = await r.text();
      check(`${origin} ${p} status`, r.status === 200, String(r.status));
      check(`${p} lang`, html.includes(`<html lang="${l}"`));
      for (const [lang, target] of [['tr', path('tr', s)], ['en', path('en', s)], ['x-default', path('tr', s)]]) {
        check(`${p} hreflang ${lang}`, tags(html, 'link').some((t) => t.rel === 'alternate' && t.hreflang === lang && t.href === origin + target), lang);
      }
      check(`${p} canonical`, tags(html, 'link').some((t) => t.rel === 'canonical' && t.href === origin + p));
      check(`${p} title`, /<title>[^<]{3,}<\/title>/.test(html));
      check(`${p} description`, tags(html, 'meta').some((t) => t.name === 'description' && (t.content ?? '').length >= 20));
      const csp = r.headers.get('content-security-policy') ?? '';
      const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];
      const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
      check(`${p} script nonce`, Boolean(nonce) && scripts.length > 0 && scripts.every((t) => t.includes(`nonce="${nonce}"`)));
      check(`${p} csp self only`, !/https?:\/\//.test(csp.replace(/upgrade-insecure-requests/, '')), csp);
      // Dış köken yok: src/href yalnız göreli, kendi kökü, mailto: veya tel:.
      const urls = [...html.matchAll(/\b(?:src|href|action|srcSet|imageSrcSet)="([^"]+)"/gi)].map((m) => m[1]);
      const external = urls.filter((u) => /^(https?:)?\/\//i.test(u) && !u.startsWith(origin + '/') && u !== origin);
      check(`${p} no external origins`, external.length === 0, external.join(' '));
      const visible = text(html);
      // Tek istisna (K170): gizlilik politikasının rehber bölümündeki kurucu onaylı olumsuz cümle; yalnız bu tam cümle çıkarılır.
      const checked = visible.replace('Accrora aracı değildir, ücret veya komisyon almaz.', '');
      for (const w of FORBIDDEN) check(`${p} forbidden ${w}`, !w.test(checked));
      if (s.startsWith('guides/')) {
        for (const w of GUIDE_FORBIDDEN) check(`${p} guide forbidden ${w}`, !w.test(visible));
        check(`${p} guide report link`, html.includes(`href="/${l}/support/new?type=correction&amp;ref=guide%3A${s.slice(7)}"`));
      }
      // Cloudflare e-posta gizleme vb. dönüşümler sayfaya nonce'suz betik eklemesin (K84).
      check(`${p} cache-control no-transform`, /\bno-transform\b/.test(r.headers.get('cache-control') ?? ''), String(r.headers.get('cache-control')));
      check(`${p} mailto intact`, s !== 'contact' || html.includes('href="mailto:info@cicibyte.com"'));
      const tag = r.headers.get('x-robots-tag');
      const meta = tags(html, 'meta').find((t) => t.name === 'robots')?.content ?? null;
      if (prod) {
        check(`${p} prod no x-robots-tag`, tag === null, String(tag));
        check(`${p} prod no robots meta`, meta === null || !/noindex/.test(meta), String(meta));
      } else {
        check(`${p} non-prod x-robots-tag`, tag === 'noindex, nofollow', String(tag));
        check(`${p} non-prod robots meta`, meta !== null && /noindex/.test(meta), String(meta));
      }
      if (s === 'features') {
        const ids = [...html.matchAll(/data-feature="([a-z-]+)"/g)].map((m) => m[1]);
        check(`${p} feature list`, JSON.stringify(ids) === JSON.stringify(FEATURES), ids.join(','));
      }
      if (s === '') {
        check(`${p} sign-up link`, html.includes(`href="/${l}/sign-up"`));
        // Alt bilgideki her bağlantı (yasal bağlantılar dahil) çözülür.
        const footer = /<footer[\s\S]*?<\/footer>/.exec(html)?.[0] ?? '';
        const links = [...footer.matchAll(/href="(\/[^"]*)"/g)].map((m) => m[1]);
        for (const legal of ['privacy', 'terms', 'cookies']) check(`${p} footer ${legal}`, links.includes(`/${l}/${legal}`));
        for (const link of links) check(`${p} footer link ${link}`, (await fetch(base + link)).status === 200, link);
        check(`${p} footer mailto`, footer.includes('href="mailto:info@cicibyte.com"'));
      }
    }
  }
}

await waitFor(dev);
await waitFor(prodLocal);
await pageChecks(dev, dev, false);
await pageChecks(prodLocal, PROD, true);

// Zümrüt tasarımı (K94–K97): tanıtım, yasal ve giriş/kayıt sayfaları sitenin yerleşiminde; satır içi stil, satır içi
// betik ve olay özniteliği yok; dış köken yok; taslağa özgü parçalar (renk seçici, "Kayıt ekranı taslağı") yok; örnek
// veriler etiketli; Google kapalıyken (duman testinde API'de Google tanımlı değil) düğme görünmez. Uygulama ekranları
// kendi `.za` yerleşiminde (K99).
const SITE_ONLY = ['sign-in', 'sign-up', 'forgot-password', 'reset-password'];
for (const l of locales) {
  for (const s of [...slugs, ...SITE_ONLY]) {
    const p = path(l, s);
    const r = await fetch(dev + p);
    const html = await r.text();
    check(`${p} design status`, r.status === 200, String(r.status));
    check(`${p} zumrut layout`, /<div class="zm" data-palette="zumrut"/.test(html));
    check(`${p} site header`, html.includes('class="zm-head"') && !html.includes('class="topbar"'));
    check(`${p} no inline style attribute`, !/<[a-z][^>]*\sstyle="/i.test(html), (/<[a-z][^>]*\sstyle="[^"]*"/i.exec(html) ?? [''])[0].slice(0, 160));
    check(`${p} no event handler attribute`, !/<[a-z][^>]*\son[a-z]+="/i.test(html), (/<[a-z][^>]*\son[a-z]+="[^"]*"/i.exec(html) ?? [''])[0].slice(0, 160));
    check(`${p} no javascript: url`, !/(href|src|action)="\s*javascript:/i.test(html));
    const urls = [...html.matchAll(/\b(?:src|href|action|srcSet|imageSrcSet|poster|data)="([^"]+)"/gi)].map((m) => m[1]);
    const external = urls.filter((u) => /^(https?:)?\/\//i.test(u) && !u.startsWith(dev + '/') && u !== dev);
    check(`${p} design no external origins`, external.length === 0, external.join(' '));
    check(`${p} stylesheets self only`, [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].every((m) => /href="\/_next\//.test(m[0])));
    for (const draft of ['Taslak rengi', 'Kayıt ekranı taslağı', 'Yeni kayıt sayfası böyle görünür', 'data-set=', 'class="picker"', 'aria-pressed']) {
      check(`${p} no draft part ${draft}`, !html.includes(draft));
    }
    check(`${p} google button hidden when disabled`, !html.includes('google-button') && !html.includes('Google ile devam et') && !html.includes('Continue with Google') && !html.includes('/google-g.svg'));
    if (s === '') {
      const samples = (html.match(/data-sample=/g) ?? []).length;
      const label = l === 'tr' ? 'Örnek veri' : 'Sample data';
      const labels = html.split(`>${label}<`).length - 1;
      check(`${p} mockups labelled`, samples >= 7 && labels >= samples, `${samples} mockups, ${labels} labels`);
      for (const id of ['hero-title', 'features-title', 'flow-title', 'security-title', 'honest-title', 'faq-title', 'cta-title']) check(`${p} section ${id}`, html.includes(`id="${id}"`));
    }
    if (s === 'sign-in' || s === 'sign-up') {
      check(`${p} two-column auth layout`, html.includes('class="zm-auth-card"') && html.includes('class="zm-auth-pitch"') && html.includes('class="zm-auth-form"'));
    }
  }
}
// Sitenin stil dosyaları da yalnız kendi kökünden ve dış adres içermez.
{
  const html = await (await fetch(`${dev}/tr`)).text();
  const sheets = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  check('site stylesheets found', sheets.length > 0);
  let zm = false;
  for (const href of sheets) {
    const css = await (await fetch(dev + href.replace(/&amp;/g, '&'))).text();
    check(`stylesheet ${href} no external url`, !/url\(\s*['"]?(https?:)?\/\//i.test(css) && !/@import/i.test(css));
    if (css.includes('.zm')) zm = true;
  }
  check('site stylesheet has the Zümrüt rules', zm);
}
// Uygulama ekranları kendi Zümrüt yerleşiminde (K99): `.za` kökü, koyu üst çubuk; sitenin `.zm` kökü ve eski üst çubuk yok;
// satır içi stil, olay özniteliği ve dış köken yok. Oturumsuz istekte yan menü çizilmez (K85: çerez yok).
const fakeOrg = '00000000-0000-4000-8000-000000000000';
for (const p of ['/tr/organizations', '/en/account/security', '/tr/invitations/accept', `/en/organizations/${fakeOrg}`, `/tr/organizations/${fakeOrg}/journal`, `/en/organizations/${fakeOrg}/reports`]) {
  const r = await fetch(dev + p);
  const html = await r.text();
  check(`${p} app status`, r.status === 200, String(r.status));
  check(`${p} app design layout`, /<div class="za" data-palette="zumrut"/.test(html) && html.includes('class="za-top"'), p);
  check(`${p} no site design or old top bar`, !html.includes('class="zm"') && !html.includes('class="topbar"'), p);
  check(`${p} no side menu without a session`, !html.includes('id="za-side-menu"'), p);
  check(`${p} app no inline style attribute`, !/<[a-z][^>]*\sstyle="/i.test(html), (/<[a-z][^>]*\sstyle="[^"]*"/i.exec(html) ?? [''])[0].slice(0, 160));
  check(`${p} app no event handler attribute`, !/<[a-z][^>]*\son[a-z]+="/i.test(html));
  const urls = [...html.matchAll(/\b(?:src|href|action|srcSet|imageSrcSet|poster|data)="([^"]+)"/gi)].map((m) => m[1]);
  check(`${p} app no external origins`, urls.every((u) => !/^(https?:)?\/\//i.test(u) || u.startsWith(dev + '/')), urls.join(' '));
}
// Oturum çerezi varken (geçersiz değer: yan menü yalnız çerezin varlığına bakar, K85) yan menü çizilir; etkin sayfa işaretli.
{
  const html = await (await fetch(`${dev}/en/organizations/${fakeOrg}/journal`, { headers: { cookie: 'better-auth.session_token=smoke-not-a-session' } })).text();
  check('app side menu with a session cookie', html.includes('id="za-side-menu"') && html.includes('aria-controls="za-side-menu"'));
  check('app side menu marks the active page', new RegExp(`href="/en/organizations/${fakeOrg}/journal"[^>]*aria-current="page"|aria-current="page"[^>]*href="/en/organizations/${fakeOrg}/journal"`).test(html));
}
// Uygulamanın stil dosyası da yalnız kendi kökünden ve dış adres içermez.
{
  const html = await (await fetch(`${dev}/en/account/security`)).text();
  let za = false;
  for (const href of [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => m[1])) {
    const css = await (await fetch(dev + href.replace(/&amp;/g, '&'))).text();
    check(`app stylesheet ${href} no external url`, !/url\(\s*['"]?(https?:)?\/\//i.test(css) && !/@import/i.test(css));
    if (css.includes('.za')) za = true;
  }
  check('app stylesheet has the Zümrüt app rules', za);
}

// Uygulama sayfaları üretimde de dizinlenmez; kayıt ekranı koşullara ve gizliliğe bağlanır.
for (const p of ['/en/sign-in', '/tr/sign-up', '/en/organizations']) {
  const r = await fetch(prodLocal + p);
  check(`prod ${p} noindex`, r.status === 200 && r.headers.get('x-robots-tag') === 'noindex', `${r.status} ${r.headers.get('x-robots-tag')}`);
}
for (const l of locales) {
  const html = await (await fetch(`${dev}/${l}/sign-up`)).text();
  check(`${l} sign-up legal links`, html.includes(`href="/${l}/terms"`) && html.includes(`href="/${l}/privacy"`));
}
// Uygulama ekranları ve API de dönüştürülmez (K84).
for (const p of ['/tr/sign-in', '/en/sign-up', '/tr/organizations', '/en/account/security', '/tr/forgot-password', '/api/v1/health', '/api/v1/me']) {
  const r = await fetch(dev + p);
  check(`${p} cache-control no-transform`, /\bno-transform\b/.test(r.headers.get('cache-control') ?? ''), `${r.status} ${r.headers.get('cache-control')}`);
}
check('unknown locale 404', (await fetch(dev + '/de/features')).status === 404);
// Bozuk yüzde kodlu adres (K163): hiçbir sayfada 500 değil, 400.
for (const p of ['/tr/privacy/%E0%A4%A', '/en/%E0%A4%A', '/tr/guides/%ZZ', '/%C0']) {
  const r = await fetch(dev + p, { redirect: 'manual' });
  check(`${p} malformed url 400`, r.status === 400, String(r.status));
}

const devRobots = await (await fetch(dev + '/robots.txt')).text();
check('non-prod robots disallow all', /User-Agent: \*\s+Disallow: \/\s*$/i.test(devRobots.trim()), devRobots);
check('non-prod robots no sitemap', !/Sitemap:/i.test(devRobots));
const prodRobots = await (await fetch(prodLocal + '/robots.txt')).text();
for (const l of locales) for (const s of slugs) check(`prod robots allow ${path(l, s)}`, prodRobots.includes(`Allow: ${s ? path(l, s) : `/${l}$`}`));
check('prod robots disallow rest', /Disallow: \/\s/.test(prodRobots + '\n'));
check('prod robots sitemap', prodRobots.includes(`Sitemap: ${PROD}/sitemap.xml`));
const sitemap = await fetch(prodLocal + '/sitemap.xml');
const xml = await sitemap.text();
check('sitemap 200 xml', sitemap.status === 200 && /xml/.test(sitemap.headers.get('content-type') ?? ''));
check('sitemap urls', (xml.match(/<url>/g) ?? []).length === slugs.length * locales.length, String((xml.match(/<url>/g) ?? []).length));
check('sitemap https only', !xml.includes('http://127.0.0.1') && xml.includes(`<loc>${PROD}/en/features</loc>`));
check('sitemap hreflang', xml.includes(`hreflang="tr" href="${PROD}/tr/features"`) && xml.includes(`hreflang="x-default"`));

console.log(failed ? `site smoke: ${failed} of ${checks} checks failed` : `site smoke: all ${checks} checks passed`);
process.exit(failed ? 1 : 0);
