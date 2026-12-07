'use client';
// Rehber profili denetim işlemleri (K164–K166): "Yayından kaldır + kilitle" veya "Kilidi aç"; gerekçe zorunlu ve denetim
// kaydına yazılır. İstek aynı kökene gider; API kapısı (K110) başkasına 404 verir. Başarıdan sonra sayfa yeniden çizilir.
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../lib/api.ts';
import { supportErrorText } from './support/common.tsx';

export function DirectoryLockActions({ locale, id, locked }: { locale: Locale; id: string; locked: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const reason = String(new FormData(form).get('reason') ?? '').trim();
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      await api.platformDirectoryLock(id, !locked, reason);
      form.reset();
      router.refresh();
    } catch (e) {
      setError(supportErrorText(locale, e));
    } finally {
      setBusy(false);
    }
  }

  const key = locked ? 'unlock' : 'lock';
  return (
    <form className="stack card" onSubmit={onSubmit} aria-labelledby="dir-lock-title" {...(locked ? { 'data-directory-unlock': '' } : { 'data-directory-lock': '' })}>
      <h2 id="dir-lock-title">{t(locale, locked ? 'platform.directory.unlock' : 'platform.directory.lock')}</h2>
      <p className="muted">{t(locale, locked ? 'platform.directory.unlockHelp' : 'platform.directory.lockHelp')}</p>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <label>
        {t(locale, 'platform.directory.reason')}
        <textarea name="reason" required maxLength={500} rows={3} />
      </label>
      <div className="actions">
        <button className={locked ? 'button' : 'button primary'} type="submit" disabled={busy} data-action={key}>
          {t(locale, locked ? 'platform.directory.unlock' : 'platform.directory.lock')}
        </button>
      </div>
    </form>
  );
}
