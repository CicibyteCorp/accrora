import { NextResponse, type NextRequest } from 'next/server';
import { isLocale, negotiateLocale } from '@accrora/i18n';
import { contentSecurityPolicy, createNonce, securityHeaders } from './lib/csp.ts';
import { isIndexable, robotsTag } from './lib/site/seo.ts';
import { malformedPath } from './lib/url-guard.ts';

// Kök https mi: çalışma anında PUBLIC_WEB_URL'den (üretimde https://accrora.cicibyte.com). HSTS ve
// upgrade-insecure-requests yalnız https'te.
const https = (process.env.PUBLIC_WEB_URL ?? '').startsWith('https://');
const dev = process.env.NODE_ENV === 'development';
// Dizinleme yalnız üretim kökünde ve yalnız tanıtım sayfalarında (K82).
const indexable = isIndexable(process.env.PUBLIC_WEB_URL);

/**
 * Dil öneki olmayan sayfaları tarayıcı diline göre /tr veya /en altına yönlendirir; her sayfa yanıtına istek
 * başına nonce'lu CSP ve güvenlik başlıklarını koyar (K73). Next.js nonce'u istek CSP başlığından okur ve kendi
 * betiklerine ekler; bu yüzden sayfalar dinamik çizilir (app/[locale]/layout.tsx).
 */
export function proxy(request: NextRequest) {
  const nonce = createNonce();
  const csp = contentSecurityPolicy({ nonce, https, dev });
  const { pathname } = request.nextUrl;
  // Çözülemeyen yüzde kodlu yol (K163): sayfaya ulaşmadan 400, aynı güvenlik başlıklarıyla ve dizinlenmeden.
  if (malformedPath(pathname)) {
    const bad = new NextResponse('Bad Request', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
    bad.headers.set('Content-Security-Policy', csp);
    for (const [k, v] of Object.entries(securityHeaders({ https }))) bad.headers.set(k, v);
    bad.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return bad;
  }
  const first = pathname.split('/')[1];
  let response: NextResponse;
  const acceptPage = /^\/(tr|en)\/invitations\/accept\/?$/.test(pathname);
  if (acceptPage && request.nextUrl.searchParams.has('token')) {
    // Davet belirteci (K151) sorgu dizesinden parçaya taşınır: Next.js sayfa adresini (sorgu dizesiyle) sunucu HTML'ine
    // gömer; parça ise sunucuya, günlüğe ve Referer'a hiç gitmez. Eski ve yeni e-posta bağlantıları aynı yoldan geçer.
    const url = request.nextUrl.clone();
    url.search = '';
    url.hash = `token=${encodeURIComponent(request.nextUrl.searchParams.get('token') ?? '')}`;
    response = NextResponse.redirect(url, 303);
    response.headers.set('Cache-Control', 'no-store');
  } else if (isLocale(first)) {
    const headers = new Headers(request.headers);
    headers.set('x-nonce', nonce);
    headers.set('Content-Security-Policy', csp);
    response = NextResponse.next({ request: { headers } });
  } else {
    const locale = negotiateLocale(request.headers.get('accept-language'));
    const url = request.nextUrl.clone();
    url.pathname = `/${locale}${pathname === '/' ? '' : pathname}`;
    response = NextResponse.redirect(url);
  }
  response.headers.set('Content-Security-Policy', csp);
  for (const [k, v] of Object.entries(securityHeaders({ https }))) response.headers.set(k, v);
  // Davet kabul sayfası belirteci adres satırında taşır: Referer hiç gönderilmez (K151).
  if (acceptPage) response.headers.set('Referrer-Policy', 'no-referrer');
  const robots = robotsTag(pathname, indexable);
  if (robots) response.headers.set('X-Robots-Tag', robots);
  return response;
}

export const config = {
  matcher: ['/((?!api|_next|favicon.ico|.*\\..*).*)'],
};
