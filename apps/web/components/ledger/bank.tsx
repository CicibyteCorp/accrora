'use client';
// M5 banka mutabakatı (K201–K208): hesap seçimi → ekstre yükleme (içe aktarma çekirdeği, kind=bank_statement) → sütun ve
// biçim seçimi (belirsizse sorulur) → önizleme (hatalı satırlar, olası mükerrer kararları) → uygulama; öneriyi onaylayarak
// ya da elle eşleştirme; eşleşmeyen satırdan kayıt (belge yolu); mutabakat farkı ve kilit / kilit açma.
// Yalnız sahip ve yönetici; API 403/404 dönerse ekran yalnız hata iletisi gösterir. Satır içi stil ve betik yok (CSP);
// dosya hücreleri yalnız metin olarak çizilir. Onaylar sayfa içindedir (tarayıcı iletişim kutusu yok).
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ApiError, type Account, type BankAccountSummary, type BankImportOptions, type BankImportPreview, type BankLedgerLine, type BankLine,
  type BankReconciliation, type BankReconciliationView, type BankSuggestion, type ImportBatch, type ImportMapping, type ImportSummary,
} from '@accrora/api-client';
import { IMPORT_PREVIEW_TTL_SECONDS } from '@accrora/core';
import { catalogs, t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { EmptyState, PageHead, TableScroll } from '../app/ui.tsx';
import { Amount, errorText, today } from './common.tsx';

const FIELDS = ['date', 'description', 'amount', 'moneyIn', 'moneyOut', 'balance', 'reference'] as const;

function tk(locale: Locale, key: string, vars?: Record<string, string | number>): string {
  return key in catalogs[locale] ? t(locale, key as MessageKey, vars) : key;
}

function bankError(locale: Locale, error: unknown): string {
  if (error instanceof ApiError) {
    for (const prefix of ['bank.error.', 'import.error.']) {
      if (`${prefix}${error.code}` in catalogs[locale]) return tk(locale, `${prefix}${error.code}`);
    }
  }
  return errorText(locale, error);
}

/** Kullanıcının yazdığı tutar: ondalık nokta; yalnız virgül varsa (1485,00) virgül ondalık sayılır. */
function decimalInput(value: string): string {
  const v = value.trim().replace(/\s/g, '');
  return v.includes(',') && !v.includes('.') ? v.replace(',', '.') : v;
}

function sumText(values: readonly string[]): string {
  let total = 0n;
  let scale = 0;
  for (const v of values) scale = Math.max(scale, (v.split('.')[1] ?? '').length);
  for (const v of values) {
    const [w, f = ''] = v.replace('-', '').split('.');
    const minor = BigInt(`${w}${f.padEnd(scale, '0')}`);
    total += v.startsWith('-') ? -minor : minor;
  }
  const neg = total < 0n;
  const digits = (neg ? -total : total).toString().padStart(scale + 1, '0');
  const text = scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits;
  return neg ? `-${text}` : text;
}

/** Defter ayarlarındaki giriş kartı: yalnız erişebilen (sahip/yönetici) kullanıcıya görünür. */
export function BankEntryCard({ locale, id }: { locale: Locale; id: string }) {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let live = true;
    api.bankAccounts(id).then(() => { if (live) setAllowed(true); }, () => { if (live) setAllowed(false); });
    return () => { live = false; };
  }, [id]);
  if (!allowed) return null;
  return (
    <section className="card stack" aria-labelledby="bank-entry-title" data-testid="bank-entry">
      <h2 id="bank-entry-title">{t(locale, 'bank.settings.title')}</h2>
      <p>{t(locale, 'bank.settings.text')}</p>
      <p><a className="button" href={`/${locale}/organizations/${id}/bank`}>{t(locale, 'bank.settings.link')}</a></p>
    </section>
  );
}

