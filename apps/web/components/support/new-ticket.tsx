'use client';
// Yeni destek talebi (K116): tür, başlık, açıklama, isteğe bağlı ekler (mevcut tarama ve boyut yolu). Otomatik bağlam
// yalnız geldiği sayfanın yolu ve dil (uygulama sürümü ve tarayıcı adı sunucuda eklenir). Kural referansı
// (/support/new?type=correction&ref=rule:<kimlik>) yalnız sıkı desene uyarsa gelir ve görünür.
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError } from '@accrora/api-client';
import { SUPPORT_TYPES, type SupportType } from '@accrora/core';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { orgIdFromPath } from '../../lib/app/nav.ts';
import { supportTicketBody, type NewTicketPrefill } from '../../lib/support.ts';
import { PageHead } from '../app/ui.tsx';
import { supportErrorText } from './common.tsx';

export function NewTicket({ locale, prefill }: { locale: Locale; prefill: NewTicketPrefill }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inOrg = prefill.from ? orgIdFromPath(prefill.from) !== null : false;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
    setBusy(true);
    setError(null);
    try {
      const ticket = await api.createSupportTicket(supportTicketBody({
        type: String(form.get('type')) as SupportType,
        title: String(form.get('title') ?? ''),
        description: String(form.get('description') ?? ''),
        from: prefill.from,
        locale,
        ref: prefill.ref,
      }));
      let failed = false;
      for (const file of files) {
        try {
          await api.uploadSupportAttachment(ticket.id, file, file.name);
        } catch {
          failed = true;
        }
      }
      router.push(`/${locale}/support/${ticket.id}${failed ? '?upload=failed' : ''}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        router.replace(`/${locale}/sign-in?next=/${locale}/support/new`);
        return;
      }
      setError(supportErrorText(locale, e));
      setBusy(false);
    }
  }

  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'support.new.title')} meta={<p className="muted">{t(locale, 'support.new.lead')}</p>} />
      <form className="stack card za-support-form" onSubmit={onSubmit}>
        {prefill.ref ? <p className="za-support-ref">{t(locale, prefill.ref.startsWith('guide:') ? 'support.new.refGuide' : prefill.ref.startsWith('directory:') ? 'support.new.refDirectory' : 'support.new.ref', { ref: prefill.ref })}</p> : null}
        <label>
          {t(locale, 'support.field.type')}
          <select name="type" defaultValue={prefill.type} required>
            {SUPPORT_TYPES.map((type) => <option key={type} value={type}>{t(locale, `support.type.${type}` as MessageKey)}</option>)}
          </select>
        </label>
        <label>
          {t(locale, 'support.field.title')}
          <input name="title" type="text" required maxLength={200} autoComplete="off" />
        </label>
        <label>
          {t(locale, 'support.field.description')}
          <textarea name="description" required maxLength={10000} rows={6} />
        </label>
        <label>
          {t(locale, 'support.field.attachments')}
          <input name="files" type="file" multiple accept="application/pdf,image/png,image/jpeg,image/webp" aria-describedby="support-files-hint" />
        </label>
        <p id="support-files-hint" className="muted">{t(locale, 'support.field.attachmentsHint')}</p>
        <p className="muted">{t(locale, 'support.new.context')}</p>
        {inOrg ? <p className="muted">{t(locale, 'support.new.organization')}</p> : null}
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="actions">
          <button className="button primary" type="submit" disabled={busy}>{busy ? t(locale, 'support.new.sending') : t(locale, 'support.new.submit')}</button>
        </div>
      </form>
    </div>
  );
}
