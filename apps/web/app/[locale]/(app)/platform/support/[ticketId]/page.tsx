// Platform paneli: tek destek talebi (K119). İç notlar yalnız burada görünür; yanıt, iç not ve durum değişikliği
// istemci bileşeninden API'ye gider. Görüntüleme platform denetim kaydına yazılır.
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { t, type MessageKey } from '@accrora/i18n';
import { localeFrom } from '../../../../../../lib/locale.ts';
import { platform } from '../../../../../../lib/platform.ts';
import { PageHead, StatusBadge } from '../../../../../../components/app/ui.tsx';
import { NotEligible, platformGate } from '../../../../../../components/app/platform.tsx';
import { SupportAdminActions } from '../../../../../../components/support/admin-actions.tsx';
import { formatDateTime, TypeBadge } from '../../../../../../components/support/common.tsx';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIRECTORY_REF = /^directory:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CONTEXT_KEYS = ['path', 'appVersion', 'locale', 'userAgent'] as const;

export default async function PlatformSupportTicketPage({ params }: { params: Promise<{ locale: string; ticketId: string }> }) {
  const locale = await localeFrom(params);
  const { ticketId } = await params;
  if (!UUID.test(ticketId)) notFound();
  const gate = await platformGate();
  if (!gate.eligible) return <NotEligible locale={locale} reasons={gate.reasons} />;
  const r = await platform.supportTicket(gate.headers, ticketId);
  if (r.status === 404) notFound();
  if (!r.body) return <p className="error" role="alert">{t(locale, r.status === 429 ? 'auth.error.rateLimited' : 'error.generic')}</p>;
  const ticket = r.body;
  const status = (s: string | null) => (s ? t(locale, `support.status.${s}` as MessageKey) : '');
  return (
    <div className="stack wide">
      <PageHead
        title={ticket.title}
        meta={(
          <p className="za-meta">
            <span>{t(locale, 'support.ticket.number', { number: ticket.number })}</span>{' '}
            <TypeBadge locale={locale} type={ticket.type} />{' '}
            <StatusBadge locale={locale} kind="support" status={ticket.status} />
          </p>
        )}
        actions={<Link href={`/${locale}/platform/support`}>{t(locale, 'platform.support.back')}</Link>}
      />
      <section className="card stack" aria-labelledby="support-who">
        <h2 id="support-who" className="za-vh">{t(locale, 'platform.support.col.user')}</h2>
        <p className="za-cell-wrap">{t(locale, 'platform.support.user', { name: ticket.user.name, email: ticket.user.email })}</p>
        {ticket.organization ? <p className="za-cell-wrap">{t(locale, 'platform.support.organization', { name: ticket.organization.name })}</p> : null}
        {ticket.ref ? <p className="za-support-ref">{t(locale, 'support.new.ref', { ref: ticket.ref })}</p> : null}
        {/* Rehber girişi bildirimi (K164): profil ve "Yayından kaldır + kilitle" platform panelinde. */}
        {ticket.ref && DIRECTORY_REF.test(ticket.ref) ? (
          <p><Link href={`/${locale}/platform/directory/${ticket.ref.slice('directory:'.length)}`} data-directory-admin-link>{t(locale, 'platform.directory.open')}</Link></p>
        ) : null}
        <dl className="za-health">
          {CONTEXT_KEYS.filter((k) => ticket.context[k]).map((k) => (
            <div className="za-health-row" key={k}>
              <dt>{t(locale, `support.context.${k}` as MessageKey)}</dt>
              <dd className="za-cell-wrap">{ticket.context[k]}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="card stack" aria-labelledby="support-thread">
        <h2 id="support-thread">{t(locale, 'support.ticket.messages')}</h2>
        <ol className="za-thread">
          {ticket.messages.map((m) => (
            <li key={m.id} className={m.internal ? 'za-msg za-msg-internal' : m.author === 'support' ? 'za-msg za-msg-support' : 'za-msg'}>
              <p className="za-msg-head">
                <strong>{m.author === 'support' ? m.authorName || t(locale, 'support.author.support') : ticket.user.name}</strong>{' '}
                {m.internal ? <span className="za-badge za-badge-v">{t(locale, 'platform.support.internalBadge')}</span> : null}{' '}
                <span className="muted">{formatDateTime(locale, m.createdAt)}</span>
              </p>
              <p className="za-msg-body">{m.body}</p>
            </li>
          ))}
        </ol>
      </section>
      {ticket.attachments.length > 0 ? (
        <section className="card stack" aria-labelledby="support-files">
          <h2 id="support-files">{t(locale, 'support.ticket.attachments')}</h2>
          <ul className="za-files">
            {ticket.attachments.map((a) => (
              <li key={a.id}>
                <a href={`/api/v1/platform/support/${ticket.id}/attachments/${a.id}`} download>{a.name}</a> <span className="muted">{Math.ceil(a.size / 1024)} KiB</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {ticket.events.length > 0 ? (
        <section className="card stack" aria-labelledby="support-history">
          <h2 id="support-history">{t(locale, 'support.ticket.history')}</h2>
          <ul className="za-history">
            {ticket.events.map((e, i) => (
              <li key={`${e.createdAt}-${i}`}>
                <span className="muted">{formatDateTime(locale, e.createdAt)}</span>{' '}
                {e.kind === 'attachment_quarantined'
                  ? t(locale, 'platform.support.quarantined', { signature: e.signature ?? '?' })
                  : t(locale, 'support.event', {
                    from: status(e.from), to: status(e.to),
                    by: t(locale, e.by === 'support' ? 'support.event.by.support' : 'support.event.by.user'),
                  })}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <SupportAdminActions locale={locale} id={ticket.id} transitions={ticket.transitions} />
    </div>
  );
}
