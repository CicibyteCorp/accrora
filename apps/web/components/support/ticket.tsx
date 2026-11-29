'use client';
// Kullanıcının tek talebi (K120–K122): yazışma (iç notlar API'den hiç gelmez), ekler, durum geçmişi, eklenen bağlam,
// yanıt ve dosya ekleme. Açılınca okundu işaretlenir ve yerleşim yenilenir (üst çubuktaki rozet düşer).
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiError, type SupportTicket } from '@accrora/api-client';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { PageHead, StatusBadge } from '../app/ui.tsx';
import { formatDateTime, supportErrorText, TypeBadge } from './common.tsx';

const CONTEXT_KEYS = ['path', 'appVersion', 'locale', 'userAgent'] as const;

export function SupportTicketView({ locale, id, uploadFailed }: { locale: Locale; id: string; uploadFailed: boolean }) {
  const router = useRouter();
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [error, setError] = useState<string | null>(uploadFailed ? t(locale, 'support.error.uploadFailed') : null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const next = await api.getSupportTicket(id);
      setTicket(next);
      if (next.unread) {
        await api.markSupportRead(id).catch(() => {});
        router.refresh();
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) router.replace(`/${locale}/sign-in?next=/${locale}/support/${id}`);
      else if (e instanceof ApiError && e.status === 404) setMissing(true);
      else setError(t(locale, 'error.generic'));
    }
  }, [id, locale, router]);

  useEffect(() => { void load(); }, [load]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
      return true;
    } catch (e) {
      setError(supportErrorText(locale, e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const body = String(new FormData(formEl).get('body') ?? '').trim();
    if (!body) return;
    if (await act(() => api.replySupportTicket(id, body))) formEl.reset();
  }

  async function onUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    if (await act(() => api.uploadSupportAttachment(id, file, file.name)) && fileRef.current) fileRef.current.value = '';
  }

  if (missing) return <p className="error" role="alert">{t(locale, 'error.notFound')}</p>;
  if (!ticket) return error ? <p className="error" role="alert">{error}</p> : <p>{t(locale, 'common.loading')}</p>;
  const closed = ticket.status === 'closed';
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
        actions={<Link href={`/${locale}/support`}>{t(locale, 'support.ticket.back')}</Link>}
      />
      {ticket.ref ? <p className="za-support-ref">{t(locale, 'support.new.ref', { ref: ticket.ref })}</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}

      <section className="card stack" aria-labelledby="support-messages">
        <h2 id="support-messages">{t(locale, 'support.ticket.messages')}</h2>
        <ol className="za-thread">
          {ticket.messages.map((m) => (
            <li key={m.id} className={m.author === 'support' ? 'za-msg za-msg-support' : 'za-msg'}>
              <p className="za-msg-head">
                <strong>{t(locale, m.author === 'support' ? 'support.author.support' : 'support.author.user')}</strong>{' '}
                <span className="muted">{formatDateTime(locale, m.createdAt)}</span>
              </p>
              <p className="za-msg-body">{m.body}</p>
            </li>
          ))}
        </ol>
        {closed ? <p className="muted">{t(locale, 'support.ticket.closedNote')}</p> : (
          <form className="stack" onSubmit={onReply}>
            <label>
              {t(locale, 'support.reply.label')}
              <textarea name="body" required maxLength={10000} rows={4} />
            </label>
            <div className="actions">
              <button className="button primary" type="submit" disabled={busy}>{t(locale, 'support.reply.submit')}</button>
            </div>
          </form>
        )}
      </section>

      <section className="card stack" aria-labelledby="support-files">
        <h2 id="support-files">{t(locale, 'support.ticket.attachments')}</h2>
        {ticket.attachments.length > 0 ? (
          <ul className="za-files">
            {ticket.attachments.map((a) => (
              <li key={a.id}><a href={api.supportAttachmentUrl(id, a.id)} download>{a.name}</a> <span className="muted">{Math.ceil(a.size / 1024)} KiB</span></li>
            ))}
          </ul>
        ) : null}
        {closed ? null : (
          <form className="za-search" onSubmit={onUpload}>
            <label>
              {t(locale, 'support.ticket.addFile')}
              <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" aria-describedby="support-file-hint" />
            </label>
            <button className="button" type="submit" disabled={busy}>{t(locale, 'support.ticket.upload')}</button>
            <p id="support-file-hint" className="muted">{t(locale, 'support.field.attachmentsHint')}</p>
          </form>
        )}
      </section>

      {ticket.events.length > 0 ? (
        <section className="card stack" aria-labelledby="support-history">
          <h2 id="support-history">{t(locale, 'support.ticket.history')}</h2>
          <ul className="za-history">
            {ticket.events.map((e, i) => (
              <li key={`${e.createdAt}-${i}`}>
                <span className="muted">{formatDateTime(locale, e.createdAt)}</span>{' '}
                {t(locale, 'support.event', {
                  from: t(locale, `support.status.${e.from}` as MessageKey),
                  to: t(locale, `support.status.${e.to}` as MessageKey),
                  by: t(locale, e.by === 'support' ? 'support.event.by.support' : 'support.event.by.user'),
                })}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="card stack" aria-labelledby="support-context">
        <h2 id="support-context">{t(locale, 'support.ticket.context')}</h2>
        <dl className="za-health">
          {CONTEXT_KEYS.filter((k) => ticket.context[k]).map((k) => (
            <div className="za-health-row" key={k}>
              <dt>{t(locale, `support.context.${k}` as MessageKey)}</dt>
              <dd className="za-cell-wrap">{ticket.context[k]}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
