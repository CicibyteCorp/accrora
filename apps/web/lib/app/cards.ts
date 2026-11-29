// Özet kartları (K102): yalnız ekranın zaten aldığı veya mevcut uçlardan okunan API verisi. Yeni metrik, tahmin veya
// istemcide para toplamı yok: tutarlar API'nin hesapladığı toplamlar (yaşlandırma, rapor, fatura), sayılar listedeki
// kayıtların sayısıdır. Veri yoksa kart yok (boş dizi); ekran boş durum gösterir.
import type { AgingReport, BalanceSheet, IncomeStatement, Invoice, Invitation, JournalEntrySummary, DocumentSummary, InvoiceSummary, Member, TrialBalance } from '@accrora/api-client';
import type { MessageKey } from '@accrora/i18n';

export type CardTone = 'k1' | 'k2' | 'k3' | 'k4';
export interface Card {
  key: string;
  label: MessageKey;
  value: string;
  currency?: string;
  tone: CardTone;
}

const count = (n: number) => String(n);
const isZero = (v: string) => /^-?0+(\.0+)?$/.test(v);
const hasOpenItems = (a: Pick<AgingReport, 'contacts'> | null | undefined): a is AgingReport => !!a && a.contacts.length > 0;

export function overviewCards({ members, invitations, manager, receivable, payable }: {
  members: readonly Member[]; invitations: readonly Invitation[]; manager: boolean;
  receivable: AgingReport | null; payable: AgingReport | null;
}): Card[] {
  const out: Card[] = [];
  if (members.length > 0) out.push({ key: 'members', label: 'app.card.members', value: count(members.length), tone: 'k1' });
  if (manager && invitations.length > 0) out.push({ key: 'invitations', label: 'org.invitations.title', value: count(invitations.length), tone: 'k4' });
  if (hasOpenItems(receivable)) out.push({ key: 'receivable', label: 'app.card.receivable', value: receivable.totals.total, currency: receivable.currency, tone: 'k2' });
  if (hasOpenItems(payable)) out.push({ key: 'payable', label: 'app.card.payable', value: payable.totals.total, currency: payable.currency, tone: 'k3' });
  return out;
}

export function journalCards(entries: readonly Pick<JournalEntrySummary, 'status'>[]): Card[] {
  if (entries.length === 0) return [];
  const n = (pred: (s: string) => boolean) => count(entries.filter((e) => pred(e.status)).length);
  return [
    { key: 'entries', label: 'app.card.entries', value: count(entries.length), tone: 'k1' },
    { key: 'posted', label: 'ledger.status.posted', value: n((s) => s === 'posted'), tone: 'k2' },
    { key: 'draft', label: 'app.card.drafts', value: n((s) => s === 'draft'), tone: 'k4' },
    { key: 'pending', label: 'app.card.inApproval', value: n((s) => s === 'pending_approval' || s === 'approved'), tone: 'k3' },
  ];
}

export function documentCards(docs: readonly Pick<DocumentSummary, 'kind' | 'status'>[]): Card[] {
  if (docs.length === 0) return [];
  return [
    { key: 'expenses', label: 'report.expenses', value: count(docs.filter((d) => d.kind === 'expense').length), tone: 'k3' },
    { key: 'income', label: 'report.income', value: count(docs.filter((d) => d.kind === 'income').length), tone: 'k1' },
    { key: 'draft', label: 'app.card.drafts', value: count(docs.filter((d) => d.status === 'draft').length), tone: 'k4' },
  ];
}

