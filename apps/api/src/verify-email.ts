// E-posta doğrulama belirteci (K114). Belirteci Better Auth üretir: HS256 imzalı JWT, yükte `email` ve `exp`.
// Doğrulamayı Better Auth'un `GET /verify-email` ucu değil, parolayı da isteyen `POST /auth/verify-email` yapar;
// belirteç burada aynı gizli anahtarla denetlenir (ek bağımlılık yok).
import { createHmac, timingSafeEqual } from 'node:crypto';

export const MAX_VERIFY_TOKEN_LENGTH = 2048;

/** Geçerli, süresi dolmamış, e-posta değişikliği taşımayan belirtecin adresini (küçük harf) döndürür; aksi null. */
export function verificationTokenEmail(token: unknown, secret: string, now = Date.now()): string | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_VERIFY_TOKEN_LENGTH) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) return null;
  const [h, p, s] = parts as [string, string, string];
  try {
    const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: unknown };
    if (header.alg !== 'HS256') return null;
    const expected = createHmac('sha256', secret).update(`${h}.${p}`).digest();
    const given = Buffer.from(s, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as { email?: unknown; exp?: unknown; updateTo?: unknown };
    if (typeof payload.email !== 'string' || typeof payload.exp !== 'number' || payload.exp * 1000 <= now) return null;
    if (payload.updateTo !== undefined && payload.updateTo !== null) return null;
    return payload.email.toLowerCase();
  } catch {
    return null;
  }
}
