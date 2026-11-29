// Platform paneli: destek kuyruğu (K119). Tür ve durum süzgeci, sayfalama sunucuda; her görüntüleme API'de platform
// denetim kaydına yazılır. Talepler kullanıcının yazdıklarıdır; defter verisi yok.
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SUPPORT_STATUSES, SUPPORT_TYPES } from '@accrora/core';
import { t, type MessageKey } from '@accrora/i18n';
import { localeFrom } from '../../../../../lib/locale.ts';
import { platform, supportQueueQuery } from '../../../../../lib/platform.ts';
import { EmptyState, PageHead, StatusBadge, TableScroll } from '../../../../../components/app/ui.tsx';
import { formatDate, NotEligible, platformGate } from '../../../../../components/app/platform.tsx';
import { TypeBadge } from '../../../../../components/support/common.tsx';

export default async function PlatformSupportPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = await localeFrom(params);
  const gate = await platformGate();
  if (!gate.eligible) return <NotEligible locale={locale} reasons={gate.reasons} />;
  const { query, type, status, page } = supportQueueQuery(await searchParams, SUPPORT_TYPES, SUPPORT_STATUSES);
  const r = await platform.supportQueue(gate.headers, query);
  if (r.status === 404) notFound();
  const action = `/${locale}/platform/support`;
  const href = (n: number) => {
    const p = new URLSearchParams();
    if (type) p.set('type', type);
    if (status) p.set('status', status);
    if (n > 1) p.set('page', String(n));
    const s = p.toString();
    return s ? `${action}?${s}` : action;
  };
  const pages = r.body ? Math.max(1, Math.ceil(r.body.total / r.body.pageSize)) : 1;
  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'platform.support.title')} meta={<p className="muted">{t(locale, 'platform.support.lead')}</p>} />
      <form className="za-search" method="get" action={action} aria-label={t(locale, 'platform.support.filter.label')}>
        <label>
          {t(locale, 'platform.support.filter.type')}
          <select name="type" defaultValue={type}>
            <option value="">{t(locale, 'platform.support.filter.any')}</option>
            {SUPPORT_TYPES.map((x) => <option key={x} value={x}>{t(locale, `support.type.${x}` as MessageKey)}</option>)}
          </select>
        </label>
        <label>
          {t(locale, 'platform.support.filter.status')}
          <select name="status" defaultValue={status}>
            <option value="">{t(locale, 'platform.support.filter.any')}</option>
            {SUPPORT_STATUSES.map((x) => <option key={x} value={x}>{t(locale, `support.status.${x}` as MessageKey)}</option>)}
          </select>
        </label>
        <button className="button primary" type="submit">{t(locale, 'platform.support.filter.submit')}</button>
      </form>
      {!r.body && <p className="error" role="alert">{t(locale, r.status === 429 ? 'auth.error.rateLimited' : 'error.generic')}</p>}
      {r.body && r.body.items.length === 0 && <EmptyState icon="support" text={t(locale, 'platform.empty')} />}
      {r.body && r.body.items.length > 0 && (
        <TableScroll label={t(locale, 'platform.support.table')}>
          <table className="za-stack-table">
            <thead>
              <tr>
                <th scope="col">{t(locale, 'support.col.number')}</th>
                <th scope="col">{t(locale, 'support.col.title')}</th>
                <th scope="col">{t(locale, 'support.col.type')}</th>
                <th scope="col">{t(locale, 'support.col.status')}</th>
                <th scope="col">{t(locale, 'platform.support.col.user')}</th>
                <th scope="col">{t(locale, 'platform.support.col.org')}</th>
                <th scope="col">{t(locale, 'support.col.updated')}</th>
              </tr>
            </thead>
            <tbody>
              {r.body.items.map((x) => (
                <tr key={x.id}>
                  <td data-label={t(locale, 'support.col.number')}>{x.number}</td>
                  <td data-label={t(locale, 'support.col.title')} className="za-cell-wrap">
                    <Link href={`${action}/${x.id}`}>{x.title}</Link>
                    {x.awaitingSupport ? <> <span className="za-badge za-badge-a">{t(locale, 'platform.support.ourTurn')}</span></> : null}
                  </td>
                  <td data-label={t(locale, 'support.col.type')}><TypeBadge locale={locale} type={x.type} /></td>
                  <td data-label={t(locale, 'support.col.status')}><StatusBadge locale={locale} kind="support" status={x.status} /></td>
                  <td data-label={t(locale, 'platform.support.col.user')} className="za-cell-wrap">{x.userName} <span className="muted">{x.userEmail}</span></td>
                  <td data-label={t(locale, 'platform.support.col.org')} className="za-cell-wrap">{x.organizationName ?? '—'}</td>
                  <td data-label={t(locale, 'support.col.updated')}>{formatDate(locale, x.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {r.body ? (
        <nav className="za-pager" aria-label={t(locale, 'platform.pager.label')}>
          <p className="muted">{t(locale, 'platform.pager.status', { page: Math.min(page, pages), pages, total: r.body.total })}</p>
          <ul>
            {page > 1 ? <li><Link href={href(Math.min(page - 1, pages))} rel="prev">{t(locale, 'platform.pager.prev')}</Link></li> : null}
            {page < pages ? <li><Link href={href(page + 1)} rel="next">{t(locale, 'platform.pager.next')}</Link></li> : null}
          </ul>
        </nav>
      ) : null}
    </div>
  );
}
