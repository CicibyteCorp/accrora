// Gelir/gider ve fatura ekranlarının saf kuralları. Hangi düğmenin görüneceği web ile aynıdır
// (apps/web/components/ledger); yetkiyi ve muhasebe kuralını her zaman sunucu uygular.
// Toplam/bakiye burada hesaplanmaz: gösterilen her tutar sunucudan gelir.
import type {
  Account, Contact, DocumentSummary, InvoiceLineInput, InvoiceSummary,
} from '../../../../../packages/api-client/src/contract.ts';
import { isPositiveAmount, normalizeAmount } from '../../lib/amounts.ts';

export type DocKind = 'expense' | 'income';
export type InvoiceFormKind = 'sales' | 'bill' | 'credit_note';
export interface Role { canWrite: boolean; canApprove: boolean }
export type WorkflowAction = 'edit' | 'post' | 'submit' | 'approve' | 'reject' | 'void' | 'voidResubmit';

export function documentActions(status: DocumentSummary['status'], role: Role): WorkflowAction[] {
  if (status === 'draft') return role.canWrite ? ['post', 'submit', 'edit'] : [];
  if (status === 'pending_approval') return role.canApprove ? ['approve', 'reject'] : [];
  if (status === 'approved') return role.canWrite ? ['post'] : [];
  if (status === 'posted') return role.canWrite ? ['void'] : [];
  return [];
}

export function invoiceActions(inv: Pick<InvoiceSummary, 'status' | 'kind'>, role: Role): WorkflowAction[] {
  if (inv.status === 'draft') return role.canWrite ? ['post', 'submit', ...(inv.kind === 'credit_note' ? [] : ['edit' as const])] : [];
  if (inv.status === 'pending_approval') return role.canApprove ? ['approve', 'reject'] : [];
  if (inv.status === 'approved') return role.canWrite ? ['post'] : [];
  if (inv.status === 'issued') return role.canWrite ? ['void'] : [];
  // Reddedilen iptal yalnız ilk tarihiyle yeniden gönderilir (K72); farklı tarihi sunucu reddeder.
  if (inv.status === 'void_pending') return role.canWrite ? ['voidResubmit'] : [];
  return [];
}

export function paymentActions(status: DocumentSummary['status'], role: Role): ('void' | 'approve' | 'post')[] {
  if (status === 'posted') return role.canWrite ? ['void'] : [];
  if (status === 'pending_approval') return role.canApprove ? ['approve'] : [];
  if (status === 'approved') return role.canWrite ? ['post'] : [];
  return [];
}

export const isIssued = (status: InvoiceSummary['status']) => !['draft', 'pending_approval', 'approved'].includes(status);

/** Tahsilat/ödeme ve alacak dekontu yalnız açık bakiyeli, kesinleşmiş faturada. */
export function hasOpenBalance(inv: Pick<InvoiceSummary, 'status' | 'kind' | 'open'>): boolean {
  return isIssued(inv.status) && inv.status !== 'voided' && inv.status !== 'void_pending' && inv.kind !== 'credit_note' && /[1-9]/.test(inv.open);
}

export type Tone = 'neutral' | 'positive' | 'negative' | 'warning' | 'info';
export function statusTone(status: string): Tone {
  if (status === 'posted' || status === 'paid') return 'positive';
  if (status === 'pending_approval' || status === 'void_pending') return 'warning';
  if (status === 'approved' || status === 'issued' || status === 'partially_paid') return 'info';
  if (status === 'voided') return 'negative';
  return 'neutral';
}

export const documentStatusKey = (status: string) =>
  status === 'voided' || status === 'void_pending' ? `doc.status.${status}` : `ledger.status.${status}`;

const active = (accounts: Account[]) => accounts.filter((a) => a.status === 'active');

export const categoryAccounts = (accounts: Account[], kind: DocKind) =>
  active(accounts).filter((a) => (kind === 'expense' ? a.type === 'expense' || ['fixed_asset', 'prepayment'].includes(a.subtype) : a.type === 'income'));

