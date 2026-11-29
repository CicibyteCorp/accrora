// Oturum çerezi var mı (DECISIONS K85). Yalnız menü görünümü içindir; yetki her zaman API'de denetlenir.
// Adlar: https kökte `__Host-accrora.session_token`, http kökte `better-auth.session_token` (K73).
const SESSION_COOKIE_NAMES = new Set(['__Host-accrora.session_token', 'better-auth.session_token']);

export function hasSessionCookie(names: readonly string[]): boolean {
  return names.some((n) => SESSION_COOKIE_NAMES.has(n));
}
