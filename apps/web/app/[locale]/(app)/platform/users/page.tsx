// Platform paneli: kullanıcılar (K111). Ad, e-posta, doğrulama, 2FA, giriş yöntemleri, kayıt tarihi; parola, sır,
// belirteç yok. Arama (ad veya e-posta) ve sayfalama sunucuda. Her görüntüleme API'de denetim kaydına yazılır.
import { notFound } from 'next/navigation';
import { t } from '@accrora/i18n';
import { localeFrom } from '../../../../../lib/locale.ts';
import { listQuery, platform } from '../../../../../lib/platform.ts';
import { EmptyState, PageHead, TableScroll } from '../../../../../components/app/ui.tsx';
import { formatDate, NotEligible, Pager, platformGate, SearchForm, YesNo } from '../../../../../components/app/platform.tsx';

export default async function PlatformUsersPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = await localeFrom(params);
  const gate = await platformGate();
  if (!gate.eligible) return <NotEligible locale={locale} reasons={gate.reasons} />;
  const { query, q, page } = listQuery(await searchParams);
  const r = await platform.users(gate.headers, query);
  if (r.status === 404) notFound();
  const action = `/${locale}/platform/users`;
  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'platform.nav.users')} meta={<p className="muted">{t(locale, 'platform.readOnly')}</p>} />
      <SearchForm locale={locale} action={action} q={q} label={t(locale, 'platform.search.users')} />
      {!r.body && <p className="error" role="alert">{t(locale, r.status === 429 ? 'auth.error.rateLimited' : 'error.generic')}</p>}
      {r.body && r.body.items.length === 0 && <EmptyState icon="contacts" text={t(locale, 'platform.empty')} />}
      {r.body && r.body.items.length > 0 && (
        <TableScroll label={t(locale, 'platform.users.table')}>
          <table>
            <thead>
              <tr>
                <th scope="col">{t(locale, 'platform.users.name')}</th>
                <th scope="col">{t(locale, 'platform.users.email')}</th>
                <th scope="col">{t(locale, 'platform.users.verified')}</th>
                <th scope="col">{t(locale, 'platform.users.twoFactor')}</th>
                <th scope="col">{t(locale, 'platform.users.methods')}</th>
                <th scope="col">{t(locale, 'platform.users.createdAt')}</th>
              </tr>
            </thead>
            <tbody>
              {r.body.items.map((u) => (
                <tr key={u.id}>
                  <td className="za-cell-wrap">{u.name}</td>
                  <td className="za-cell-wrap">{u.email}</td>
                  <td><YesNo locale={locale} value={u.emailVerified} /></td>
                  <td><YesNo locale={locale} value={u.twoFactorEnabled} /></td>
                  <td>{u.signInMethods.map((m) => t(locale, `platform.method.${m}`)).join(', ')}</td>
                  <td>{formatDate(locale, u.createdAt)}</td>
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
