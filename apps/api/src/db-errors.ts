// PostgreSQL hata eşlemesi (app.ts hata işleyicisi ve testler ortak kullanır).

export interface PgErrorInfo {
  code?: string;
  message?: string;
  constraint?: string;
}

/** PostgreSQL hatasını (Drizzle sarmalı olsa da) bulur. */
export function pgError(error: unknown): PgErrorInfo | undefined {
  let current: unknown = error;
  for (let i = 0; i < 4 && current; i++) {
    const e = current as { code?: unknown; message?: string; cause?: unknown; severity?: unknown; constraint?: string };
    if (typeof e.code === 'string' && e.severity !== undefined) {
      return { code: e.code, ...(e.message ? { message: e.message } : {}), ...(e.constraint ? { constraint: e.constraint } : {}) };
    }
    current = e.cause;
  }
  return undefined;
}

/**
 * Kaydın para birimini organizasyonun ana para birimine bağlayan bileşik yabancı anahtarlar (K6). Bunlardan biri
 * ihlal edildiyse istek, ana para birimi okunduktan sonra eşzamanlı bir ayar değişikliğiyle yarışı kaybetmiştir (K139).
 */
const BASE_CURRENCY_FKS = new Set([
  'journal_entry_org_currency_fk', 'ledger_document_org_currency_fk', 'invoice_org_currency_fk', 'payment_org_currency_fk',
]);

/** Yabancı anahtar ihlali (23503) → [durum, kod, ileti]. */
export function referenceError(error: PgErrorInfo): [number, string, string] {
  if (error.constraint && BASE_CURRENCY_FKS.has(error.constraint)) {
    return [409, 'base_currency_changed', 'the base currency changed while saving; reload and try again'];
  }
  return [400, 'invalid_reference', 'a referenced record does not exist in this organization'];
}
