import { NextResponse, type NextRequest } from 'next/server';
import { isLocale, negotiateLocale } from '@accrora/i18n';

// Dil öneki olmayan sayfaları tarayıcı diline göre /tr veya /en altına yönlendirir.
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const first = pathname.split('/')[1];
  if (isLocale(first)) return NextResponse.next();
  const locale = negotiateLocale(request.headers.get('accept-language'));
  const url = request.nextUrl.clone();
  url.pathname = `/${locale}${pathname === '/' ? '' : pathname}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!api|_next|favicon.ico|.*\\..*).*)'],
};