export function BankScreen({ locale, id }: { locale: Locale; id: string }) {
  const [accounts, setAccounts] = useState<BankAccountSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.bankAccounts(id).then(setAccounts, (e) => setError(bankError(locale, e)));
  }, [id, locale]);
  return (
    <div className="stack wide" data-testid="bank-screen">
      <PageHead title={t(locale, 'bank.title')} meta={<p className="muted">{t(locale, 'bank.intro')}</p>} />
      {error && <p className="error" role="alert">{error}</p>}
      <section className="card stack" aria-labelledby="bank-accounts-title">
        <h2 id="bank-accounts-title">{t(locale, 'bank.accounts.title')}</h2>
        {accounts && accounts.length === 0 && <EmptyState text={t(locale, 'bank.accounts.empty')} />}
        {accounts && accounts.length > 0 && (
          <ul className="stack">
            {accounts.map((a) => (
              <li key={a.id}>
                <a href={`/${locale}/organizations/${id}/bank/${a.id}`} data-testid={`bank-account-${a.code}`}>{a.code} {a.name} ({a.currency})</a>
                <br />
                <span className="muted">
                  {t(locale, 'bank.accounts.lines', { lines: a.lines, unmatched: a.unmatched })} · {a.reconciledThrough
                    ? t(locale, 'bank.accounts.reconciled', { date: a.reconciledThrough }) : t(locale, 'bank.accounts.never')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function BankAccountScreen({ locale, id, accountId }: { locale: Locale; id: string; accountId: string }) {
  const [account, setAccount] = useState<BankAccountSummary | null>(null);
  const [lines, setLines] = useState<BankLine[]>([]);
  const [ledgerLines, setLedgerLines] = useState<BankLedgerLine[]>([]);
  const [suggestions, setSuggestions] = useState<BankSuggestion[]>([]);
  const [imports, setImports] = useState<ImportSummary[]>([]);
  const [recs, setRecs] = useState<BankReconciliation[]>([]);
  const [categories, setCategories] = useState<Account[]>([]);
  const [baseCurrency, setBaseCurrency] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [accs, ls, ll, sg, im, rc] = await Promise.all([
        api.bankAccounts(id), api.bankLines(id, accountId), api.bankLedgerLines(id, accountId), api.bankSuggestions(id, accountId),
        api.listImports(id), api.bankReconciliations(id, accountId),
      ]);
      setAccount(accs.find((a) => a.id === accountId) ?? null);
      setLines(ls);
      setLedgerLines(ll);
      setSuggestions(sg);
      setImports(im.filter((b) => b.kind === 'bank_statement' && b.accountId === accountId));
      setRecs(rc);
    } catch (e) {
      setError(bankError(locale, e));
    }
  }, [id, accountId, locale]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api.listAccounts(id).then((all) => setCategories(all.filter((a) => a.status === 'active' && (a.type === 'income' || a.type === 'expense'))), () => {});
    api.ledgerSettings(id).then((s) => setBaseCurrency(s.baseCurrency), () => {});
  }, [id]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(bankError(locale, e));
    } finally {
      setBusy(false);
    }
  }

  const title = account ? `${account.code} ${account.name}` : t(locale, 'bank.title');
  return (
    <div className="stack wide" data-testid="bank-account-screen">
      <p><a href={`/${locale}/organizations/${id}/bank`}>{t(locale, 'bank.back')}</a></p>
      <PageHead title={title} meta={<p className="muted">{t(locale, 'bank.intro')}</p>} />
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p role="status" data-testid="bank-notice">{notice}</p>}
      {account && (
        <>
          <StatementImport locale={locale} id={id} account={account} busy={busy} run={run} onDone={async (text) => { await load(); setNotice(text); }} />
          <Suggestions locale={locale} id={id} accountId={accountId} lines={lines} suggestions={suggestions} busy={busy} run={run}
            onDone={async () => { await load(); setNotice(t(locale, 'bank.matched')); }} />
          <Lines locale={locale} id={id} account={account} lines={lines} ledgerLines={ledgerLines} categories={categories} baseCurrency={baseCurrency}
            busy={busy} run={run} reload={load} notify={setNotice} />
          <Reconcile locale={locale} id={id} account={account} recs={recs} busy={busy} run={run} reload={load} notify={setNotice} />
          <ImportHistory locale={locale} id={id} imports={imports} busy={busy} run={run} reload={load} notify={setNotice} />
        </>
      )}
    </div>
  );
}

type Run = (fn: () => Promise<void>) => Promise<void>;

function StatementImport({ locale, id, account, busy, run, onDone }: {
  locale: Locale; id: string; account: BankAccountSummary; busy: boolean; run: Run; onDone: (text: string) => Promise<void>;
}) {
  const [batch, setBatch] = useState<ImportBatch | null>(null);
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [options, setOptions] = useState<BankImportOptions>({});
  const [preview, setPreview] = useState<BankImportPreview | null>(null);
  const [decisions, setDecisions] = useState<Record<string, 'import' | 'skip'>>({});

  async function onUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('file');
    if (!(file instanceof File) || file.size === 0) return;
    await run(async () => {
      const b = await api.uploadImport(id, 'bank_statement', file, file.name, account.id);
      setBatch(b);
      setMapping({ ...b.suggestedMapping });
      setOptions({});
      setPreview(null);
      setDecisions({});
    });
  }
  const change = (fn: () => void) => { fn(); setPreview(null); setDecisions({}); };
  async function onPreview() {
    if (!batch) return;
    await run(async () => { setPreview(await api.previewBankImport(id, batch.id, mapping, options)); });
  }
  async function onApply() {
    if (!batch) return;
    await run(async () => {
      const r = await api.applyBankImport(id, batch.id, mapping, options, decisions);
      setBatch(null);
      setPreview(null);
      await onDone(t(locale, 'import.applied', { created: r.created, skipped: r.skipped }));
    });
  }
  const pending = preview ? preview.bank.duplicates.some((d) => !decisions[String(d.row)]) : true;
  const formatLabel = (kind: 'date' | 'number', value: string | null) => (value ? tk(locale, `bank.format.${value}`) : '—');

  return (
    <section className="card stack" aria-labelledby="bank-import-title" data-testid="bank-import">
      <h2 id="bank-import-title">{t(locale, 'bank.import.title')}</h2>
      {!batch && (
        <form className="stack" onSubmit={(e) => void onUpload(e)}>
          <label>
            {t(locale, 'bank.file.label')}
            <input name="file" type="file" accept=".csv,text/csv" required aria-describedby="bank-file-help" data-testid="bank-file" />
          </label>
          <p className="muted" id="bank-file-help">{t(locale, 'bank.import.help', { currency: account.currency, hours: IMPORT_PREVIEW_TTL_SECONDS / 3600 })}</p>
          <div><button className="button primary" type="submit" disabled={busy} data-testid="bank-upload">{t(locale, 'bank.upload.button')}</button></div>
        </form>
      )}
      {batch && (
        <div className="stack" data-testid="bank-mapping">
          <h3>{t(locale, 'bank.mapping.title')}</h3>
          <TableScroll label={t(locale, 'import.sample.title')}>
            <table>
              <thead><tr>{batch.headers.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
              <tbody>{batch.sample.map((row, r) => <tr key={r}>{row.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody>
            </table>
          </TableScroll>
          <p className="muted">{t(locale, 'bank.mapping.amountHelp')}</p>
          <div className="za-import-grid">
            {FIELDS.map((f) => (
              <label key={f}>
                {tk(locale, `bank.field.${f}`)}
                <select value={mapping[f] ?? ''} onChange={(e) => change(() => setMapping((m) => ({ ...m, [f]: e.target.value === '' ? null : Number(e.target.value) })))}
                  data-testid={`bank-map-${f}`}>
                  <option value="">{t(locale, 'import.mapping.none')}</option>
                  {batch.headers.map((h, i) => <option key={i} value={i}>{h || `#${i + 1}`}</option>)}
                </select>
              </label>
            ))}
            <label>
              {t(locale, 'bank.format.date')}
              <select value={options.dateFormat ?? ''} data-testid="bank-date-format"
                onChange={(e) => change(() => setOptions((o) => ({ ...o, dateFormat: (e.target.value || undefined) as BankImportOptions['dateFormat'] })))}>
                <option value="">{t(locale, 'bank.format.auto')}</option>
                {(['dmy', 'mdy', 'ymd'] as const).map((f) => <option key={f} value={f}>{t(locale, `bank.format.${f}`)}</option>)}
              </select>
            </label>
            <label>
              {t(locale, 'bank.format.number')}
              <select value={options.numberFormat ?? ''} data-testid="bank-number-format"
                onChange={(e) => change(() => setOptions((o) => ({ ...o, numberFormat: (e.target.value || undefined) as BankImportOptions['numberFormat'] })))}>
                <option value="">{t(locale, 'bank.format.auto')}</option>
                {(['comma', 'dot'] as const).map((f) => <option key={f} value={f}>{t(locale, `bank.format.${f}`)}</option>)}
              </select>
            </label>
          </div>
          <label className="za-check">
            <input type="checkbox" checked={options.invertSign === true} onChange={(e) => change(() => setOptions((o) => ({ ...o, invertSign: e.target.checked })))} />
            {t(locale, 'bank.invert')}
          </label>
          <div><button className="button" type="button" onClick={() => void onPreview()} disabled={busy} data-testid="bank-preview">{t(locale, 'bank.preview.button')}</button></div>
        </div>
      )}
      {batch && preview && (
        <div className="stack" data-testid="bank-preview-result">
          <h3>{t(locale, 'bank.preview.title')}</h3>
          <p data-testid="bank-number-format-detected">
            {t(locale, 'bank.format.detected', { date: formatLabel('date', preview.bank.dateFormat.selected), number: formatLabel('number', preview.bank.numberFormat.selected) })}
          </p>
          {(['date', 'number'] as const).filter((k) => (k === 'date' ? preview.bank.dateFormat : preview.bank.numberFormat).required).map((k) => (
            <p key={k} className="error" role="alert">{t(locale, 'bank.format.required', { what: t(locale, `bank.format.what.${k}`) })}</p>
          ))}
          <p role="status">
            {t(locale, 'import.preview.summary', { total: preview.total, valid: preview.valid, skipped: preview.skipped, errors: preview.errors.length })}{' '}
            {t(locale, 'bank.preview.totals', { in: preview.bank.totals.moneyIn, out: preview.bank.totals.moneyOut, net: preview.bank.totals.net })}
          </p>
          {preview.errors.length > 0 && (
            <>
              <h4>{t(locale, 'import.errors.title')}</h4>
              <p className="error">{t(locale, 'import.errors.blocked')}</p>
              <TableScroll label={t(locale, 'import.errors.title')}>
                <table data-testid="bank-errors">
                  <thead><tr><th scope="col">{t(locale, 'import.errors.row')}</th><th scope="col">{t(locale, 'import.errors.column')}</th><th scope="col">{t(locale, 'import.errors.reason')}</th></tr></thead>
                  <tbody>
                    {preview.errors.map((e) => (
                      <tr key={`${e.row}-${e.reason}`}>
                        <td className="num">{e.row}</td>
                        <td>{e.field ? tk(locale, `bank.field.${e.field}`).replace(/ \*$/, '') : ''}</td>
                        <td>{tk(locale, `import.reason.${e.reason}`)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </>
          )}
          {preview.items.some((i) => i.action === 'skip') && (
            <>
              <h4>{t(locale, 'import.skipped.title')}</h4>
              <ul>{preview.items.filter((i) => i.action === 'skip').map((i) => (
                <li key={i.row}>{t(locale, 'import.errors.row')} {i.row}: {String(i.values.description ?? '')} — {tk(locale, `import.reason.${i.reason ?? ''}`)}</li>
              ))}</ul>
            </>
          )}
          {preview.bank.duplicates.length > 0 && (
            <>
              <h4>{t(locale, 'bank.duplicates.title')}</h4>
              <p className="muted">{t(locale, 'bank.duplicates.help')}</p>
              <ul className="stack" data-testid="bank-duplicates">
                {preview.bank.duplicates.map((d) => {
                  const item = preview.items.find((i) => i.row === d.row);
                  return (
                    <li key={d.row}>
                      {t(locale, 'import.errors.row')} {d.row}: {String(item?.values.date ?? '')} · {String(item?.values.description ?? '')} · {String(item?.values.amount ?? '')} — {
                        d.reason === 'duplicate_in_file' ? t(locale, 'bank.duplicates.duplicate_in_file', { row: d.matches[0]?.row ?? '' }) : t(locale, 'bank.duplicates.possible_duplicate')}
                      <label>
                        {t(locale, 'bank.duplicates.choose')}
                        <select value={decisions[String(d.row)] ?? ''} data-testid={`bank-dup-${d.row}`}
                          onChange={(e) => setDecisions((x) => {
                            const next = { ...x };
                            if (e.target.value) next[String(d.row)] = e.target.value as 'import' | 'skip'; else delete next[String(d.row)];
                            return next;
                          })}>
                          <option value="">{t(locale, 'bank.duplicates.pick')}</option>
                          <option value="import">{t(locale, 'bank.duplicates.import')}</option>
                          <option value="skip">{t(locale, 'bank.duplicates.skip')}</option>
                        </select>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <p className="muted" id="bank-apply-note">{t(locale, 'bank.apply.confirm')}</p>
          <div>
            <button className="button primary" type="button" onClick={() => void onApply()} aria-describedby="bank-apply-note" data-testid="bank-apply"
              disabled={busy || preview.errors.length > 0 || preview.valid === 0 || pending || preview.bank.dateFormat.required || preview.bank.numberFormat.required}>
              {t(locale, 'bank.apply.button', { count: preview.valid })}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function Suggestions({ locale, id, accountId, lines, suggestions, busy, run, onDone }: {
  locale: Locale; id: string; accountId: string; lines: BankLine[]; suggestions: BankSuggestion[]; busy: boolean; run: Run; onDone: () => Promise<void>;
}) {
  const byId = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);
  const shown = suggestions.filter((s) => s.candidates.length > 0 && byId.has(s.statementLineId));
  return (
    <section className="card stack" aria-labelledby="bank-suggestions-title" data-testid="bank-suggestions">
      <h2 id="bank-suggestions-title">{t(locale, 'bank.suggestions.title')}</h2>
      <p className="muted">{t(locale, 'bank.suggestions.help', { days: 7 })}</p>
      {shown.length === 0 && <EmptyState text={t(locale, 'bank.suggestions.empty')} />}
      {shown.length > 0 && (
        <ul className="stack">
          {shown.map((s) => {
            const line = byId.get(s.statementLineId)!;
            const c = s.candidates[0]!;
            return (
              <li key={s.statementLineId}>
                <strong>{line.date} · {line.description} · <Amount locale={locale} value={line.amount} /></strong>
                <br />
                <span>{t(locale, 'bank.suggestions.candidate', { date: c.date, description: c.description, amount: c.amount, days: c.dayDiff })}</span>{' '}
                <button className="button" type="button" disabled={busy} data-testid="bank-suggestion-confirm"
                  aria-label={`${t(locale, 'bank.suggestions.confirm')}: ${line.description}`}
                  onClick={() => void run(async () => { await api.bankMatch(id, accountId, [line.id], [c.journalLineId]); await onDone(); })}>
                  {t(locale, 'bank.suggestions.confirm')}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Lines({ locale, id, account, lines, ledgerLines, categories, baseCurrency, busy, run, reload, notify }: {
  locale: Locale; id: string; account: BankAccountSummary; lines: BankLine[]; ledgerLines: BankLedgerLine[]; categories: Account[]; baseCurrency: string;
  busy: boolean; run: Run; reload: () => Promise<void>; notify: (text: string) => void;
}) {
  const [creating, setCreating] = useState<BankLine | null>(null);
  const [category, setCategory] = useState('');
  const [rate, setRate] = useState('');
  const [pickedLines, setPickedLines] = useState<Set<string>>(new Set());
  const [pickedLedger, setPickedLedger] = useState<Set<string>>(new Set());
  const foreign = baseCurrency !== '' && account.currency !== baseCurrency;
  const toggle = (set: Set<string>, value: string) => { const n = new Set(set); if (n.has(value)) n.delete(value); else n.add(value); return n; };
  const options = creating ? categories.filter((a) => (creating.amount.startsWith('-') ? a.type === 'expense' : a.type === 'income')) : [];
  const selectedStatements = lines.filter((l) => pickedLines.has(l.id));
  const selectedLedger = ledgerLines.filter((l) => pickedLedger.has(l.id));

  async function createEntry(event: FormEvent) {
    event.preventDefault();
    if (!creating || !category) return;
    await run(async () => {
      const r = await api.bankLineDocument(id, creating.id, { categoryAccountId: category, ...(foreign && rate ? { exchangeRate: rate } : {}) });
      setCreating(null);
      setCategory('');
      await reload();
      notify(t(locale, r.matchId ? 'bank.doc.created' : 'bank.doc.pending'));
    });
  }
  async function matchSelected() {
    await run(async () => {
      await api.bankMatch(id, account.id, [...pickedLines], [...pickedLedger]);
      setPickedLines(new Set());
      setPickedLedger(new Set());
      await reload();
      notify(t(locale, 'bank.matched'));
    });
  }
  const status = (l: BankLine) => (l.matchId ? t(locale, 'bank.lines.matched') : l.documentId ? t(locale, 'bank.lines.pending') : t(locale, 'bank.lines.unmatched'))
    + (l.locked ? ` · ${t(locale, 'bank.lines.locked')}` : '');

  return (
    <section className="card stack" aria-labelledby="bank-lines-title" data-testid="bank-lines">
      <h2 id="bank-lines-title">{t(locale, 'bank.lines.title')}</h2>
      {lines.length === 0 && <EmptyState text={t(locale, 'bank.lines.empty')} />}
      {lines.length > 0 && (
        <TableScroll label={t(locale, 'bank.lines.title')}>
          <table>
            <thead>
              <tr>
                <th scope="col"><span className="za-vh">{t(locale, 'bank.manual.title')}</span></th>
                <th scope="col">{t(locale, 'bank.lines.date')}</th><th scope="col">{t(locale, 'bank.lines.description')}</th>
                <th scope="col" className="num">{t(locale, 'bank.lines.amount')}</th><th scope="col">{t(locale, 'bank.lines.status')}</th>
                <th scope="col">{t(locale, 'bank.lines.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id} data-testid="bank-line">
                  <td>{!l.matchId && !l.locked && (
                    <input type="checkbox" checked={pickedLines.has(l.id)} onChange={() => setPickedLines((s) => toggle(s, l.id))}
                      aria-label={t(locale, 'bank.lines.select', { description: l.description })} />
                  )}</td>
                  <td>{l.date}</td>
                  <td>{l.description}{l.reference ? ` (${l.reference})` : ''}</td>
                  <td className="num"><Amount locale={locale} value={l.amount} /></td>
                  <td>{status(l)}</td>
                  <td>
                    {!l.matchId && !l.documentId && (
                      <button className="linklike" type="button" disabled={busy} data-testid="bank-line-create" onClick={() => { setCreating(l); setCategory(''); }}>
                        {t(locale, 'bank.lines.create')}
                      </button>
                    )}
                    {l.matchId && !l.locked && (
                      <button className="linklike" type="button" disabled={busy}
                        onClick={() => void run(async () => { await api.bankRemoveMatch(id, l.matchId!); await reload(); notify(t(locale, 'bank.unmatched')); })}>
                        {t(locale, 'bank.match.remove')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {creating && (
        <form className="stack" onSubmit={(e) => void createEntry(e)} aria-labelledby="bank-doc-title" data-testid="bank-doc-form">
          <h3 id="bank-doc-title">{t(locale, 'bank.doc.title', { description: creating.description, amount: creating.amount })}</h3>
          <p className="muted">{t(locale, 'bank.doc.help')}</p>
          <label>
            {t(locale, 'bank.doc.category')}
            <select value={category} onChange={(e) => setCategory(e.target.value)} required data-testid="bank-doc-category">
              <option value="">{t(locale, 'bank.duplicates.pick')}</option>
              {options.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
            </select>
          </label>
          {foreign && (
            <label>
              {t(locale, 'bank.doc.rate', { currency: account.currency, base: baseCurrency })}
              <input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" required />
            </label>
          )}
          <div className="actions">
            <button className="button primary" type="submit" disabled={busy || !category} data-testid="bank-doc-submit">{t(locale, 'bank.doc.submit')}</button>
            <button className="button" type="button" onClick={() => setCreating(null)}>{t(locale, 'bank.doc.cancel')}</button>
          </div>
        </form>
      )}
      <h3>{t(locale, 'bank.manual.title')}</h3>
      <p className="muted">{t(locale, 'bank.manual.help')}</p>
      {ledgerLines.length === 0 && <p className="muted">{t(locale, 'bank.manual.empty')}</p>}
      {ledgerLines.length > 0 && (
        <TableScroll label={t(locale, 'bank.manual.ledger')}>
          <table data-testid="bank-ledger-lines">
            <caption className="za-vh">{t(locale, 'bank.manual.ledger')}</caption>
            <thead>
              <tr>
                <th scope="col"><span className="za-vh">{t(locale, 'bank.manual.title')}</span></th>
                <th scope="col">{t(locale, 'bank.lines.date')}</th><th scope="col">{t(locale, 'bank.lines.description')}</th>
                <th scope="col" className="num">{t(locale, 'bank.lines.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {ledgerLines.map((l) => (
                <tr key={l.id}>
                  <td><input type="checkbox" checked={pickedLedger.has(l.id)} onChange={() => setPickedLedger((s) => toggle(s, l.id))}
                    aria-label={t(locale, 'bank.lines.select', { description: `${l.entryNumber ?? ''} ${l.description}`.trim() })} /></td>
                  <td>{l.date}</td><td>{l.entryNumber ? `#${l.entryNumber} ` : ''}{l.description}</td>
                  <td className="num"><Amount locale={locale} value={l.amount} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      <p role="status">{t(locale, 'bank.manual.selected', {
        statements: selectedStatements.length, statementTotal: sumText(selectedStatements.map((l) => l.amount)),
        ledger: selectedLedger.length, ledgerTotal: sumText(selectedLedger.map((l) => l.amount)),
      })}</p>
      <div>
        <button className="button" type="button" disabled={busy || pickedLines.size === 0 || pickedLedger.size === 0} onClick={() => void matchSelected()}
          data-testid="bank-match-selected">
          {t(locale, 'bank.manual.button')}
        </button>
      </div>
    </section>
  );
}

function Reconcile({ locale, id, account, recs, busy, run, reload, notify }: {
  locale: Locale; id: string; account: BankAccountSummary; recs: BankReconciliation[]; busy: boolean; run: Run; reload: () => Promise<void>; notify: (text: string) => void;
}) {
  const [date, setDate] = useState(today());
  const [balance, setBalance] = useState('');
  const [opening, setOpening] = useState('');
  const [view, setView] = useState<BankReconciliationView | null>(null);
  const [reason, setReason] = useState('');
  const latest = recs.find((r) => r.status === 'locked' && r.statementDate === account.reconciledThrough) ?? null;

  async function compute(event?: FormEvent) {
    event?.preventDefault();
    await run(async () => {
      setView(await api.bankReconciliation(id, account.id, { date, statementBalance: decimalInput(balance), ...(opening ? { openingBalance: decimalInput(opening) } : {}) }));
    });
  }
  async function lock() {
    await run(async () => {
      await api.bankLock(id, account.id, { statementDate: date, statementBalance: decimalInput(balance), ...(view?.openingRequired && opening ? { openingBalance: decimalInput(opening) } : {}) });
      setView(null);
      await reload();
      notify(t(locale, 'bank.rec.locked'));
    });
  }
  async function unlock(event: FormEvent) {
    event.preventDefault();
    if (!latest) return;
    await run(async () => {
      await api.bankUnlock(id, latest.id, reason);
      setReason('');
      await reload();
      notify(t(locale, 'bank.rec.unlocked'));
    });
  }
  const row = (label: string, value: string | null, testid?: string) => (
    <div className="za-kv" data-testid={testid}><dt>{label}</dt><dd className="num">{value === null ? '—' : <Amount locale={locale} value={value} />}</dd></div>
  );

  return (
    <section className="card stack" aria-labelledby="bank-rec-title" data-testid="bank-reconcile">
      <h2 id="bank-rec-title">{t(locale, 'bank.rec.title')}</h2>
      <p className="muted">{t(locale, 'bank.rec.help')}</p>
      <form className="stack" onSubmit={(e) => void compute(e)}>
        <div className="za-import-grid">
          <label>{t(locale, 'bank.rec.date')}<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required data-testid="bank-rec-date" /></label>
          <label>{t(locale, 'bank.rec.balance')}<input value={balance} onChange={(e) => setBalance(e.target.value)} inputMode="decimal" required
            aria-describedby="bank-rec-amount-help" data-testid="bank-rec-balance" /></label>
          {(!view || view.openingRequired) && (
            <label>{t(locale, 'bank.rec.opening')}<input value={opening} onChange={(e) => setOpening(e.target.value)} inputMode="decimal"
              aria-describedby="bank-rec-amount-help" data-testid="bank-rec-opening" /></label>
          )}
        </div>
        <p className="muted" id="bank-rec-amount-help">{t(locale, 'bank.rec.amountHelp')}</p>
        <div><button className="button" type="submit" disabled={busy} data-testid="bank-rec-compute">{t(locale, 'bank.rec.compute')}</button></div>
      </form>
      {view && (
        <div className="stack" data-testid="bank-rec-result">
          {view.suggestedStatementBalance && view.suggestedStatementBalance !== view.statementBalance && (
            <p className="muted">{t(locale, 'bank.rec.suggested', { amount: view.suggestedStatementBalance })}</p>
          )}
          <dl className="stack">
            {row(t(locale, 'bank.rec.statement'), view.statementBalance)}
            {row(t(locale, 'bank.rec.ledger'), view.ledgerBalance)}
            {row(t(locale, 'bank.rec.difference'), view.difference, 'bank-rec-difference')}
            {row(t(locale, 'bank.rec.unmatchedStatement', { count: view.unmatchedStatement.count }), view.unmatchedStatement.total)}
            {row(t(locale, 'bank.rec.outstanding', { count: view.outstandingLedger.count }), view.outstandingLedger.total)}
            {row(t(locale, 'bank.rec.pre', { count: view.preStatementCount }), view.preStatementLedger)}
            {row(`${t(locale, 'bank.rec.openingLabel')}${view.openingRequired ? '' : ` (${t(locale, 'bank.rec.openingFixed')})`}`, view.openingBalance)}
            <div className="za-kv" data-testid="bank-rec-unexplained">
              <dt>{t(locale, 'bank.rec.unexplained')}</dt>
              <dd className="num">{view.unexplained === null ? t(locale, 'bank.rec.unexplainedUnknown') : <Amount locale={locale} value={view.unexplained} />}</dd>
            </div>
          </dl>
          {view.outstandingLedger.lines.length > 0 && (
            <ul>{view.outstandingLedger.lines.map((l) => <li key={l.id}>{l.date} · {l.description} · <Amount locale={locale} value={l.amount} /></li>)}</ul>
          )}
          {view.blockers.length > 0 && (
            <ul className="error" data-testid="bank-rec-blockers">{view.blockers.map((b) => <li key={b}>{tk(locale, `bank.rec.blocker.${b}`)}</li>)}</ul>
          )}
          <p className="muted" id="bank-rec-lock-note">{t(locale, 'bank.rec.lockConfirm')}</p>
          <div>
            <button className="button primary" type="button" disabled={busy || !view.canLock} aria-describedby="bank-rec-lock-note" data-testid="bank-rec-lock"
              onClick={() => void lock()}>
              {t(locale, 'bank.rec.lock')}
            </button>
          </div>
        </div>
      )}
      <h3>{t(locale, 'bank.rec.history')}</h3>
      {recs.length === 0 && <p className="muted">{t(locale, 'bank.rec.history.empty')}</p>}
      {recs.length > 0 && (
        <TableScroll label={t(locale, 'bank.rec.history')}>
          <table data-testid="bank-rec-history">
            <thead>
              <tr><th scope="col">{t(locale, 'bank.rec.date')}</th><th scope="col" className="num">{t(locale, 'bank.rec.balance')}</th><th scope="col">{t(locale, 'bank.lines.status')}</th></tr>
            </thead>
            <tbody>
              {recs.map((r) => (
                <tr key={r.id}>
                  <td>{r.statementDate}</td>
                  <td className="num"><Amount locale={locale} value={r.statementBalance} /></td>
                  <td>{t(locale, `bank.rec.status.${r.status}`)}{r.unlockReason ? ` · ${t(locale, 'bank.rec.reasonShown', { reason: r.unlockReason })}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {latest && (
        <form className="stack" onSubmit={(e) => void unlock(e)} data-testid="bank-rec-unlock">
          <label>{t(locale, 'bank.rec.unlockReason')}<input value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} /></label>
          <div><button className="button" type="submit" disabled={busy || !reason.trim()}>{t(locale, 'bank.rec.unlock')}</button></div>
        </form>
      )}
    </section>
  );
}

function ImportHistory({ locale, id, imports, busy, run, reload, notify }: {
  locale: Locale; id: string; imports: ImportSummary[]; busy: boolean; run: Run; reload: () => Promise<void>; notify: (text: string) => void;
}) {
  if (imports.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="bank-history-title">
      <h2 id="bank-history-title">{t(locale, 'import.history.title')}</h2>
      <TableScroll label={t(locale, 'import.history.title')}>
        <table>
          <thead>
            <tr>
              <th scope="col">{t(locale, 'import.history.date')}</th><th scope="col">{t(locale, 'import.history.file')}</th>
              <th scope="col">{t(locale, 'import.history.status')}</th><th scope="col"><span className="za-vh">{t(locale, 'import.undo.button')}</span></th>
            </tr>
          </thead>
          <tbody>
            {imports.map((h) => (
              <tr key={h.id}>
                <td>{h.createdAt.slice(0, 10)}</td><td>{h.fileName}</td><td>{tk(locale, `import.status.${h.status}`)}</td>
                <td>{h.status === 'applied' && (
                  <button className="linklike" type="button" disabled={busy}
                    onClick={() => void run(async () => { const r = await api.undoImport(id, h.id); await reload(); notify(t(locale, 'import.undone', { removed: r.removed, archived: r.archived })); })}>
                    {t(locale, 'import.undo.button')}
                  </button>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </section>
  );
}
