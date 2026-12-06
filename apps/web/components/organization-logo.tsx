'use client';
// Şirket logosu paneli (K150): yalnız PNG, JPEG veya WebP, en çok 1 MiB (betik taşıyabilen vektör biçimi yok). Tür ve boyut
// sunucuda içerikten yeniden denetlenir ve dosya ClamAV'dan geçer (K74). Yükleme ve kaldırma yalnız sahip/yönetici;
// kaldırma yumuşaktır (dosya ve kayıt saklanır, logo gizlenir). Satır içi stil yok (CSP).
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ApiError, type Organization } from '@accrora/api-client';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../lib/api.ts';
import { OrgAvatar } from './app/org-avatar.tsx';

const MAX_LOGO_BYTES = 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function errorKey(e: unknown): MessageKey {
  if (e instanceof ApiError) {
    if (e.status === 413) return 'org.logo.tooLarge';
    if (e.status === 415 || e.code === 'unsupported_file_type') return 'org.logo.badType';
    if (e.code === 'malware_detected') return 'org.logo.malware';
    if (e.code === 'scanner_unavailable') return 'org.logo.scanner';
  }
  return 'error.generic';
}

export function OrganizationLogoPanel({ locale, id }: { locale: Locale; id: string }) {
  const [org, setOrg] = useState<Organization | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();

  const load = useCallback(async () => {
    try {
      setOrg(await api.getOrganization(id));
    } catch {
      setError(t(locale, 'error.generic'));
    }
  }, [id, locale]);
  useEffect(() => { void load(); }, [load]);

  function choose(f: File | null) {
    setMessage(null);
    setError(null);
    if (f && f.size > MAX_LOGO_BYTES) {
      setError(t(locale, 'org.logo.tooLarge'));
      setFile(null);
      return;
    }
    if (f && !TYPES.includes(f.type)) {
      setError(t(locale, 'org.logo.badType'));
      setFile(null);
      return;
    }
    setFile(f);
  }

  async function onUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await api.uploadOrganizationLogo(id, file);
      setMessage(t(locale, 'org.logo.saved'));
      setFile(null);
      if (input.current) input.current.value = '';
      await load();
    } catch (e) {
      setError(t(locale, errorKey(e)));
    } finally {
      setBusy(false);
    }
  }

  async function onRemove() {
    setBusy(true);
    setError(null);
    try {
      await api.removeOrganizationLogo(id);
      setMessage(t(locale, 'org.logo.removed'));
      await load();
    } catch (e) {
      setError(t(locale, errorKey(e)));
    } finally {
      setBusy(false);
    }
  }

  if (!org) return error ? <p className="error" role="alert">{error}</p> : null;
  const canEdit = org.role === 'owner' || org.role === 'admin';
  return (
    <form className="stack card za-logo-panel" onSubmit={onUpload} aria-labelledby={`${hintId}-t`} data-testid="org-logo">
      <h2 id={`${hintId}-t`}>{t(locale, 'org.logo.title')}</h2>
      <div className="za-logo-row">
        <OrgAvatar name={org.displayName} orgId={org.id} logoId={org.logoId} size="l" />
        <p className="muted" id={hintId}>{org.logoId ? t(locale, 'org.logo.hint') : `${t(locale, 'org.logo.none')} ${t(locale, 'org.logo.hint')}`}</p>
      </div>
      {canEdit ? (
        <>
          <label>
            {t(locale, 'org.logo.file')}
            <input ref={input} type="file" name="logo" accept="image/png,image/jpeg,image/webp" aria-describedby={hintId}
              onChange={(e) => choose(e.target.files?.[0] ?? null)} disabled={busy} />
          </label>
          <div className="actions">
            <button className="button primary" type="submit" disabled={!file || busy}>{t(locale, 'org.logo.upload')}</button>
            {org.logoId && <button className="button" type="button" onClick={() => void onRemove()} disabled={busy}>{t(locale, 'org.logo.remove')}</button>}
          </div>
        </>
      ) : <p className="muted">{t(locale, 'org.logo.readOnly')}</p>}
      {message && <p role="status">{message}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
