// Yönlendirme hedefi saldırı vektörleri (DECISIONS K52). Tek kaynak: çekirdek, API ve web testleri aynı tabloyu kullanır.
export const ORIGIN = 'https://accrora.cicibyte.com';

/** Reddedilmesi gerekenler. */
export const BAD_REDIRECTS: readonly string[] = [
  // nokta bölümleri, her kodlamada
  '/en/..//example.com/x', '/en/%2e%2e//example.com/x', '/en/%2E%2e//example.com/x', '/en/%252e%252e//example.com/x',
  '/en/%25252e%25252e//example.com/x', '/en/.%2e//example.com/x', '/en/%2e./x', '/en/./x', '/en/%2e/x', '/en/x/..',
  '/en/x/../../..//example.com', '/tr/%252E%252E/%252E%252E/x', '/en/x/%2e%2e%2f%2e%2e%2fexample.com',
  // çift bölü (ağ yolu)
  '//example.com/x', '/en//example.com', '/en/%2f%2fexample.com', '/en/%252f%252fexample.com', '///example.com',
  // ters bölü
  '/\\example.com', '/en/\\example.com', '/en/%5cexample.com', '/en/%5Cexample.com', '/en/%255cexample.com',
  // yol içinde %2f
  '/en%2f..%2f..%2fexample.com', '/en/x%2fy', '/en/x%2Fy', '/en/x%252fy',
  // denetim karakterleri
  '/en/\u0000x', '/en/%00x', '/en/x\r\nLocation: //e.com', '/en/%0d%0aSet-Cookie:x', '/en/\tx', '/en/x y', '/en/\u2028x',
  // yetki (authority) benzeri "@"
  '/en/@example.com', '/en/%40example.com', `${ORIGIN}@example.com/en/`, `${ORIGIN}%40example.com/en/`,
  // başka köken ve şema
  'https://example.com/en/', `${ORIGIN}.example.com/en/`, `${ORIGIN}:8443/en/`, 'http://accrora.cicibyte.com/en/', 'http:example.com',
  'javascript:alert(1)', 'data:text/html,x', '\\\\example.com\\en', ' /en/x',
  // dil öneki zorunlu
  '/', '', '/fr/x', '/en', '/EN/x', '/enx/', '/api/auth/x', `${ORIGIN}`, `${ORIGIN}/`,
  // sınırsız kod çözme yok
  '/en/%2525252525252e%2525252525252e/x',
];

/** Kabul edilenler (ve normalleştirilmiş hâlleri). */
export const GOOD_REDIRECTS: readonly (readonly [string, string])[] = [
  ['/en/sign-in?verified=1', '/en/sign-in?verified=1'],
  ['/tr/organizations', '/tr/organizations'],
  ['/tr/', '/tr/'],
  ['/en/invitations/accept?token=abc-_DEF123', '/en/invitations/accept?token=abc-_DEF123'],
  [`${ORIGIN}/en/reset-password`, '/en/reset-password'],
  ['/en/sign-in?google=error#x', '/en/sign-in?google=error#x'],
];