export const documentPaymentAccounts = (accounts: Account[], kind: DocKind) =>
  active(accounts).filter((a) => (kind === 'expense' ? ['cash_bank', 'credit_card'].includes(a.subtype) : a.subtype === 'cash_bank'));

export const lineAccounts = (accounts: Account[], kind: InvoiceFormKind) =>
  active(accounts).filter((a) => (kind === 'bill'
    ? a.type === 'expense' || ['fixed_asset', 'prepayment', 'other_asset'].includes(a.subtype)
    : a.type === 'income'));

export const taxAccounts = (accounts: Account[]) =>
  active(accounts).filter((a) => a.type !== 'equity' && !['cash_bank', 'receivable', 'payable', 'credit_card'].includes(a.subtype));

export const controlAccounts = (accounts: Account[], kind: InvoiceFormKind) =>
  active(accounts).filter((a) => a.subtype === (kind === 'bill' ? 'payable' : 'receivable'));

export const settlementAccounts = (accounts: Account[], invoiceKind: InvoiceSummary['kind']) =>
  active(accounts).filter((a) => a.subtype === 'cash_bank' || (invoiceKind === 'bill' && a.subtype === 'credit_card'));

export function contactsFor(contacts: Contact[], side: 'customer' | 'vendor', keep?: string | null): Contact[] {
  return contacts.filter((c) => c.id === keep || (c.status === 'active' && (c.kind === 'both' || c.kind === side)));
}

export interface LineDraft { key: string; description: string; accountId: string; quantity: string; unitPrice: string; isTax: boolean }
export type LineError = 'account' | 'quantity' | 'amount';

export function lineError(line: LineDraft, currency: string): LineError | null {
  if (!line.accountId) return 'account';
  if (!line.isTax) {
    const quantity = line.quantity.trim();
    if (!/^\d{1,7}$/.test(quantity) || Number(quantity) < 1 || Number(quantity) > 1_000_000) return 'quantity';
  }
  const price = normalizeAmount(line.unitPrice, currency);
  return price && isPositiveAmount(price) ? null : 'amount';
}

/** Geçersiz satır varsa null; vergi satırının miktarı her zaman 1 (K57). */
export function linesPayload(lines: LineDraft[], currency: string): InvoiceLineInput[] | null {
  if (lines.length === 0 || lines.some((l) => lineError(l, currency))) return null;
  return lines.map((l) => ({
    description: l.description,
    accountId: l.accountId,
    quantity: l.isTax ? 1 : Number(l.quantity.trim()),
    unitPrice: normalizeAmount(l.unitPrice, currency)!,
    isTax: l.isTax,
  }));
}

/**
 * Sunucu aynı anahtar + aynı istek için ilk kaydı döndürür, farklı istekte 409 verir. Bu yüzden anahtar istek
 * içeriğine bağlıdır: yeniden deneme aynı anahtarı kullanır, değişen form yeni anahtar alır. Başarıdan sonra
 * `done()` çağrılır ki aynı tutarlı ikinci bir tahsilat ayrı kayıt olsun.
 */
export function createIdempotency(newId: () => string) {
  let last: { body: string; key: string } | null = null;
  return {
    keyFor(payload: unknown): string {
      const body = JSON.stringify(payload);
      if (last?.body !== body) last = { body, key: newId() };
      return last.key;
    },
    done() {
      last = null;
    },
  };
}

/** Paylaşılacak dosya adı: yol ayırıcı ve denetim karakteri taşımaz. */
export function safeFileName(name: string, fallback = 'accrora'): string {
  const cleaned = name.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, '_').replace(/^[._\s]+/, '').trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= 100) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : '';
  return cleaned.slice(0, 100 - extension.length) + extension;
}

export function matches(needle: string, ...fields: (string | null | undefined)[]): boolean {
  const q = needle.trim().toLocaleLowerCase();
  return !q || fields.some((f) => f?.toLocaleLowerCase().includes(q));
}
