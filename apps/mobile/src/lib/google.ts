// Mobil Google girişinin hata metinleri (K209): sunucu yanıtı web'deki Google girişiyle aynı anlamdadır.
import { ApiError } from '../api/http.ts';

export type GoogleErrorKey =
  | 'auth.error.rateLimited'
  | 'auth.google.error.busy'
  | 'auth.google.error.unverified'
  | 'auth.google.error.linkRefused'
  | 'auth.google.error.invalidEmail'
  | 'm.auth.googleNoAccount'
  | 'm.error.network'
  | 'auth.google.error.generic';

/** Telefondaki pencerenin sonucu: kullanıcı kapattıysa ileti gösterilmez (null). */
export function googleErrorKey(error: unknown, failure?: 'canceled' | 'no-account' | 'failed'): GoogleErrorKey | null {
  if (failure === 'canceled') return null;
  if (failure === 'no-account') return 'm.auth.googleNoAccount';
  if (!(error instanceof ApiError)) return 'auth.google.error.generic';
  if (error.status === 0) return 'm.error.network';
  if (error.status === 429) return 'auth.error.rateLimited';
  if (error.status === 409) return 'auth.google.error.busy';
  if (error.status === 403) return 'auth.google.error.unverified';
  if (error.status === 401 && error.message === 'account not linked') return 'auth.google.error.linkRefused';
  if (error.status === 401 && error.message === 'invalid_email') return 'auth.google.error.invalidEmail';
  return 'auth.google.error.generic';
}