/** Fatura listesi: belge sayısı, açık bakiye (yaşlandırma toplamı; açık kalem yoksa kart yok), vadesi geçmiş ve taslak sayısı. */
export function invoiceCards(rows: readonly Pick<InvoiceSummary, 'status' | 'overdue'>[], aging: AgingReport | null): Card[] {
  if (rows.length === 0) return [];
  const out: Card[] = [{ key: 'count', label: 'app.card.count', value: count(rows.length), tone: 'k1' }];
  if (hasOpenItems(aging)) out.push({ key: 'open', label: 'inv.open', value: aging.totals.total, currency: aging.currency, tone: 'k2' });
  out.push({ key: 'overdue', label: 'inv.overdue', value: count(rows.filter((r) => r.overdue).length), tone: 'k3' });
  out.push({ key: 'draft', label: 'app.card.drafts', value: count(rows.filter((r) => r.status === 'draft').length), tone: 'k4' });
  return out;
}

export function agingCards(data: AgingReport): Card[] {
  if (!hasOpenItems(data)) return [];
  return [
    { key: 'total', label: 'aging.total', value: data.totals.total, currency: data.currency, tone: 'k1' },
    { key: 'current', label: 'aging.current', value: data.totals.current, currency: data.currency, tone: 'k2' },
    { key: 'over90', label: 'aging.days_over_90', value: data.totals.days_over_90, currency: data.currency, tone: 'k3' },
  ];
}

type ReportTab = 'trial-balance' | 'income-statement' | 'balance-sheet' | 'general-ledger';

/**
 * Raporun API'deki toplamları; satır yoksa (hesap hareketi yok) kart yok. Genel defterin özeti yok. Sekme değişirken
 * bir an eski raporun verisi gelebilir: verinin biçimi sekmeyle uyuşmuyorsa kart yok (tablolardaki denetimle aynı).
 */
export function reportCards(tab: ReportTab, data: unknown): Card[] {
  const has = (key: string) => typeof data === 'object' && data !== null && key in data;
  if (tab === 'income-statement') {
    if (!has('netIncome')) return [];
    const d = data as IncomeStatement;
    if (d.income.length === 0 && d.expenses.length === 0) return [];
    return [
      { key: 'income', label: 'report.income', value: d.totalIncome, currency: d.currency, tone: 'k1' },
      { key: 'expenses', label: 'report.expenses', value: d.totalExpenses, currency: d.currency, tone: 'k3' },
      { key: 'net', label: 'report.netIncome', value: d.netIncome, currency: d.currency, tone: 'k2' },
    ];
  }
  if (tab === 'balance-sheet') {
    if (!has('totalAssets')) return [];
    const d = data as BalanceSheet;
    if (d.assets.length === 0 && d.liabilities.length === 0 && d.equity.every((e) => e.accountId === null && isZero(e.amount))) return [];
    return [
      { key: 'assets', label: 'report.assets', value: d.totalAssets, currency: d.currency, tone: 'k1' },
      { key: 'liabilities', label: 'report.liabilities', value: d.totalLiabilities, currency: d.currency, tone: 'k3' },
      { key: 'equity', label: 'report.equity', value: d.totalEquity, currency: d.currency, tone: 'k2' },
    ];
  }
  if (tab === 'trial-balance') {
    if (!has('totalDebit')) return [];
    const d = data as TrialBalance;
    if (d.rows.length === 0) return [];
    return [
      { key: 'debit', label: 'ledger.entry.debit', value: d.totalDebit, currency: d.currency, tone: 'k1' },
      { key: 'credit', label: 'ledger.entry.credit', value: d.totalCredit, currency: d.currency, tone: 'k4' },
    ];
  }
  return [];
}

export function invoiceDetailCards(inv: Pick<Invoice, 'kind' | 'currency' | 'total' | 'paid' | 'open'>): Card[] {
  const out: Card[] = [{ key: 'total', label: 'inv.total', value: inv.total, currency: inv.currency, tone: 'k1' }];
  if (inv.kind !== 'credit_note') {
    out.push({ key: 'paid', label: 'inv.paid', value: inv.paid, currency: inv.currency, tone: 'k2' });
    out.push({ key: 'open', label: 'inv.open', value: inv.open, currency: inv.currency, tone: 'k3' });
  }
  return out;
}
