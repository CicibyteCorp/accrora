'use client';
// Veri dışa aktarma (K121–K123): yalnız dışa aktarabilen kullanıcıya görünür (sahip ya da izinli muhasebeci; API 403
// dönerse bölüm hiç çizilmez). Muhasebeci izni anahtarları yalnız sahibe. İndirme, oturuma bağlı kısa ömürlü bilet
// alındıktan sonra tarayıcının kendi indiricisiyle yapılır (arşiv sayfanın belleğine alınmaz). Satır içi stil yok.
import { useCallback, useEffect, useState } from 'react';
import type { ExportStatus } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { errorText } from './common.tsx';

export function formatBytes(locale: Locale, bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return new Intl.NumberFormat(locale, { style: 'unit', unit: 'kilobyte', maximumFractionDigits: 0 }).format(Math.max(1, Math.round(bytes / 1024)));
  return new Intl.NumberFormat(locale, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 }).format(mb);
}

export function ExportDataPanel({ locale, id }: { locale: Locale; id: string }) {
  const [status, setStatus] = useState<ExportStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await api.exportStatus(id));
    } catch {
      setStatus(null);
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  if (!status?.canExport) return null;

  async function start() {
    setBusy(true);
    setError(null);
    setStarted(null);
    try {
      const ticket = await api.requestExport(id);
      setStarted(formatBytes(locale, ticket.estimate.bytes));
      window.location.assign(`/api${ticket.downloadPath}`);
    } catch (e) {
      setError(errorText(locale, e));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(userId: string, allowed: boolean) {
    setError(null);
    try {
      await api.setExportPermission(id, userId, allowed);
      await load();
    } catch (e) {
      setError(errorText(locale, e));
    }
  }

  const e = status.estimate;
  return (
    <section className="card stack" aria-labelledby="export-title" data-testid="export-data">
      <h2 id="export-title">{t(locale, 'export.title')}</h2>
      <p>{t(locale, 'export.intro')}</p>
      <p className="muted" data-testid="export-estimate">
        {t(locale, 'export.estimate', { records: String(e.records), attachments: String(e.attachments), size: formatBytes(locale, e.bytes) })}
      </p>
      <div>
        <button className="button primary" type="button" onClick={() => void start()} disabled={busy} aria-describedby="export-note">
          {t(locale, 'export.button')}
        </button>
      </div>
      <p className="muted" id="export-note">{t(locale, 'export.note')}</p>
      {busy && <p role="status"><progress aria-label={t(locale, 'export.preparing')} /> {t(locale, 'export.preparing')}</p>}
      {started && <p role="status">{t(locale, 'export.started', { size: started })}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {status.owner && status.accountants && (
        <fieldset className="stack">
          <legend>{t(locale, 'export.permissions.title')}</legend>
          <p className="muted">{t(locale, 'export.permissions.help')}</p>
          {status.accountants.length === 0
            ? <p className="muted">{t(locale, 'export.permissions.none')}</p>
            : status.accountants.map((a) => (
              <label className="check" key={a.userId}>
                <input type="checkbox" checked={a.allowed} onChange={(ev) => void toggle(a.userId, ev.target.checked)} />
                {t(locale, 'export.permissions.allow', { name: a.name, email: a.email })}
              </label>
            ))}
        </fieldset>
      )}
    </section>
  );
}
