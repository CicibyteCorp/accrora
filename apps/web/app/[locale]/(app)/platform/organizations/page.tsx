// Platform paneli: organizasyonlar (K111). Yalnız ad, kuruluş tarihi, üye sayısı ve durum; mali içerik yok. Arama ve
// sayfalama sunucuda (düz GET). Her görüntüleme API'de platform denetim kaydına yazılır.
import { notFound } from 'next/navigation';
import { t } from '@accrora/i18n';
import { localeFrom } from '../../../../../lib/locale.ts';
import { listQuery, platform } from '../../../../../lib/platform.ts';
import { EmptyState, PageHead, StatusBadge, TableScroll } from '../../../../../components/app/ui.tsx';
import { formatDate, NotEligible, Pager, platformGate, SearchForm } from '../../../../../components/app/platform.tsx';

export default async function PlatformOrganizationsPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = await localeFrom(params);
  const gate = await platformGate();
  if (!gate.eligible) return <NotEligible locale={locale} reasons={gate.reasons} />;
  const { query, q, page } = listQuery(await searchParams);
  const r = await platform.organizations(gate.headers, query);
  if (r.status === 404) notFound();
  const action = `/${locale}/platform/organizations`;
  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'platform.nav.organizations')} meta={<p className="muted">{t(locale, 'platform.readOnly')}</p>} />
      <SearchForm locale={locale} action={action} q={q} label={t(locale, 'platform.search.orgs')} />
      {!r.body && <p className="error" role="alert">{t(locale, r.status === 429 ? 'auth.error.rateLimited' : 'error.generic')}</p>}
      {r.body && r.body.items.length === 0 && <EmptyState icon="orgs" text={t(locale, 'platform.empty')} />}
      {r.body && r.body.items.length > 0 && (
        <TableScroll label={t(locale, 'platform.orgs.table')}>
          <table>
            <thead>
              <tr>
                <th scope="col">{t(locale, 'platform.orgs.name')}</th>
                <th scope="col">{t(locale, 'platform.orgs.createdAt')}</th>
                <th scope="col">{t(locale, 'platform.orgs.status')}</th>
                <th scope="col">{t(locale, 'platform.orgs.members')}</th>
              </tr>
            </thead>
            <tbody>
              {r.body.items.map((o) => (
                <tr key={o.id}>
                  <td className="za-cell-wrap">{o.name}</td>
                  <td>{formatDate(locale, o.createdAt)}</td>
                  <td><StatusBadge locale={locale} kind="organization" status={o.status} /></td>
                  <td><span className="num">{o.memberCount}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {r.body ? <Pager locale={locale} action={action} q={q} page={page} pageSize={r.body.pageSize} total={r.body.total} /> : null}
    </div>
  );
}
