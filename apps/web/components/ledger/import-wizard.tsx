'use client';
// İçe aktarma sihirbazı (K134–K138): yükle → sütun eşle → denetle (hatalı satırlar: numara + neden) → onayla → geri al.
// Yalnız sahip ve yönetici; API 403/404 dönerse ekran yalnız hata iletisi gösterir. Satır içi stil ve betik yok (CSP);
// dosyadaki hücreler yalnız metin olarak çizilir (React kaçışı), formül olarak yorumlanmaz.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, type ImportBatch, type ImportKind, type ImportMapping, type ImportPreview, type ImportSummary } from '@accrora/api-client';
import { IMPORT_PREVIEW_TTL_SECONDS } from '@accrora/core';
import { catalogs, t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { EmptyState, PageHead, TableScroll } from '../app/ui.tsx';
import { errorText } from './common.tsx';

const FIELDS: Record<ImportKind, readonly string[]> = {
  accounts: ['code', 'name', 'type', 'subtype', 'normalBalance'],
  contacts: ['kind', 'name', 'email', 'taxId'],
  // Banka ekstresi kendi ekranından yüklenir (hesap seçimi ve biçim, M5); burada yalnız geçmişte görünür.
  bank_statement: [],
};
const DELIMITER: Record<string, MessageKey> = { ',': 'import.delimiter.comma', ';': 'import.delimiter.semicolon', '\t': 'import.delimiter.tab' };

/** Dinamik anahtar: katalogda yoksa anahtarın kendisi (ör. bilinmeyen neden kodu). */
function tk(locale: Locale, key: string, vars?: Record<string, string | number>): string {
  return key in catalogs[locale] ? t(locale, key as MessageKey, vars) : key;
}

function importError(locale: Locale, error: unknown): string {
  if (error instanceof ApiError && `import.error.${error.code}` in catalogs[locale]) return tk(locale, `import.error.${error.code}`);
  return errorText(locale, error);
}

export function ImportScreen({ locale, id }: { locale: Locale; id: string }) {
  const [history, setHistory] = useState<ImportSummary[] | null>(null);
  const [kind, setKind] = useState<ImportKind>('accounts');
  const [batch, setBatch] = useState<ImportBatch | null>(null);
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setHistory(await api.listImports(id));
    } catch (e) {
      setError(importError(locale, e));
    }
  }, [id, locale]);
  useEffect(() => { void load(); }, [load]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(importError(locale, e));
    } finally {
      setBusy(false);
    }
  }

  async function onUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('file');
    if (!(file instanceof File) || file.size === 0) {
      setError(t(locale, 'import.error.csv_empty'));
      return;
    }
    await run(async () => {
      const b = await api.uploadImport(id, kind, file, file.name);
      setBatch(b);
      setMapping({ ...b.suggestedMapping });
      setPreview(null);
      await load();
    });
  }

  async function onPreview() {
    if (!batch) return;
    await run(async () => { setPreview(await api.previewImport(id, batch.id, mapping)); });
  }

  async function onApply() {
    if (!batch) return;
    await run(async () => {
      const r = await api.applyImport(id, batch.id, mapping);
      setBatch(null);
      setPreview(null);
      await load();
      setNotice(t(locale, 'import.applied', { created: r.created, skipped: r.skipped }));
    });
  }

  async function onUndo(batchId: string) {
    if (!window.confirm(t(locale, 'import.undo.help'))) return;
    await run(async () => {
      const r = await api.undoImport(id, batchId);
      await load();
      setNotice(t(locale, 'import.undone', { removed: r.removed, archived: r.archived }));
    });
  }

  function setField(field: string, value: string) {
    setMapping((m) => ({ ...m, [field]: value === '' ? null : Number(value) }));
    setPreview(null);
  }

  const fields = batch ? FIELDS[batch.kind] : [];
  const created = preview?.items.filter((i) => i.action === 'create') ?? [];
  const skipped = preview?.items.filter((i) => i.action === 'skip') ?? [];
  const cols = batch?.kind === 'contacts' ? ['kind', 'name', 'email', 'taxId'] : ['code', 'name', 'type', 'subtype'];

  return (
    <div className="stack wide" data-testid="import-screen">
      <PageHead title={t(locale, 'import.title')} meta={<p className="muted">{t(locale, 'import.intro')}</p>} />
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p role="status" data-testid="import-notice">{notice}</p>}

      {!batch && (
        <form className="card stack" onSubmit={(e) => void onUpload(e)} aria-labelledby="import-upload-title">
          <h2 id="import-upload-title">{t(locale, 'import.step.upload')}</h2>
          <label>
            {t(locale, 'import.kind.label')}
            <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as ImportKind)} data-testid="import-kind">
              <option value="accounts">{t(locale, 'import.kind.accounts')}</option>
              <option value="contacts">{t(locale, 'import.kind.contacts')}</option>
            </select>
          </label>
          <label>
            {t(locale, 'import.file.label')}
            <input name="file" type="file" accept=".csv,text/csv" required aria-describedby="import-file-help" data-testid="import-file" />
          </label>
          <p className="muted" id="import-file-help">{t(locale, 'import.file.help', { hours: IMPORT_PREVIEW_TTL_SECONDS / 3600 })}</p>
          <div><button className="button primary" type="submit" disabled={busy} data-testid="import-upload">{t(locale, 'import.upload.button')}</button></div>
        </form>
      )}

      {batch && (
        <section className="card stack" aria-labelledby="import-mapping-title" data-testid="import-mapping">
          <h2 id="import-mapping-title">{t(locale, 'import.step.mapping')}</h2>
          <p className="muted">
            {t(locale, 'import.uploaded', {
              rows: batch.rowCount, file: batch.fileName, encoding: batch.encoding.toUpperCase(),
              delimiter: t(locale, DELIMITER[batch.delimiter] ?? 'import.delimiter.comma'),
            })}
          </p>
          <h3>{t(locale, 'import.sample.title')}</h3>
          <TableScroll label={t(locale, 'import.sample.title')}>
            <table>
              <thead><tr>{batch.headers.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
              <tbody>{batch.sample.map((row, r) => <tr key={r}>{row.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody>
            </table>
          </TableScroll>
          <p className="muted">{t(locale, 'import.mapping.help')}</p>
          <div className="za-import-grid">
            {fields.map((f) => (
              <label key={f}>
                {tk(locale, `import.field.${f}`)}
                <select value={mapping[f] ?? ''} onChange={(e) => setField(f, e.target.value)} data-testid={`import-map-${f}`}>
                  <option value="">{t(locale, 'import.mapping.none')}</option>
                  {batch.headers.map((h, i) => <option key={i} value={i}>{h || `#${i + 1}`}</option>)}
                </select>
              </label>
            ))}
          </div>
          <div><button className="button" type="button" onClick={() => void onPreview()} disabled={busy} data-testid="import-preview">{t(locale, 'import.preview.button')}</button></div>
        </section>
      )}

      {batch && preview && (
        <section className="card stack" aria-labelledby="import-preview-title" data-testid="import-preview-result">
          <h2 id="import-preview-title">{t(locale, 'import.step.preview')}</h2>
          <p role="status">{t(locale, 'import.preview.summary', { total: preview.total, valid: preview.valid, skipped: preview.skipped, errors: preview.errors.length })}</p>
          {preview.errors.length > 0 && (
            <>
              <h3>{t(locale, 'import.errors.title')}</h3>
              <p className="error">{t(locale, 'import.errors.blocked')}</p>
              <TableScroll label={t(locale, 'import.errors.title')}>
                <table data-testid="import-errors">
                  <thead><tr><th scope="col">{t(locale, 'import.errors.row')}</th><th scope="col">{t(locale, 'import.errors.column')}</th><th scope="col">{t(locale, 'import.errors.reason')}</th></tr></thead>
                  <tbody>
                    {preview.errors.map((e) => (
                      <tr key={`${e.row}-${e.reason}`}>
                        <td className="num">{e.row}</td>
                        <td>{e.field ? tk(locale, `import.field.${e.field}`).replace(/ \*.*$/, '').replace(/ \(.*\)$/, '') : ''}</td>
                        <td>{tk(locale, `import.reason.${e.reason}`)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </>
          )}
          {skipped.length > 0 && (
            <>
              <h3>{t(locale, 'import.skipped.title')}</h3>
              <ul>{skipped.map((i) => <li key={i.row}>{t(locale, 'import.errors.row')} {i.row}: {String(i.values.code ?? i.values.name ?? '')} — {tk(locale, `import.reason.${i.reason ?? ''}`)}</li>)}</ul>
            </>
          )}
          {created.length > 0 && (
            <>
              <h3>{t(locale, 'import.rows.title')}</h3>
              <TableScroll label={t(locale, 'import.rows.title')}>
                <table>
                  <thead><tr><th scope="col">{t(locale, 'import.errors.row')}</th>{cols.map((c) => <th key={c} scope="col">{tk(locale, `import.field.${c}`).replace(/ \*.*$/, '').replace(/ \(.*\)$/, '')}</th>)}</tr></thead>
                  <tbody>
                    {created.slice(0, 50).map((i) => (
                      <tr key={i.row}><td className="num">{i.row}</td>{cols.map((c) => <td key={c}>{i.values[c] === null || i.values[c] === undefined ? '' : String(i.values[c])}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
              {created.length > 50 && <p className="muted">{t(locale, 'import.rows.more', { shown: 50, total: created.length })}</p>}
            </>
          )}
          <p className="muted" id="import-apply-note">{t(locale, 'import.apply.confirm')}</p>
          <div>
            <button className="button primary" type="button" onClick={() => void onApply()} aria-describedby="import-apply-note"
              disabled={busy || preview.errors.length > 0 || preview.valid === 0} data-testid="import-apply">
              {t(locale, 'import.apply.button', { count: preview.valid })}
            </button>
          </div>
        </section>
      )}

      <section className="card stack" aria-labelledby="import-history-title">
        <h2 id="import-history-title">{t(locale, 'import.history.title')}</h2>
        <p className="muted">{t(locale, 'import.undo.help')}</p>
        {history && history.length === 0 && <EmptyState text={t(locale, 'import.history.empty')} />}
        {history && history.length > 0 && (
          <TableScroll label={t(locale, 'import.history.title')}>
            <table data-testid="import-history">
              <thead>
                <tr>
                  <th scope="col">{t(locale, 'import.history.date')}</th><th scope="col">{t(locale, 'import.history.kind')}</th>
                  <th scope="col">{t(locale, 'import.history.file')}</th><th scope="col">{t(locale, 'import.history.status')}</th><th scope="col"><span className="za-vh">{t(locale, 'import.undo.button')}</span></th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td>{h.createdAt.slice(0, 10)}</td>
                    <td>{tk(locale, `import.kind.${h.kind}`)}</td>
                    <td>{h.fileName}</td>
                    <td>{tk(locale, `import.status.${h.status}`)}</td>
                    <td>{h.status === 'applied' && (
                      <button className="linklike" type="button" onClick={() => void onUndo(h.id)} disabled={busy}>{t(locale, 'import.undo.button')}</button>
                    )}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </section>
    </div>
  );
}

/** Defter ayarlarındaki giriş kartı: yalnız içe aktarabilen (sahip/yönetici) kullanıcıya görünür. */
export function ImportEntryCard({ locale, id }: { locale: Locale; id: string }) {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let live = true;
    api.listImports(id).then(() => { if (live) setAllowed(true); }, () => { if (live) setAllowed(false); });
    return () => { live = false; };
  }, [id]);
  if (!allowed) return null;
  return (
    <section className="card stack" aria-labelledby="import-entry-title" data-testid="import-entry">
      <h2 id="import-entry-title">{t(locale, 'import.settings.title')}</h2>
      <p>{t(locale, 'import.settings.text')}</p>
      <p><a className="button" href={`/${locale}/organizations/${id}/import`}>{t(locale, 'import.settings.link')}</a></p>
    </section>
  );
}
