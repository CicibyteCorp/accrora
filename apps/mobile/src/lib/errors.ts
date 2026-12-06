import { ApiError } from '../../../../packages/api-client/src/index.ts';

/** Hata kodunu çeviri anahtarına çevirir; sunucunun İngilizce iletisi kullanıcıya gösterilmez. */
export function errorKeys(error: unknown): string[] {
  if (!(error instanceof ApiError)) return ['m.error.generic'];
  const code = error.code;
  const keys = [`m.error.${code}`, `ledger.error.${code}`, `inv.error.${code}`, `doc.error.${code}`, `org.error.${code}`, `auth.error.${code}`];
  if (error.status === 403) keys.push('m.error.forbidden');
  if (error.status === 404) keys.push('m.error.not_found');
  if (error.status === 429) keys.push('m.error.rate_limited');
  if (error.status >= 500) keys.push('m.error.server');
  keys.push('m.error.generic');
  return keys;
}
