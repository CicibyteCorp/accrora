'use client';
// Destek kuyruğunda talep işlemleri (K123): yanıt veya iç not (isteğe bağlı durum değişikliğiyle) ve yalnız durum
// değişikliği. İstekler tarayıcıdan aynı kökene gider; API kapısı (K106) başkasına 404 verir. Başarıdan sonra sayfa
// sunucuda yeniden çizilir (her görüntüleme platform denetim kaydına yazılır).
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { supportErrorText } from './common.tsx';

export function SupportAdminActions({ locale, id, transitions }: { locale: Locale; id: string; transitions: readonly string[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>, form: HTMLFormElement) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      form.reset();
      router.refresh();
    } catch (e) {
      setError(supportErrorText(locale, e));
    } finally {
      setBusy(false);
    }
  }

  function onReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const f = new FormData(formEl);
    const body = String(f.get('body') ?? '').trim();
    if (!body) return;
    const status = String(f.get('status') ?? '');
    void run(() => api.platformSupportReply(id, { body, internal: f.get('internal') === 'on', ...(status ? { status } : {}) }), formEl);
  }

  function onStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const status = String(new FormData(formEl).get('status') ?? '');
    if (status) void run(() => api.platformSupportStatus(id, status), formEl);
  }

  const label = (s: string) => t(locale, `support.status.${s}` as MessageKey);
  return (
    <>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <form className="stack card" onSubmit={onReply} aria-labelledby="support-admin-reply">
        <h2 id="support-admin-reply">{t(locale, 'platform.support.reply')}</h2>
        <label>
          {t(locale, 'platform.support.message')}
          <textarea name="body" required maxLength={10000} rows={4} />
        </label>
        <label className="check"><input type="checkbox" name="internal" /> {t(locale, 'platform.support.internal')}</label>
        <label>
          {t(locale, 'platform.support.statusAfter')}
          <select name="status" defaultValue="">
            <option value="">{t(locale, 'platform.support.keepStatus')}</option>
            {transitions.map((s) => <option key={s} value={s}>{label(s)}</option>)}
          </select>
        </label>
        <div className="actions"><button className="button primary" type="submit" disabled={busy}>{t(locale, 'platform.support.send')}</button></div>
      </form>
      {transitions.length > 0 ? (
        <form className="za-search card" onSubmit={onStatus} aria-labelledby="support-admin-status">
          <h2 id="support-admin-status" className="za-vh">{t(locale, 'platform.support.statusSection')}</h2>
          <label>
            {t(locale, 'platform.support.newStatus')}
            <select name="status" defaultValue={transitions[0]}>
              {transitions.map((s) => <option key={s} value={s}>{label(s)}</option>)}
            </select>
          </label>
          <button className="button" type="submit" disabled={busy}>{t(locale, 'platform.support.changeStatus')}</button>
        </form>
      ) : null}
    </>
  );
}
