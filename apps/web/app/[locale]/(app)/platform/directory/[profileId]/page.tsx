// Platform paneli: rehber profili denetimi (K164–K166). Destek talebindeki directory:<kimlik> referansından açılır.
// Yalnız tam yetkili yönetici (K110 kapısı; başkasına 404); görüntüleme platform denetim kaydına yazılır. Kilitleme ve
// kilit açma gerekçe ister, istemci bileşeninden API'ye gider. Silme yok.
import { notFound } from 'next/navigation';
import { t } from '@accrora/i18n';
import { localeFrom } from '../../../../../../lib/locale.ts';
import { platform } from '../../../../../../lib/platform.ts';
import { PageHead } from '../../../../../../components/app/ui.tsx';
import { NotEligible, platformGate } from '../../../../../../components/app/platform.tsx';
import { DirectoryLockActions } from '../../../../../../components/platform-directory.tsx';
import { formatDateTime } from '../../../../../../components/support/common.tsx';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PlatformDirectoryProfilePage({ params }: { params: Promise<{ locale: string; profileId: string }> }) {
  const locale = await localeFrom(params);
  const { profileId } = await params;
  if (!UUID.test(profileId)) notFound();
  const gate = await platformGate();
  if (!gate.eligible) return <NotEligible locale={locale} reasons={gate.reasons} />;
  const r = await platform.directoryProfile(gate.headers, profileId);
  if (r.status === 404) notFound();
  if (!r.body) return <p className="error" role="alert">{t(locale, r.status === 429 ? 'auth.error.rateLimited' : 'error.generic')}</p>;
  const p = r.body;
  const status = p.locked ? 'locked' : p.published ? 'published' : 'hidden';
  const rows: [string, string | null][] = [
    [t(locale, 'directory.kind'), p.kind ? t(locale, p.kind === 'advisor' ? 'accountType.advisor' : 'accountType.accountant') : null],
    [t(locale, 'directory.country'), p.country], [t(locale, 'directory.city'), p.city], [t(locale, 'directory.languages'), p.languages.join(', ')],
    [t(locale, 'directory.titleField'), p.title], [t(locale, 'directory.email'), p.email], [t(locale, 'directory.phone'), p.phone],
    [t(locale, 'directory.website'), p.website], [t(locale, 'platform.directory.owner'), `${p.owner.name} <${p.owner.email}>`],
  ];
  return (
    <div className="stack wide">
      <PageHead title={p.displayName ?? t(locale, 'platform.directory.deletedTitle')} meta={<p className="za-meta">{t(locale, 'platform.directory.title')}</p>} />
      <section className="card stack" aria-labelledby="dir-status">
        <h2 id="dir-status">{t(locale, 'platform.directory.status')}</h2>
        <p data-directory-admin-status={status}>
          {t(locale, status === 'locked' ? 'platform.directory.locked' : status === 'published' ? 'directory.statusPublished' : 'directory.statusHidden')}
        </p>
        {p.deleted ? <p data-directory-admin-deleted>{t(locale, 'platform.directory.deleted')}</p> : null}
        {p.locked ? (
          <p className="za-cell-wrap">
            {t(locale, 'platform.directory.lockedDetail', { date: formatDateTime(locale, p.locked.at), name: p.locked.byName ?? '—' })}{' '}
            <span className="muted">{p.locked.reason}</span>
          </p>
        ) : null}
        <dl className="za-health">
          {rows.filter(([, v]) => v).map(([k, v]) => (
            <div className="za-health-row" key={k}><dt>{k}</dt><dd className="za-cell-wrap">{v}</dd></div>
          ))}
        </dl>
      </section>
      <DirectoryLockActions locale={locale} id={p.id} locked={Boolean(p.locked)} />
    </div>
  );
}
