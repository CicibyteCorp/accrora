'use client';
// Müşteri paneli (DECISIONS K157): yalnız üye olunan organizasyonlar (GET /v1/me/clients; üyelik + RLS, atlama yok).
// Tek toplu okuma (organizasyon başına istek yok). Logo yoksa baş harfler (OrgAvatar). Onay bekleyen sayısı yalnız onaylayabilen
// rolde; aksi "Onay yetkisi yok". Hızlı eylemler: aç, işletme sahibini davet et (yalnız sahip/yönetici; mevcut davet akışı
// ekip sayfasında), yeni müşteri organizasyonu (organizasyonlar sayfasındaki mevcut "Yeni şirket" penceresi, ?new=1).
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiError, type ClientOrganization } from '@accrora/api-client';
import { formatInstant } from '@accrora/core';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../lib/api.ts';
import { OrgAvatar } from './app/org-avatar.tsx';
import { EmptyState, PageHead, TableScroll } from './app/ui.tsx';

export function Clients({ locale }: { locale: Locale }) {
  const router = useRouter();
  const [items, setItems] = useState<ClientOrganization[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.listClients().then((r) => setItems(r.items), (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) router.replace(`/${locale}/sign-in?next=/${locale}/clients`);
      else setError(t(locale, 'error.generic'));
    });
  }, [locale, router]);
  const names = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames([locale], { type: 'region' }) : null;
  const newClient = (
    <Link className="button primary" href={`/${locale}/organizations?new=1`} data-new-client>{t(locale, 'clients.newClient')}</Link>
  );
  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'clients.title')} meta={<p className="muted">{t(locale, 'clients.intro')}</p>} actions={newClient} />
      {error && <p className="error" role="alert">{error}</p>}
      {!items && !error && <p>{t(locale, 'common.loading')}</p>}
      {items && items.length === 0 && <EmptyState icon="orgs" text={t(locale, 'clients.empty')} />}
      {items && items.length > 0 && (
        <TableScroll label={t(locale, 'clients.title')}>
          <table className="za-stack-table">
            <thead>
              <tr>
                <th scope="col">{t(locale, 'clients.name')}</th>
                <th scope="col">{t(locale, 'clients.country')}</th>
                <th scope="col">{t(locale, 'clients.currency')}</th>
                <th scope="col">{t(locale, 'clients.role')}</th>
                <th scope="col" className="num">{t(locale, 'clients.pendingApprovals')}</th>
                <th scope="col">{t(locale, 'clients.lastActivity')}</th>
                <th scope="col"><span className="za-vh">{t(locale, 'clients.open')}</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((o) => (
                <tr key={o.id} data-client={o.id}>
                  <td data-label={t(locale, 'clients.name')}>
                    <span className="za-client-name">
                      <span data-client-avatar><OrgAvatar name={o.displayName} orgId={o.id} logoId={o.logoId} size="s" /></span>
                      <Link href={`/${locale}/organizations/${o.id}`}>{o.displayName}</Link>
                    </span>
                  </td>
                  <td data-label={t(locale, 'clients.country')}>{o.country ? (names?.of(o.country) ?? o.country) : '—'}</td>
                  <td data-label={t(locale, 'clients.currency')}>{o.baseCurrency}</td>
                  <td data-label={t(locale, 'clients.role')}><span className="za-badge za-badge-s">{t(locale, `role.${o.role}`)}</span></td>
                  <td data-label={t(locale, 'clients.pendingApprovals')} className="num">{o.pendingApprovals === null
                    ? <span className="muted">{t(locale, 'clients.pendingNone')}</span>
                    : <span data-client-pending>{o.pendingApprovals}</span>}</td>
                  <td data-label={t(locale, 'clients.lastActivity')}>{o.lastActivityAt ? formatInstant(o.lastActivityAt, locale, 'UTC') : <span className="muted">{t(locale, 'clients.never')}</span>}</td>
                  <td>{o.role === 'owner' || o.role === 'admin'
                    ? <Link href={`/${locale}/organizations/${o.id}/team`} data-client-invite>{t(locale, 'clients.invite')}</Link> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      <p className="muted">{t(locale, 'clients.newClientHelp')}</p>
    </div>
  );
}
