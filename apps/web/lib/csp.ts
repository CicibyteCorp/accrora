// Web uygulamasının güvenlik başlıkları (DECISIONS K73). CSP istek başına nonce ile: Next.js kendi satır içi
// betiklerine bu nonce'u ekler (proxy.ts isteğe CSP başlığını koyar); 'strict-dynamic' ile nonce'lu betiğin
// yüklediği parçalar da çalışır. Satır içi betik ve eval yok (yalnız `next dev` için eval).
export interface CspOptions {
  nonce: string;
  /** Kök https ise karışık içerik yükseltilir. */
  https: boolean;
  /** next dev (hızlı yenileme eval kullanır); üretimde hiçbir zaman. */
  dev: boolean;
}

export function contentSecurityPolicy({ nonce, https, dev }: CspOptions): string {
  const directives: [string, ...string[]][] = [
    ['default-src', "'self'"],
    ['script-src', "'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])],
    // React stil öznitelikleri (style={…}) için öznitelik düzeyinde; stil etiketleri yalnız nonce/self.
    ['style-src', "'self'", `'nonce-${nonce}'`],
    ['style-src-attr', "'unsafe-inline'"],
    ['img-src', "'self'", 'data:', 'blob:'],
    ['font-src', "'self'"],
    ['connect-src', "'self'"],
    ['object-src', "'none'"],
    ['base-uri', "'none'"],
    ['form-action', "'self'"],
    ['frame-ancestors', "'none'"],
    ['frame-src', "'none'"],
    ['worker-src', "'self'", 'blob:'],
    ['manifest-src', "'self'"],
  ];
  if (https) directives.push(['upgrade-insecure-requests']);
  return directives.map((d) => d.join(' ')).join('; ');
}

/** 128 bit rastgele, base64 (CSP nonce dilbilgisine uygun). */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function securityHeaders({ https }: { https: boolean }): Record<string, string> {
  const h: Record<string, string> = {
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    // Sayfalar istek başına nonce taşır: önbelleğe alınmaz ve ara katmanlar (Cloudflare e-posta gizleme vb.)
    // içeriği dönüştürüp nonce'suz betik ekleyemez (K84).
    'Cache-Control': 'private, no-cache, no-store, max-age=0, must-revalidate, no-transform',
  };
  if (https) h['Strict-Transport-Security'] = 'max-age=63072000';
  return h;
}
