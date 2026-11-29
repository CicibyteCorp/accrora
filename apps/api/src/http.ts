import type { FastifyReply } from 'fastify';
import type { z } from 'zod';

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const notFound = () => new HttpError(404, 'not_found', 'not found');

/** Girdiyi Zod ile doğrular; hata 400 olarak döner. */
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const first = result.error.issues[0];
    const where = first?.path.length ? `${first.path.join('.')}: ` : '';
    throw new HttpError(400, 'invalid_request', `${where}${first?.message ?? 'invalid input'}`);
  }
  return result.data;
}

export function sendError(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.status(status).send({ error: { code, message } });
}

/**
 * `Cache-Control`'a `no-transform` ekler (varsa korunur, iki kez eklenmez): Cloudflare e-posta gizleme gibi ara
 * katman dönüşümleri yanıtı yeniden yazmasın (K84).
 */
export function withNoTransform(value: string | undefined): string {
  const v = (value ?? '').trim();
  if (!v) return 'no-transform';
  return /(^|,)\s*no-transform\s*(,|$)/i.test(v) ? v : `${v}, no-transform`;
}
