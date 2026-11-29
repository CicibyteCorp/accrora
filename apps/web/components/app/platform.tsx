// Platform paneli ortak parçaları (K110–K112): erişim kapısı, "uygun değil" açıklaması, arama formu, sayfalama, evet/hayır.
// Sunucu bileşenleri: istemci betiği yok; arama ve sayfalama düz GET bağlantı/form (JS olmadan da çalışır). Satır içi
// stil yok; görünüm app/app.css'te (.za altında).
import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { t, type Locale } from '@accrora/i18n';
import { platform, type PlatformReason } from '../../lib/platform.ts';
import { PageHead } from './ui.tsx';

/**
 * Sayfanın kapısı: API panel yok derse (kapalı, yönetici değil, oturum yok) Next 404; listedeki ama koşulu eksik
 * yöneticiye nedenler; tam yetkiliye istek başlıkları (veri isteği için).
 */
export async function platformGate(): Promise<{ eligible: true; headers: Headers } | { eligible: false; reasons: PlatformReason[] }> {
  const h = new Headers(await headers());
  const access = await platform.access(h);
  if (!access) notFound();
  if (!access.eligible) return { eligible: false, reasons: access.reasons };
  return { eligible: true, headers: h };
}

export function NotEligible({ locale, reasons }: { locale: Locale; reasons: readonly PlatformReason[] }) {
  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'platform.notEligible.title')} />
      <section className="card stack" aria-labelledby="platform-not-eligible">
        <p id="platform-not-eligible">{t(locale, 'platform.notEligible.lead')}</p>
        <ul className="za-reasons">
          {reasons.map((r) => <li key={r} data-reason={r}>{t(locale, `platform.reason.${r}`)}</li>)}
        </ul>
        <p><Link href={`/${locale}/account/security`}>{t(locale, 'platform.notEligible.security')}</Link></p>
      </section>
    </div>
  );
}

export function SearchForm({ locale, action, q, label }: { locale: Locale; action: string; q: string; label: string }) {
  return (
    <form className="za-search" role="search" method="get" action={action} aria-label={t(locale, 'platform.search.label')}>
      <label>
        {label}
        <input name="q" type="search" defaultValue={q} maxLength={100} autoComplete="off" />
      </label>
      <button className="button primary" type="submit">{t(locale, 'platform.search.submit')}</button>
      {q ? <Link href={action}>{t(locale, 'platform.search.clear')}</Link> : null}
    </form>
  );
}

export function Pager({ locale, action, q, page, pageSize, total }: { locale: Locale; action: string; q: string; page: number; pageSize: number; total: number }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (n: number) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (n > 1) p.set('page', String(n));
    const s = p.toString();
    return s ? `${action}?${s}` : action;
  };
  return (
    <nav className="za-pager" aria-label={t(locale, 'platform.pager.label')}>
      <p className="muted">{t(locale, 'platform.pager.status', { page: Math.min(page, pages), pages, total })}</p>
      <ul>
        {page > 1 ? <li><Link href={href(Math.min(page - 1, pages))} rel="prev">{t(locale, 'platform.pager.prev')}</Link></li> : null}
        {page < pages ? <li><Link href={href(page + 1)} rel="next">{t(locale, 'platform.pager.next')}</Link></li> : null}
      </ul>
    </nav>
  );
}

export function YesNo({ locale, value }: { locale: Locale; value: boolean }) {
  return <span className={value ? 'za-badge za-badge-g' : 'za-badge za-badge-s'}>{t(locale, value ? 'platform.yes' : 'platform.no')}</span>;
}

export function formatDate(locale: Locale, iso: string): string {
  return new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso));
}
