// Yükleme taraması (K41, K74): dosya depoya yazılmadan ve ek kaydı açılmadan önce yerel clamd'ye gider.
// Zararlı → karantina (ayrı özel dizin) + denetim kaydı + 422; tarayıcıya ulaşılamazsa 503 (kapalı kalır).
import type { FastifyRequest } from 'fastify';
import { audit } from '../audit.ts';
import { detectFileType, MAX_ATTACHMENT_BYTES } from '../files.ts';
import { HttpError } from '../http.ts';
import { ScannerUnavailableError, type MalwareScanner } from '../malware.ts';
import type { QuarantineStore } from '../storage.ts';
import type { InTenant } from './ledger.ts';

export interface UploadGuardOptions {
  scanner: MalwareScanner;
  quarantine: QuarantineStore;
  inTenant: InTenant;
  meta: (request: FastifyRequest) => { ipAddress: string; userAgent: string | null };
}

/**
 * Ortak tarama adımı (K74): gövde izinli türde bir dosyaysa clamd'ye gider. Temizse döner; zararlıysa `onInfected`
 * (karantina + kayıt) çalışır ve 422, taranamazsa 503 fırlatılır. Geçersiz gövde sonraki denetimlere kalır.
 * Fiş/fatura ekleri (uploadGuard) ve destek talebi ekleri (support.ts) aynı yolu kullanır.
 */
export async function scanUpload(
  request: FastifyRequest,
  scanner: MalwareScanner,
  onInfected: (body: Buffer, signature: string) => Promise<void>,
  label: string,
  /** Taranacak gövde mi? Varsayılan: izinli ek türü (K40). İçe aktarma CSV'si kendi metin denetimini verir (K138). */
  accepts: (body: Buffer) => boolean = (body) => body.length <= MAX_ATTACHMENT_BYTES && detectFileType(body) !== null,
): Promise<void> {
  const body = request.body;
  if (!Buffer.isBuffer(body) || body.length === 0 || !accepts(body)) return;
  let verdict;
  try {
    verdict = await scanner.scan(body);
  } catch (error) {
    if (error instanceof ScannerUnavailableError) {
      request.log.warn({ upload: { scanner: error.code } }, 'malware scanner unavailable; upload refused');
      throw new HttpError(503, 'scanner_unavailable', 'uploads are paused because the malware scanner is unavailable; try again later');
    }
    throw error;
  }
  if (verdict.clean) return;
  const signature = verdict.signature;
  await onInfected(body, signature);
  request.log.warn({ upload: { signature, targetType: label } }, 'upload quarantined');
  throw new HttpError(422, 'malware_detected', 'the file was flagged by the malware scanner and was not stored');
}

export function uploadGuard(options: UploadGuardOptions) {
  const { scanner, quarantine, inTenant, meta } = options;
  /** Temizse döner; zararlıysa karantinaya alır ve 422, taranamazsa 503 fırlatır. Geçersiz gövde sonraki denetimlere kalır. */
  return async function guard(request: FastifyRequest, targetType: 'document' | 'invoice', targetId: string): Promise<void> {
    await scanUpload(request, scanner, async (body, signature) => {
      await inTenant(request, 'ledger.write', async (tx, ctx) => {
        const { key, sha256 } = await quarantine.put(ctx.tenantId, body);
        await audit(tx, {
          tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'attachment.quarantined', targetType, targetId,
          metadata: { sha256, size: body.length, signature, quarantineKey: key }, ...meta(request),
        });
      });
    }, targetType);
  };
}
