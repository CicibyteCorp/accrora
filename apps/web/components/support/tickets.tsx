'use client';
// Kullanıcının destek talepleri (K116): yalnız kendi talepleri (API ve veritabanı yalıtır), okunmamış olanlar işaretli.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiError, type SupportTicketSummary } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { EmptyState, PageHead, StatusBadge, TableScroll } from '../app/ui.tsx';
import { formatDateTime, TypeBadge } from './common.tsx';

export function SupportTickets({ locale }: { locale: Locale }) {
  const router = useRouter();
  const [items, setItems] = useState<SupportTicketSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listSupportTickets().then((r) => setItems(r.items), (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) router.replace(`/${locale}/sign-in?next=/${locale}/support`);
      else setError(t(locale, 'error.generic'));
    });
  }, [locale, router]);

  return (
    <div className="stack wide">
      <PageHead
        title={t(locale, 'support.list.title')}
        meta={<p className="muted">{t(locale, 'support.list.lead')}</p>}
        actions={<Link className="button primary" href={`/${locale}/support/new`}>{t(locale, 'support.list.new')}</Link>}
      />
      {error ? <p className="error" role="alert">{error}</p> : null}
      {!items && !error ? <p>{t(locale, 'common.loading')}</p> : null}
      {items && items.length === 0 ? <EmptyState icon="support" text={t(locale, 'support.list.empty')} /> : null}
      {items && items.length > 0 ? (
        <TableScroll label={t(locale, 'support.list.table')}>
          <table className="za-stack-table">
            <thead>
              <tr>
                <th scope="col">{t(locale, 'support.col.number')}</th>
                <th scope="col">{t(locale, 'support.col.title')}</th>
                <th scope="col">{t(locale, 'support.col.type')}</th>
                <th scope="col">{t(locale, 'support.col.status')}</th>
                <th scope="col">{t(locale, 'support.col.updated')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((x) => (
                <tr key={x.id}>
                  <td data-label={t(locale, 'support.col.number')}>{x.number}</td>
                  <td data-label={t(locale, 'support.col.title')} className="za-cell-wrap">
                    <Link href={`/${locale}/support/${x.id}`}>{x.title}</Link>
                    {x.unread ? <> <span className="za-badge za-badge-a" data-unread="true">{t(locale, 'support.unread')}</span></> : null}
                  </td>
                  <td data-label={t(locale, 'support.col.type')}><TypeBadge locale={locale} type={x.type} /></td>
                  <td data-label={t(locale, 'support.col.status')}><StatusBadge locale={locale} kind="support" status={x.status} /></td>
                  <td data-label={t(locale, 'support.col.updated')}>{formatDateTime(locale, x.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      ) : null}
    </div>
  );
}
