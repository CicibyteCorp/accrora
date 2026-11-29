// Platform paneli: sistem sağlığı (K107). Yalnız sunucunun bu istekte ölçtükleri: API yanıt verdi, veritabanına
// ulaşıldı, migrasyon sayısı ve sonuncusu, ClamAV PING, SMTP yapılandırıldı mı (evet/hayır, değer yok), sürüm ve yayın.
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { t, type MessageKey } from '@accrora/i18n';
import { localeFrom } from '../../../../../lib/locale.ts';
import { platform } from '../../../../../lib/platform.ts';
import { PageHead } from '../../../../../components/app/ui.tsx';
import { NotEligible, platformGate, YesNo } from '../../../../../components/app/platform.tsx';

const CLAMAV: Record<string, MessageKey> = { ok: 'platform.health.ok', unreachable: 'platform.health.unreachable', not_configured: 'platform.health.notConfigured' };

export default async function PlatformHealthPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const gate = await platformGate();
  if (!gate.eligible) return <NotEligible locale={locale} reasons={gate.reasons} />;
  const r = await platform.health(gate.headers);
  if (r.status === 404) notFound();
  const h = r.body;
  const row = (label: MessageKey, value: ReactNode) => (
    <div className="za-health-row"><dt>{t(locale, label)}</dt><dd>{value}</dd></div>
  );
  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'platform.nav.health')} meta={<p className="muted">{t(locale, 'platform.health.lead')}</p>} />
      {!h && <p className="error" role="alert">{t(locale, r.status === 429 ? 'auth.error.rateLimited' : 'error.generic')}</p>}
      {h && (
        <section className="card">
          <dl className="za-health">
            {row('platform.health.api', <span className="za-badge za-badge-g">{t(locale, 'platform.health.ok')}</span>)}
            {row('platform.health.database', <span className="za-badge za-badge-g">{t(locale, 'platform.health.ok')}</span>)}
            {row('platform.health.migrations', <>
              <span className={h.migrations.upToDate ? 'za-badge za-badge-g' : 'za-badge za-badge-r'}>{t(locale, h.migrations.upToDate ? 'platform.health.upToDate' : 'platform.health.behind')}</span>{' '}
              {t(locale, 'platform.health.migrationsValue', { applied: h.migrations.applied, expected: h.migrations.expected, latest: h.migrations.latest ?? t(locale, 'platform.health.unknown') })}
            </>)}
            {row('platform.health.clamav', <span className={h.clamav === 'ok' ? 'za-badge za-badge-g' : h.clamav === 'unreachable' ? 'za-badge za-badge-r' : 'za-badge za-badge-s'}>{t(locale, CLAMAV[h.clamav] ?? 'platform.health.unknown')}</span>)}
            {row('platform.health.mail', <YesNo locale={locale} value={h.mail.configured} />)}
            {row('platform.health.version', h.release.version)}
            {row('platform.health.commit', h.release.commit ?? t(locale, 'platform.health.unknown'))}
          </dl>
        </section>
      )}
    </div>
  );
}
